// Leitura da voz/ambiente sonoro. O áudio é analisado em memória e descartado: nada é gravado.
import { L, r1, r2, clamp01 } from './util.js';

export class Audio {
  constructor(stream, calibracao = 90) {
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.stream = stream;
    this.cal = calibracao; // dB SPL ≈ dBFS + cal
    this.hist = []; // quadros dos últimos 10 s: {t, db}
    this.seg = []; // quadros do segundo corrente
    this.vozDesde = 0;
    this.ultimo = null;
  }
  async retomar() {
    await this.ctx.audioWorklet.addModule(new URL('./audio-worklet.js', import.meta.url).href);
    this.src = this.ctx.createMediaStreamSource(this.stream);
    this.no = new AudioWorkletNode(this.ctx, 'medidor', { numberOfOutputs: 0 });
    this.no.port.onmessage = e => this.quadro(performance.now(), e.data);
    this.src.connect(this.no); // não conecta à saída: nada é reproduzido
    await this.ctx.resume();
  }
  fechar() { try { this.src?.disconnect(); this.no?.port.close(); this.ctx.close(); } catch { } }

  quadro(t, m) {
    const db = Math.max(0, m.dbfs + this.cal);
    this.hist.push({ t, db }); while (this.hist.length && t - this.hist[0].t > 10000) this.hist.shift();
    const piso = this.pisoRuido();
    const vozeado = m.clareza > 0.5 && m.f0 >= 80 && m.f0 <= 1000;
    const ativo = db > piso + 8 && (vozeado || (m.zcr > 100 && m.zcr < 3500));
    if (ativo && !this.vozDesde) this.vozDesde = t; else if (!ativo) this.vozDesde = 0;
    const q = { t, db, f0: vozeado ? m.f0 : 0, clareza: m.clareza, ativo, piso };
    this.seg.push(q);
    this.ultimo = q;
  }

  pisoRuido() {
    if (this.hist.length < 10) return 35;
    const o = this.hist.map(h => h.db).sort((a, b) => a - b);
    return Math.max(25, o[Math.floor(o.length * 0.1)]);
  }

  // Resumo do último segundo. Retorna leituras planas do som e lista de quadros.
  resumoSegundo() {
    const q = this.seg; this.seg = [];
    if (!q.length) return null;
    const dbs = q.map(x => x.db), ativos = q.filter(x => x.ativo);
    const dbMed = 10 * Math.log10(dbs.reduce((a, x) => a + 10 ** (x / 10), 0) / dbs.length);
    const dbMax = Math.max(...dbs);
    const f0s = ativos.map(x => x.f0).filter(Boolean);
    const f0 = f0s.length ? f0s.reduce((a, x) => a + x, 0) / f0s.length : 0;
    const f0dp = f0s.length > 1 ? Math.sqrt(f0s.reduce((a, x) => a + (x - f0) ** 2, 0) / f0s.length) : 0;
    const fracFala = ativos.length / q.length;
    // ritmo: inícios de rajadas de voz por segundo (aproxima sílabas/soluços)
    let inicios = 0; for (let i = 1; i < q.length; i++) if (q[i].ativo && !q[i - 1].ativo) inicios++;
    const dur = q.length > 1 ? (q.at(-1).t - q[0].t) / 1000 + 0.05 : 1;
    const ritmo = inicios / dur;
    const piso = q.at(-1).piso;
    const dbVoz = ativos.length ? Math.max(...ativos.map(x => x.db)) : 0;

    const out = {}, num = {
      'som.db_medio': r1(dbMed), 'som.db_max': r1(dbMax), 'som.ruido_fundo_db': r1(piso),
      'som.fala_fracao': r2(fracFala), 'som.ritmo_rajadas_por_s': r1(ritmo),
    };
    if (f0) { num['som.tom_hz'] = Math.round(f0); num['som.tom_variacao_hz'] = Math.round(f0dp); }

    let tipo = 'silêncio', c = 0.7;
    if (fracFala > 0.15) {
      const sust = this.vozDesde ? (q.at(-1).t - this.vozDesde) / 1000 : 0;
      if (dbVoz > piso + 28 && f0 > 380 && fracFala > 0.4) { tipo = 'grito'; c = 0.55 + clamp01((dbVoz - piso - 28) / 20) * 0.3; }
      else if (f0 > 300 && f0dp > 40 && ritmo >= 1 && ritmo <= 4 && fracFala > 0.3) { tipo = 'choro (padrão sonoro)'; c = 0.5 + clamp01(f0dp / 200) * 0.2; }
      else if (f0 && sust > 1.5 && f0dp < 15 && ritmo < 0.8) { tipo = 'vocalização sustentada (som contínuo)'; c = 0.55; }
      else { tipo = 'fala ou vocalização'; c = 0.5 + fracFala * 0.3; }
    }
    out['som.tipo'] = L(tipo, c);
    out['som.intensidade'] = L(dbVoz === 0 ? 'sem voz' : dbVoz < 50 ? 'voz baixa' : dbVoz < 68 ? 'voz normal' : dbVoz < 82 ? 'voz alta' : 'voz muito alta', ativos.length ? 0.75 : 0.8);
    if (f0) out['som.tom'] = L(f0 < 165 ? 'grave' : f0 < 300 ? 'médio' : f0 < 450 ? 'agudo' : 'muito agudo', 0.65);
    if (fracFala > 0.15) out['som.ritmo'] = L(ritmo > 4 ? 'muito rápido' : ritmo > 2.5 ? 'rápido' : ritmo > 1 ? 'normal' : 'lento / contínuo', 0.55);
    out['som.ambiente'] = L(piso < 40 ? 'silencioso' : piso < 55 ? 'ruído moderado' : piso < 70 ? 'barulhento' : 'muito barulhento', 0.7);
    return { leituras: out, numeros: num, fracFala, dbVoz, quadros: q };
  }
}
