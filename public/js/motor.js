// Motor de leitura: câmera + microfone -> descrições estruturadas por pessoa e segundo.
// Nenhum quadro de vídeo e nenhuma amostra de áudio é gravado.
import { FilesetResolver, PoseLandmarker, FaceLandmarker, ObjectDetector } from '../lib/vision_bundle.mjs';
import { L, r2, tsLocal, aninhar, clamp01 } from './util.js';
import { lerCorpo, novoEstadoCorpo } from './corpo.js';
import { lerRosto, novoEstadoRosto, atividadeBoca } from './rosto.js';
import { Audio } from './audio.js';
import * as db from './store.js';

const OBJ_PT = {
  person: 'pessoa', chair: 'cadeira', couch: 'sofá', bed: 'cama', bench: 'banco', 'dining table': 'mesa', tv: 'tv',
  laptop: 'notebook', 'cell phone': 'celular', book: 'livro', cup: 'copo', bottle: 'garrafa', 'teddy bear': 'bicho de pelúcia',
  'sports ball': 'bola', remote: 'controle remoto', scissors: 'tesoura', toothbrush: 'escova de dente', spoon: 'colher',
  fork: 'garfo', knife: 'faca', bowl: 'tigela', keyboard: 'teclado', mouse: 'mouse', dog: 'cachorro', cat: 'gato',
  backpack: 'mochila', handbag: 'bolsa', clock: 'relógio', 'potted plant': 'planta', toilet: 'vaso sanitário', sink: 'pia',
  refrigerator: 'geladeira', microwave: 'micro-ondas', oven: 'forno', umbrella: 'guarda-chuva', kite: 'pipa', frisbee: 'frisbee',
};
const SEM_EVENTO = new Set(['corpo.agitacao']); // muda demais; fica só no resumo

export class Motor {
  constructor(opcoes) {
    this.o = opcoes; // {video, canvas, aoAtualizar, aoErro}
    this.faixas = new Map(); this.perdidas = []; this.prox = 1;
    this.objetos = []; this.luz = null;
    this.buf = { leituras: [], eventos: [], ambiente: [] };
    this.rodando = false;
    this.frame = 0;
    this.mostrarEsqueleto = true;
  }

  async carregar(progresso = () => { }) {
    progresso('Carregando motor de visão…');
    const fs = await FilesetResolver.forVisionTasks(new URL('../lib/wasm', import.meta.url).href);
    const tentar = async (cls, base, extra) => {
      for (const delegate of ['GPU', 'CPU']) {
        try { return await cls.createFromOptions(fs, { baseOptions: { modelAssetPath: base, delegate }, runningMode: 'VIDEO', ...extra }); }
        catch (e) { if (delegate === 'CPU') throw e; }
      }
    };
    const m = p => new URL('../models/' + p, import.meta.url).href;
    progresso('Carregando leitura do corpo…');
    this.pose = await tentar(PoseLandmarker, m('pose_landmarker_lite.task'), { numPoses: 4, minPoseDetectionConfidence: 0.5, minTrackingConfidence: 0.5 });
    progresso('Carregando leitura do rosto…');
    this.face = await tentar(FaceLandmarker, m('face_landmarker.task'), { numFaces: 4, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true, minFaceDetectionConfidence: 0.5 });
    progresso('Carregando leitura de objetos…');
    this.obj = await tentar(ObjectDetector, m('efficientdet_lite0.tflite'), { maxResults: 12, scoreThreshold: 0.4 });
    progresso('Pronto');
  }

