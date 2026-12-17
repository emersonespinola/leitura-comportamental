// Utilidades compartilhadas
export const LIMIAR_CONFIANCA = 0.5;

// Leitura com confiança. Abaixo do limiar vira "incerto", guardando a estimativa.
export function L(v, c) {
  c = Math.max(0, Math.min(1, +c || 0));
  c = Math.round(c * 100) / 100;
  return c < LIMIAR_CONFIANCA ? { v: 'incerto', e: v, c } : { v, c };
}

export const r2 = x => Math.round(x * 100) / 100;
export const r1 = x => Math.round(x * 10) / 10;
export const clamp01 = x => Math.max(0, Math.min(1, x));

// Data/hora local com milissegundos e fuso, ex.: 2026-11-16T10:03:53.123-03:00
export function tsLocal(ms = Date.now()) {
  const d = new Date(ms), p = (n, l = 2) => String(n).padStart(l, '0');
  const off = -d.getTimezoneOffset(), s = off >= 0 ? '+' : '-', a = Math.abs(off);
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}${s}${p(a / 60 | 0)}:${p(a % 60)}`;
}

export function horaCurta(ms) {
  return new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function idCurto(prefixo = '') {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  const r = crypto.getRandomValues(new Uint8Array(4));
  for (const b of r) s += a[b % a.length];
  return prefixo + s;
}

// Converte {'corpo.mao_dir.posicao': x} em objeto aninhado
export function aninhar(plano) {
  const o = {};
  for (const [k, v] of Object.entries(plano)) {
    const ps = k.split('.');
    let n = o;
    for (let i = 0; i < ps.length - 1; i++) n = n[ps[i]] ??= {};
    n[ps.at(-1)] = v;
  }
  return o;
}

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// Série temporal curta com janela por tempo
export class Serie {
  constructor(janelaMs = 2000) { this.j = janelaMs; this.t = []; this.v = []; }
  add(t, v) {
    this.t.push(t); this.v.push(v);
    while (this.t.length && t - this.t[0] > this.j) { this.t.shift(); this.v.shift(); }
  }
  get n() { return this.t.length; }
  get dur() { return this.n > 1 ? (this.t.at(-1) - this.t[0]) / 1000 : 0; }
  limpar() { this.t = []; this.v = []; }
}

// Analisa movimento de um ponto 2D (já normalizado pela escala do corpo).
// Devolve velocidade média (escalas/s), amplitude e frequência de oscilação (Hz).
export function analisarMovimento(serie) {
  const n = serie.n;
  if (n < 4 || serie.dur < 0.4) return null;
  const P = serie.v, T = serie.t;
  let dist = 0, minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9;
  for (let i = 0; i < n; i++) {
    const [x, y] = P[i];
    minx = Math.min(minx, x); maxx = Math.max(maxx, x); miny = Math.min(miny, y); maxy = Math.max(maxy, y);
    if (i) dist += Math.hypot(x - P[i - 1][0], y - P[i - 1][1]);
  }
  const vel = dist / serie.dur;
  const ampX = maxx - minx, ampY = maxy - miny;
  const eixo = ampX >= ampY ? 0 : 1, amp = Math.max(ampX, ampY);
  // cruzamentos da média no eixo dominante
  let m = 0; for (const p of P) m += p[eixo]; m /= n;
  let cruz = 0, sinal = 0;
  const hist = amp * 0.15;
  for (const p of P) {
    const d = p[eixo] - m;
    const s = d > hist ? 1 : d < -hist ? -1 : 0;
    if (s && sinal && s !== sinal) cruz++;
    if (s) sinal = s;
  }
  const freq = cruz / 2 / serie.dur;
  return { vel, amp, freq, eixo: eixo ? 'vertical' : 'horizontal', dur: serie.dur, t0: T[0] };
}
