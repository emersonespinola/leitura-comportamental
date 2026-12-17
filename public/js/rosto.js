// Leitura do rosto por região a partir dos 52 "blendshapes" do MediaPipe Face Landmarker.
import { L, r1, r2, clamp01, Serie } from './util.js';

export function novoEstadoRosto() {
  return { piscando: false, piscadas: [], base: {}, picos: {}, boca: new Serie(600), ultT: 0 };
}

// Ângulos da cabeça a partir da matriz de transformação (coluna-maior)
function angulosCabeca(m) {
  if (!m) return null;
  const d = m.data ?? m;
  const r00 = d[0], r10 = d[1], r20 = d[2], r21 = d[6], r22 = d[10];
  const pitch = Math.atan2(r21, r22) * 180 / Math.PI;
  const yaw = Math.atan2(-r20, Math.hypot(r00, r10)) * 180 / Math.PI;
  const roll = Math.atan2(r10, r00) * 180 / Math.PI;
  return { pitch, yaw, roll };
}

const MICRO_MIN = 40, MICRO_MAX = 500, MICRO_SUBIDA = 0.25;

// bs: [{categoryName, score}], mat: matriz, t: ms. Retorna leituras, números e eventos de micro-expressão.
export function lerRosto(bs, mat, t, est) {
  const b = {};
  for (const x of bs) b[x.categoryName] = x.score;
  const g = k => b[k] ?? 0;
  const med = (a, c) => (g(a) + g(c)) / 2;
  const out = {}, num = {}, micros = [];

  const ang = angulosCabeca(mat);
  // De lado ou muito inclinado reduz a confiança
  let conf = 0.9;
  if (ang) {
    num['rosto.cabeca.yaw_graus'] = r1(ang.yaw);
    num['rosto.cabeca.pitch_graus'] = r1(ang.pitch);
    num['rosto.cabeca.roll_graus'] = r1(ang.roll);
    const desvio = Math.max(Math.abs(ang.yaw) / 45, Math.abs(ang.pitch) / 35);
    conf = clamp01(0.95 - Math.max(0, desvio - 0.4) * 0.8);
    out['rosto.orientacao'] = L(Math.abs(ang.yaw) > 35 ? 'de lado' : Math.abs(ang.yaw) > 15 ? (ang.yaw > 0 ? 'virado para a esquerda' : 'virado para a direita') : ang.pitch > 18 ? 'olhando para baixo' : ang.pitch < -18 ? 'olhando para cima' : 'de frente', 0.9);
  }

  // ---------- olhos ----------
  const blink = med('eyeBlinkLeft', 'eyeBlinkRight'), squint = med('eyeSquintLeft', 'eyeSquintRight'), wide = med('eyeWideLeft', 'eyeWideRight');
  out['rosto.olhos.abertura'] = L(blink > 0.55 ? 'fechados' : squint > 0.5 ? 'semicerrados (apertados)' : wide > 0.35 ? 'arregalados' : 'abertos', conf);
  // piscadas por minuto
  if (!est.piscando && blink > 0.5) { est.piscando = true; est.piscadas.push(t); }
  else if (est.piscando && blink < 0.3) est.piscando = false;
  est.piscadas = est.piscadas.filter(x => t - x < 60000);
  num['rosto.olhos.piscadas_por_min'] = est.piscadas.length;
  // direção do olhar (esq/dir da pessoa)
  const h = (g('eyeLookOutLeft') + g('eyeLookInRight')) / 2 - (g('eyeLookOutRight') + g('eyeLookInLeft')) / 2;
  const v = med('eyeLookUpLeft', 'eyeLookUpRight') - med('eyeLookDownLeft', 'eyeLookDownRight');
  let olhar = 'para frente';
  if (Math.abs(h) > Math.abs(v) && Math.abs(h) > 0.25) olhar = h > 0 ? 'para a esquerda' : 'para a direita';
  else if (v > 0.25) olhar = 'para cima'; else if (v < -0.3) olhar = 'para baixo';
  out['rosto.olhos.olhar'] = L(olhar, blink > 0.5 ? 0.3 : conf * 0.75);

  // ---------- sobrancelhas ----------
  const down = med('browDownLeft', 'browDownRight'), inner = g('browInnerUp'), outer = med('browOuterUpLeft', 'browOuterUpRight');
  out['rosto.sobrancelhas'] = L(down > 0.35 ? 'franzidas (para baixo e juntas)' : inner > 0.45 && outer < 0.3 ? 'parte interna levantada' : outer > 0.35 || inner > 0.5 ? 'levantadas' : 'neutras', conf);

  // ---------- boca e lábios ----------
  const smile = med('mouthSmileLeft', 'mouthSmileRight'), frown = med('mouthFrownLeft', 'mouthFrownRight'), jaw = g('jawOpen');
  const press = med('mouthPressLeft', 'mouthPressRight'), stretch = med('mouthStretchLeft', 'mouthStretchRight');
  const pucker = g('mouthPucker'), funnel = g('mouthFunnel'), roll = (g('mouthRollLower') + g('mouthRollUpper')) / 2;
  let boca = 'fechada, neutra';
  if (jaw > 0.45) boca = smile > 0.35 ? 'aberta com sorriso' : stretch > 0.3 ? 'aberta e esticada' : 'aberta';
  else if (smile > 0.35) boca = 'sorriso';
  else if (pucker > 0.5 || funnel > 0.4) boca = 'bico / lábios projetados';
  else if (jaw > 0.15) boca = 'entreaberta';
  out['rosto.boca'] = L(boca, conf);
  out['rosto.labios'] = L(press > 0.35 ? 'pressionados' : roll > 0.35 ? 'recolhidos (mordendo ou para dentro)' : frown > 0.3 ? 'cantos para baixo' : stretch > 0.35 ? 'esticados para os lados' : 'relaxados', conf * 0.85);

  // ---------- bochechas, nariz, mandíbula ----------
  out['rosto.bochechas'] = L(g('cheekPuff') > 0.35 ? 'infladas' : med('cheekSquintLeft', 'cheekSquintRight') > 0.35 ? 'elevadas' : 'neutras', conf * 0.8);
  out['rosto.nariz'] = L(med('noseSneerLeft', 'noseSneerRight') > 0.3 ? 'franzido' : 'neutro', conf * 0.8);
  const lat = g('jawLeft') - g('jawRight');
  out['rosto.mandibula'] = L(g('jawForward') > 0.3 ? 'projetada para frente' : Math.abs(lat) > 0.25 ? 'deslocada para o lado' : jaw > 0.45 ? 'aberta' : 'relaxada', conf * 0.8);
  num['rosto.mandibula.abertura'] = r2(jaw);

  // ---------- padrão de expressão (combinação, não diagnóstico de emoção) ----------
  const cand = [
    ['riso', Math.min(smile, jaw * 1.5)],
    ['sorriso', smile * 0.9],
    ['choro (padrão facial)', Math.min(inner + frown * 0.6, squint + jaw * 0.5 + stretch * 0.5) * 0.8],
    ['tensão / irritação', (down + press * 0.7 + med('noseSneerLeft', 'noseSneerRight') * 0.6) / 1.6],
    ['tristeza', (inner * 0.7 + frown) / 1.5],
    ['surpresa', Math.min(wide + outer, jaw + 0.2) * 0.75],
    ['desagrado', (med('noseSneerLeft', 'noseSneerRight') + g('mouthUpperUpLeft') * 0.5 + frown * 0.5) / 1.4],
  ];
  cand.sort((a, c) => c[1] - a[1]);
  const [nome, sc] = cand[0];
  out['rosto.expressao'] = sc > 0.35 ? L(nome, conf * clamp01(0.4 + sc)) : L('neutra', conf * clamp01(0.95 - sc));

  // ---------- micro-expressões: picos breves (40-500 ms) acima da linha de base ----------
  const dt = est.ultT ? t - est.ultT : 33; est.ultT = t;
  const alfa = clamp01(dt / 3000);
  for (const [k, val] of Object.entries(b)) {
    if (k === '_neutral' || k.startsWith('eyeBlink') || k.startsWith('eyeLook')) continue;
    const base = est.base[k] ?? val;
    const pk = est.picos[k];
    if (!pk && val - base > MICRO_SUBIDA) est.picos[k] = { t0: t, max: val, base };
    else if (pk) {
      pk.max = Math.max(pk.max, val);
      if (val - pk.base < MICRO_SUBIDA * 0.5) {
        const d = t - pk.t0;
        if (d >= MICRO_MIN && d <= MICRO_MAX) micros.push({ blendshape: k, regiao: regiaoDe(k), duracao_ms: Math.round(d), pico: r2(pk.max), base: r2(pk.base), t0: pk.t0 });
        delete est.picos[k];
      } else if (t - pk.t0 > MICRO_MAX * 2) delete est.picos[k];
    }
    if (!est.picos[k]) est.base[k] = base + (val - base) * alfa;
  }

  // movimento da boca (para atribuir voz)
  est.boca.add(t, jaw + g('mouthLowerDownLeft') * 0.5 + g('mouthLowerDownRight') * 0.5 + g('mouthFunnel') * 0.3);

  return { leituras: out, numeros: num, micros, blendshapes: b, conf };
}

// Quanto a boca se mexeu nos últimos ~600 ms (para atribuir a voz)
export function atividadeBoca(est) {
  const v = est.boca.v;
  if (v.length < 4) return 0;
  let m = 0; for (const x of v) m += x; m /= v.length;
  let s = 0; for (const x of v) s += (x - m) ** 2;
  return Math.sqrt(s / v.length) + m * 0.15;
}

export function regiaoDe(k) {
  if (k.startsWith('eye')) return 'olhos';
  if (k.startsWith('brow')) return 'sobrancelhas';
  if (k.startsWith('cheek')) return 'bochechas';
  if (k.startsWith('nose')) return 'nariz';
  if (k.startsWith('jaw')) return 'mandíbula';
  if (k.startsWith('mouth')) return 'lábios/boca';
  return 'outro';
}