  async iniciar({ sessao, camera = 'environment', calibracao = 90, participantes = [], contexto }) {
    this.sessao = sessao; this.participantes = participantes; this.contexto = contexto;
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: camera, width: { ideal: 960 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    const v = this.o.video;
    v.srcObject = this.stream; v.muted = true; v.playsInline = true;
    await v.play();
    try { this.audio = new Audio(this.stream, calibracao); await this.audio.retomar(); } catch (e) { this.audio = null; this.o.aoErro?.('Microfone indisponível: ' + e.message); }
    try { this.wake = await navigator.wakeLock?.request('screen'); } catch { }
    this.rodando = true;
    this.tSeg = setInterval(() => this.fecharSegundo().catch(e => this.o.aoErro?.(e.message)), 1000);
    this.tLuz = document.createElement('canvas'); this.tLuz.width = 32; this.tLuz.height = 24;
    this.loop();
  }

  async parar() {
    this.rodando = false;
    clearInterval(this.tSeg);
    await this.fecharSegundo().catch(() => { });
    this.stream?.getTracks().forEach(t => t.stop());
    this.audio?.fechar(); this.audio = null;
    try { await this.wake?.release(); } catch { }
    this.o.video.srcObject = null;
    this.faixas.clear(); this.perdidas = [];
  }

  loop() {
    if (!this.rodando) return;
    const v = this.o.video;
    const prox = () => v.requestVideoFrameCallback ? v.requestVideoFrameCallback(() => this.loop()) : requestAnimationFrame(() => this.loop());
    if (v.readyState < 2) return prox();
    try { this.processar(); } catch (e) { console.error(e); }
    prox();
  }

  processar() {
    const v = this.o.video, W = v.videoWidth, H = v.videoHeight;
    const agora = performance.now(), parede = Date.now();
    this.frame++;
    // objetos 1x por segundo
    if (!this.tObj || agora - this.tObj > 1000) {
      this.tObj = agora;
      const r = this.obj.detectForVideo(v, agora);
      this.objetos = r.detections.map(d => {
        const c = d.categories[0], bb = d.boundingBox;
        return { rotulo: OBJ_PT[c.categoryName] ?? c.categoryName, score: c.score, caixa: [bb.originX / W, bb.originY / H, (bb.originX + bb.width) / W, (bb.originY + bb.height) / H] };
      });
      this.medirLuz(v);
    }
    const rp = this.pose.detectForVideo(v, agora + 0.1);
    const rodarRosto = this.frame % 2 === 0;
    const rf = rodarRosto ? this.face.detectForVideo(v, agora + 0.2) : null;

    // -------- associar detecções a faixas (rastreio anônimo) --------
    const dets = rp.landmarks.map((lm, i) => ({ lm, nariz: [lm[0].x, lm[0].y], i }));
    const vistas = new Set();
    for (const d of dets) {
      const f = this.casar(d.nariz, vistas, parede);
      vistas.add(f.id);
      f.visto = parede;
      const c = lerCorpo(d.lm, W, H, parede, f.estCorpo, this.objetos);
      f.nariz = c.nariz; f.escala = c.escala; f.lm = d.lm; f.visCorpo = c.vis;
      this.acumular(f, c.leituras, c.numeros, parede);
    }
    if (rf) {
      rf.faceLandmarks.forEach((flm, i) => {
        const nz = [flm[1].x, flm[1].y];
        const f = this.casar(nz, null, parede, 0.12);
        vistas.add(f.id); f.visto = parede; f.temRosto = parede; f.nariz ??= nz;
        const r = lerRosto(rf.faceBlendshapes[i]?.categories ?? [], rf.facialTransformationMatrixes?.[i], parede, f.estRosto);
        f.confRosto = r.conf;
        this.acumular(f, r.leituras, r.numeros, parede);
        for (const [k, val] of Object.entries(r.blendshapes)) { if (k !== '_neutral') { f.acc.bs[k] = (f.acc.bs[k] ?? 0) + val; } }
        f.acc.nbs++;
        for (const m of r.micros) this.buf.eventos.push({ sessao: this.sessao, t: m.t0, ts: tsLocal(m.t0), pessoa: f.participante, faixa: f.faixa, tipo: 'micro-expressão', regiao: m.regiao, blendshape: m.blendshape, duracao_ms: m.duracao_ms, pico: m.pico, base: m.base });
        if (this.audio?.ultimo?.ativo) f.acc.boca += atividadeBoca(f.estRosto), f.acc.nboca++;
        f.flm = flm;
      });
    }
    // faixas perdidas
    for (const [id, f] of this.faixas) if (parede - f.visto > 3000) { this.faixas.delete(id); this.perdidas.push({ ...f, perdidaEm: parede }); }
    this.perdidas = this.perdidas.filter(p => parede - p.perdidaEm < 15000);
    this.autoAtribuir();
    this.desenhar(W, H, vistas);
  }

  casar(pt, usadas, t, limite = 0.18) {
    let melhor = null, md = limite;
    for (const f of this.faixas.values()) {
      if (usadas?.has(f.id) || !f.nariz) continue;
      const d = Math.hypot(f.nariz[0] - pt[0], f.nariz[1] - pt[1]);
      if (d < md) { md = d; melhor = f; }
    }
    if (melhor) { melhor.nariz = pt; return melhor; }
    // reaproveita participante de uma faixa perdida recentemente
    let herdada = null, hd = 0.35;
    for (const p of this.perdidas) {
      if (!p.participante || !p.nariz) continue;
      const d = Math.hypot(p.nariz[0] - pt[0], p.nariz[1] - pt[1]);
      if (d < hd) { hd = d; herdada = p; }
    }
    const id = this.prox++;
    const f = { id, faixa: 'F' + id, participante: herdada?.participante ?? null, nariz: pt, visto: t, estCorpo: novoEstadoCorpo(), estRosto: novoEstadoRosto(), estados: {}, acc: this.novoAcc() };
    if (herdada) this.perdidas = this.perdidas.filter(p => p !== herdada);
    this.faixas.set(id, f);
    this.o.aoFaixas?.();
    return f;
  }

  autoAtribuir() {
    const ps = this.participantes;
    if (ps.length !== 1 || this.faixas.size !== 1) return;
    const f = [...this.faixas.values()][0];
    if (!f.participante && ![...this.perdidas].some(p => p.participante)) { f.participante = ps[0]; this.o.aoFaixas?.(); }
  }

  atribuir(idFaixa, codigo) {
    const f = this.faixas.get(idFaixa);
    if (!f) return;
    for (const g of this.faixas.values()) if (g !== f && g.participante === codigo && codigo) g.participante = null;
    f.participante = codigo || null;
    this.o.aoFaixas?.();
  }

  novoAcc() { return { cat: {}, num: {}, bs: {}, nbs: 0, boca: 0, nboca: 0, quadros: 0 }; }

  acumular(f, leituras, numeros, t) {
    const a = f.acc; a.quadros++;
    for (const [k, l] of Object.entries(leituras)) {
      const val = l.e ?? l.v;
      const slot = (a.cat[k] ??= {});
      const s = (slot[val] ??= { c: 0, n: 0 });
      s.c += l.c; s.n++;
      // mudanças de estado (com 3 quadros de confirmação)
      if (SEM_EVENTO.has(k) || l.v === 'incerto') continue;
      const e = (f.estados[k] ??= { atual: null, cand: null, n: 0, t0: 0 });
      if (l.v === e.atual) { e.cand = null; continue; }
      if (l.v !== e.cand) { e.cand = l.v; e.n = 1; e.t0 = t; e.c = l.c; continue; }
      e.n++; e.c = Math.min(e.c, l.c);
      if (e.n >= 3) {
        if (e.atual !== null) this.buf.eventos.push({ sessao: this.sessao, t: e.t0, ts: tsLocal(e.t0), pessoa: f.participante, faixa: f.faixa, tipo: 'mudança de estado', campo: k, de: e.atual, para: l.v, c: r2(e.c) });
        e.atual = l.v; e.cand = null;
      }
    }
    for (const [k, x] of Object.entries(numeros)) { const s = (a.num[k] ??= [0, 0]); s[0] += x; s[1]++; }
  }

  medirLuz(v) {
    const c = this.tLuz.getContext('2d', { willReadFrequently: true });
    c.drawImage(v, 0, 0, 32, 24);
    const d = c.getImageData(0, 0, 32, 24).data;
    let s = 0, s2 = 0;
    for (let i = 0; i < d.length; i += 4) { const y = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255; s += y; s2 += y * y; }
    const n = d.length / 4, m = s / n;
    this.luz = { media: m, contraste: Math.sqrt(Math.max(0, s2 / n - m * m)) };
    c.clearRect(0, 0, 32, 24); // descarta o quadro
  }

  // Qualidade de leitura de uma faixa e da cena
  qualidade(f) {
    const motivos = [];
    let q = 1;
    const luz = this.luz?.media ?? 0.5;
    if (luz < 0.15) { q *= 0.4; motivos.push('ambiente escuro'); } else if (luz < 0.28) { q *= 0.75; motivos.push('pouca luz'); } else if (luz > 0.9) { q *= 0.7; motivos.push('luz estourada'); }
    if (f) {
      if ((f.visCorpo ?? 0) < 0.5) { q *= 0.7; motivos.push('corpo cortado ou encoberto'); }
      if (!f.temRosto || Date.now() - f.temRosto > 1500) { q *= 0.75; motivos.push('rosto não visível'); }
      else if ((f.confRosto ?? 1) < 0.6) { q *= 0.85; motivos.push('rosto de lado'); }
    }
    return { v: q > 0.75 ? 'boa' : q > 0.5 ? 'regular' : 'ruim', c: r2(q), motivos };
  }

  async fecharSegundo() {
    const t = Date.now(), ts = tsLocal(t);
    const som = this.audio?.resumoSegundo();
    // atribuição da voz pela boca que mais se moveu durante a fala
    let falante = null, confFala = 0;
    if (som && som.fracFala > 0.15) {
      const sc = [...this.faixas.values()].map(f => [f, f.acc.nboca ? f.acc.boca / f.acc.nboca : 0]);
      const tot = sc.reduce((a, x) => a + x[1], 0);
      const best = sc.sort((a, b) => b[1] - a[1])[0];
      if (best && best[1] > 0.03) { falante = best[0]; confFala = clamp01((best[1] / tot) * clamp01(best[1] / 0.08)) * 0.85; }
    }
    const leituras = [];
    for (const f of this.faixas.values()) {
      const a = f.acc;
      if (!a.quadros) continue;
      const cat = {};
      for (const [k, slot] of Object.entries(a.cat)) {
        let mv = null, ms = -1, tot = 0;
        for (const [val, s] of Object.entries(slot)) { tot += s.n; if (s.c > ms) { ms = s.c; mv = val; } }
        const s = slot[mv];
        cat[k] = L(mv, (s.c / s.n) * (0.5 + 0.5 * s.n / tot));
      }
      const med = {};
      for (const [k, [s, n]] of Object.entries(a.num)) med[k] = r2(s / n);
      const reg = aninhar(cat);
      // voz
      if (som && som.fracFala > 0.15) {
        if (f === falante && confFala >= 0.2) {
          reg.voz = { falando: L('sim', confFala), ...aninhar(som.leituras).som };
          delete reg.voz.ambiente;
          reg.voz.db = som.numeros['som.db_max']; if (som.numeros['som.tom_hz']) reg.voz.tom_hz = som.numeros['som.tom_hz'];
        } else reg.voz = { falando: f.temRosto && t - f.temRosto < 1500 ? L('não', 0.6) : L('não sabido (rosto não visível)', 0.3) };
      } else reg.voz = { falando: L('não', som ? 0.7 : 0.3) };
      const bs = {};
      if (a.nbs) for (const [k, s] of Object.entries(a.bs)) bs[k] = r2(s / a.nbs);
      leituras.push({ sessao: this.sessao, t, ts, pessoa: f.participante, faixa: f.faixa, qualidade: this.qualidade(f), ...reg, medidas: aninhar(med), blendshapes: a.nbs ? bs : undefined, quadros: a.quadros });
      f.acc = this.novoAcc();
      f.ultimaLeitura = leituras.at(-1);
    }
    const luz = this.luz;
    const amb = {
      sessao: this.sessao, t, ts,
      pessoas_na_cena: this.faixas.size,
      luz: luz ? { ...L(luz.media < 0.15 ? 'escuro' : luz.media < 0.28 ? 'pouca luz' : luz.media > 0.9 ? 'muito claro' : 'adequada', 0.8), nivel: r2(luz.media), contraste: r2(luz.contraste) } : undefined,
      som: som ? { ...aninhar(som.leituras).som, ...Object.fromEntries(Object.entries(som.numeros).map(([k, v]) => [k.slice(4), v])), atribuido_a: falante ? (falante.participante ?? falante.faixa) : null, atribuicao_c: falante ? r2(confFala) : undefined } : undefined,
      objetos: [...new Set(this.objetos.filter(o => o.rotulo !== 'pessoa').map(o => o.rotulo))],
      atividade: this.contexto?.atividade ?? null, local: this.contexto?.local ?? null,
      qualidade_cena: this.qualidade(null),
    };
    this.buf.ambiente.push(amb);
    this.buf.leituras.push(...leituras);
    this.ultimoAmb = amb;
    const { leituras: l, eventos: e, ambiente: am } = this.buf;
    this.buf = { leituras: [], eventos: [], ambiente: [] };
    await db.putMuitos('leituras', l); await db.putMuitos('eventos', e); await db.putMuitos('ambiente', am);
    this.contagem = { l: (this.contagem?.l ?? 0) + l.length, e: (this.contagem?.e ?? 0) + e.length, a: (this.contagem?.a ?? 0) + am.length };
    this.o.aoAtualizar?.({ leituras, amb, eventos: e });
  }

  desenhar(W, H, vistas) {
    const cv = this.o.canvas;
    if (cv.width !== W) { cv.width = W; cv.height = H; }
    const g = cv.getContext('2d');
    g.clearRect(0, 0, W, H);
    const lig = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28], [27, 31], [28, 32], [15, 19], [16, 20]];
    for (const f of this.faixas.values()) {
      if (!vistas.has(f.id)) continue;
      const cor = f.participante ? '#ffd400' : '#ffffff';
      if (this.mostrarEsqueleto && f.lm) {
        g.strokeStyle = cor; g.lineWidth = Math.max(2, W / 240); g.globalAlpha = 0.85;
        for (const [a, b] of lig) {
          const p = f.lm[a], q = f.lm[b];
          if ((p.visibility ?? 1) < 0.4 || (q.visibility ?? 1) < 0.4) continue;
          g.beginPath(); g.moveTo(p.x * W, p.y * H); g.lineTo(q.x * W, q.y * H); g.stroke();
        }
        g.globalAlpha = 1;
      }
      if (f.nariz) {
        const txt = f.participante ?? f.faixa, fs = Math.max(16, W / 28);
        g.font = `700 ${fs}px system-ui, sans-serif`;
        const w = g.measureText(txt).width + fs * 0.8, x = f.nariz[0] * W - w / 2, y = Math.max(4, f.nariz[1] * H - fs * 3.2);
        g.fillStyle = cor; g.fillRect(x, y, w, fs * 1.5);
        g.fillStyle = '#111'; g.fillText(txt, x + fs * 0.4, y + fs * 1.1);
      }
    }
  }
}
