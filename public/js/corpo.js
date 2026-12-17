// Leitura do corpo a partir dos 33 pontos do MediaPipe Pose.
// Lado "dir"/"esq" é o lado anatômico da pessoa.
import { L, r1, r2, clamp01, Serie, analisarMovimento } from './util.js';

const P = {
  nariz: 0, olhoE: 2, olhoD: 5, orelhaE: 7, orelhaD: 8, bocaE: 9, bocaD: 10,
  ombroE: 11, ombroD: 12, cotoveloE: 13, cotoveloD: 14, pulsoE: 15, pulsoD: 16,
  indicadorE: 19, indicadorD: 20, quadrilE: 23, quadrilD: 24, joelhoE: 25, joelhoD: 26,
  tornozeloE: 27, tornozeloD: 28, peE: 31, peD: 32,
};

const ang = (a, b) => { // ângulo entre vetores (graus)
  const d = Math.hypot(...a) * Math.hypot(...b);
  return d ? Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1]) / d))) * 180 / Math.PI : 0;
};
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
// distância de um ponto a um segmento
function distSeg(p, a, b) {
  const ab = sub(b, a), ap = sub(p, a), l2 = ab[0] ** 2 + ab[1] ** 2;
  const t = l2 ? Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1]) / l2)) : 0;
  return dist(p, [a[0] + t * ab[0], a[1] + t * ab[1]]);
}

// Estado por faixa (pessoa rastreada): séries de movimento
export function novoEstadoCorpo() {
  const s = {};
  for (const k of ['mao_dir', 'mao_esq', 'antebraco_dir', 'antebraco_esq', 'braco_dir', 'braco_esq', 'perna_dir', 'perna_esq', 'pe_dir', 'pe_esq', 'cabeca', 'tronco']) s[k] = new Serie(2000);
  s.agit = 0; s.ultT = 0;
  return s;
}

function classificarMov(m, parte, conf) {
  if (!m) return L('parado', conf * 0.4);
  const { vel, amp, freq } = m;
  const pequenas = parte === 'cabeca' || parte === 'tronco';
  const limiarParado = pequenas ? 0.12 : 0.25;
  if (vel < limiarParado) return L('parado', conf * 0.9);
  if (parte.startsWith('mao') && freq >= 2.5 && amp > 0.12 && amp < 1.2) return L('agitando (repetitivo rápido)', conf * Math.min(1, 0.55 + freq / 10));
  if (freq >= (pequenas ? 0.5 : 1) && amp > (pequenas ? 0.05 : 0.15)) return L(parte === 'tronco' ? 'balançando (para frente e para trás ou lados)' : 'balançando', conf * Math.min(1, 0.5 + freq / 6));
  if (vel > (pequenas ? 1.2 : 3)) return L('movimento brusco', conf * 0.8);
  return L('movendo', conf * 0.8);
}

// lm: landmarks normalizados; W,H: tamanho do vídeo; t: ms; obj: objetos detectados [{rotulo, caixa:[x0,y0,x1,y1] normalizada}]
export function lerCorpo(lm, W, H, t, est, objetos = []) {
  const p = i => [lm[i].x * W, lm[i].y * H];
  const vis = (...is) => Math.min(...is.map(i => lm[i].visibility ?? lm[i].presence ?? 0.5));
  const out = {}, num = {};

  const oD = p(P.ombroD), oE = p(P.ombroE), qD = p(P.quadrilD), qE = p(P.quadrilE);
  const oM = mid(oD, oE), qM = mid(qD, qE);
  const visTronco = vis(P.ombroD, P.ombroE, P.quadrilD, P.quadrilE);
  const larguraOmbros = dist(oD, oE), tronco = dist(oM, qM);
  const s = Math.max(larguraOmbros, tronco * 0.55, 1); // escala do corpo em px
  const norm = q => [q[0] / s, q[1] / s];

  // ---------- postura ----------
  const vTronco = sub(oM, qM); // aponta para cima
  const inclTronco = ang(vTronco, [0, -1]);
  num['corpo.tronco.inclinacao_graus'] = r1(inclTronco);
  const coxa = side => {
    const q = p(side === 'D' ? P.quadrilD : P.quadrilE), j = p(side === 'D' ? P.joelhoD : P.joelhoE), tz = p(side === 'D' ? P.tornozeloD : P.tornozeloE);
    const v = vis(side === 'D' ? P.quadrilD : P.quadrilE, side === 'D' ? P.joelhoD : P.joelhoE);
    return { a: ang(sub(j, q), [0, 1]), canela: ang(sub(tz, j), [0, 1]), v, vt: vis(side === 'D' ? P.tornozeloD : P.tornozeloE), joelho: ang(sub(q, j), sub(tz, j)) };
  };
  const cD = coxa('D'), cE = coxa('E');
  const c = cD.v >= cE.v ? cD : cE;
  let postura, pc;
  if (inclTronco > 60) { postura = 'deitada'; pc = visTronco * clamp01((inclTronco - 45) / 30); }
  else if (c.v < 0.35) { postura = 'indefinida (pernas fora da imagem)'; pc = 0.3; }
  else if (c.a > 50) {
    if (c.vt > 0.4 && c.joelho < 70 && inclTronco > 25) { postura = 'agachada'; pc = c.v * 0.7; }
    else { postura = 'sentada'; pc = Math.min(visTronco, c.v) * clamp01((c.a - 35) / 30); }
  } else if (c.a < 30 && (c.vt < 0.4 || c.canela < 35)) { postura = 'em pé'; pc = Math.min(visTronco, c.v) * clamp01((40 - c.a) / 20); }
  else { postura = c.joelho < 120 ? 'ajoelhada ou semi-sentada' : 'em pé'; pc = c.v * 0.5; }
  out['corpo.postura'] = L(postura, pc);
  num['corpo.coxa_angulo_graus'] = r1(c.a);

  // ---------- apoio (objeto sob o quadril) ----------
  const qn = [qM[0] / W, qM[1] / H];
  const apoio = objetos.find(o => ['cadeira', 'sofá', 'cama', 'banco'].includes(o.rotulo) && qn[0] >= o.caixa[0] && qn[0] <= o.caixa[2] && qn[1] >= o.caixa[1] - 0.05 && qn[1] <= o.caixa[3] + 0.05);
  if (postura === 'sentada' || postura === 'deitada') out['corpo.apoio'] = apoio ? L(apoio.rotulo, Math.min(pc, apoio.score)) : L('não identificado (chão ou fora da imagem)', 0.5 * pc);

  // ---------- tronco: balanço ----------
  est.tronco.add(t, norm(sub(oM, qM)));
  out['corpo.tronco.inclinacao'] = L(inclTronco < 12 ? 'ereto' : inclTronco < 35 ? 'levemente inclinado' : inclTronco < 60 ? 'inclinado' : 'muito inclinado', visTronco);
  const mTr = analisarMovimento(est.tronco);
  out['corpo.tronco.movimento'] = classificarMov(mTr, 'tronco', visTronco);
  if (mTr) num['corpo.tronco.freq_hz'] = r2(mTr.freq);

  // ---------- cabeça ----------
  const nz = p(P.nariz), olD = p(P.olhoD), olE = p(P.olhoE);
  const visCab = vis(P.nariz, P.olhoD, P.olhoE);
  const rollCab = Math.atan2(olE[1] - olD[1], olE[0] - olD[0]) * 180 / Math.PI;
  est.cabeca.add(t, norm(sub(nz, oM)));
  num['corpo.cabeca.inclinacao_lateral_graus'] = r1(rollCab);
  const mCab = analisarMovimento(est.cabeca);
  out['corpo.cabeca.movimento'] = classificarMov(mCab, 'cabeca', visCab);
  if (mCab) num['corpo.cabeca.freq_hz'] = r2(mCab.freq);
  const altCab = (oM[1] - nz[1]) / s; // nariz acima dos ombros, em escalas
  out['corpo.cabeca.posicao'] = L(altCab < 0.15 ? 'baixa (queixo no peito)' : Math.abs(rollCab) > 20 ? 'inclinada para o lado' : 'erguida', visCab);

  // ---------- braços e mãos ----------
  const orD = p(P.orelhaD), orE = p(P.orelhaE), bM = mid(p(P.bocaD), p(P.bocaE));
  const jD = p(P.joelhoD), jE = p(P.joelhoE);
  const maos = {};
  for (const lado of ['dir', 'esq']) {
    const D = lado === 'dir';
    const om = D ? oD : oE, co = p(D ? P.cotoveloD : P.cotoveloE), pu = p(D ? P.pulsoD : P.pulsoE), ind = p(D ? P.indicadorD : P.indicadorE);
    const qd = D ? qD : qE;
    const vB = vis(D ? P.ombroD : P.ombroE, D ? P.cotoveloD : P.cotoveloE);
    const vA = Math.min(vB, vis(D ? P.pulsoD : P.pulsoE));
    const mao = mid(pu, ind);
    maos[lado] = { mao, v: vA };

    // braço (ombro→cotovelo) em relação ao tronco
    const aBraco = ang(sub(co, om), sub(qd, om));
    num[`corpo.braco_${lado}.abertura_graus`] = r1(aBraco);
    out[`corpo.braco_${lado}.posicao`] = L(aBraco < 30 ? 'junto ao corpo' : aBraco < 70 ? 'afastado do corpo' : aBraco < 115 ? 'na horizontal' : 'levantado', vB);

    // antebraço: ângulo do cotovelo e direção
    const aCot = ang(sub(om, co), sub(pu, co));
    num[`corpo.antebraco_${lado}.cotovelo_graus`] = r1(aCot);
    const dirAnte = pu[1] < co[1] - 0.25 * s ? 'para cima' : pu[1] > co[1] + 0.25 * s ? 'para baixo' : 'na horizontal';
    out[`corpo.antebraco_${lado}.posicao`] = L(`${aCot > 150 ? 'estendido' : aCot > 70 ? 'dobrado' : 'muito dobrado'}, ${dirAnte}`, vA);

    // mão: onde está
    const dOrelha = Math.min(dist(mao, D ? orD : orE), dist(mao, D ? orE : orD));
    let pos, pcm = vA;
    if (dist(mao, bM) < 0.28 * s) pos = 'na boca';
    else if (dOrelha < 0.3 * s) pos = 'na orelha';
    else if (dist(mao, nz) < 0.45 * s) pos = 'no rosto';
    else if (mao[1] < Math.min(olD[1], olE[1]) && dist(mao, nz) < 0.9 * s) pos = 'na cabeça';
    else if (mao[1] < om[1] - 0.35 * s) pos = 'levantada acima do ombro';
    else if (dist(mao, om) > 1.25 * s && aBraco > 60) pos = 'estendida, longe do corpo';
    else if (Math.min(distSeg(mao, qD, jD), distSeg(mao, qE, jE)) < 0.3 * s && c.v > 0.4) pos = 'sobre a perna';
    else if (dist(mao, qM) < 0.45 * s) pos = 'no colo / barriga';
    else if (dist(mao, oM) < 0.5 * s) pos = 'no peito';
    else pos = 'ao lado do corpo / livre';
    // segurando objeto?
    const mn = [mao[0] / W, mao[1] / H];
    const seg = objetos.find(o => !['pessoa', 'cadeira', 'sofá', 'cama', 'mesa', 'banco', 'tv'].includes(o.rotulo) && mn[0] >= o.caixa[0] - 0.02 && mn[0] <= o.caixa[2] + 0.02 && mn[1] >= o.caixa[1] - 0.02 && mn[1] <= o.caixa[3] + 0.02);
    if (seg) out[`corpo.mao_${lado}.objeto`] = L(seg.rotulo, Math.min(seg.score, vA) * 0.8);
    out[`corpo.mao_${lado}.posicao`] = L(pos, pcm);

    // movimentos
    est[`mao_${lado}`].add(t, norm(sub(mao, oM)));
    est[`antebraco_${lado}`].add(t, norm(sub(pu, om)));
    est[`braco_${lado}`].add(t, norm(sub(co, oM)));
    for (const [parte, conf] of [[`mao_${lado}`, vA], [`antebraco_${lado}`, vA], [`braco_${lado}`, vB]]) {
      const m = analisarMovimento(est[parte]);
      out[`corpo.${parte}.movimento`] = classificarMov(m, parte, conf);
      if (m) { num[`corpo.${parte}.velocidade`] = r2(m.vel); num[`corpo.${parte}.freq_hz`] = r2(m.freq); }
    }

    // pernas e pés
    const qq = D ? qD : qE, jj = D ? jD : jE, tz = p(D ? P.tornozeloD : P.tornozeloE), pe = p(D ? P.peD : P.peE);
    const vP = vis(D ? P.quadrilD : P.quadrilE, D ? P.joelhoD : P.joelhoE);
    const vPe = Math.min(vP, vis(D ? P.tornozeloD : P.tornozeloE));
    if (vP > 0.2) {
      const aJ = ang(sub(qq, jj), sub(tz, jj));
      num[`corpo.perna_${lado}.joelho_graus`] = r1(aJ);
      out[`corpo.perna_${lado}.posicao`] = L(aJ > 155 ? 'estendida' : aJ > 80 ? 'dobrada' : 'muito dobrada', Math.min(vP, vPe + 0.2));
      est[`perna_${lado}`].add(t, norm(sub(jj, qM)));
      const m = analisarMovimento(est[`perna_${lado}`]);
      out[`corpo.perna_${lado}.movimento`] = classificarMov(m, `perna_${lado}`, vP);
      if (vPe > 0.3) {
        est[`pe_${lado}`].add(t, norm(sub(pe, qM)));
        const mp = analisarMovimento(est[`pe_${lado}`]);
        out[`corpo.pe_${lado}.movimento`] = classificarMov(mp, `pe_${lado}`, vPe);
        if (mp) num[`corpo.pe_${lado}.freq_hz`] = r2(mp.freq);
      }
    }
  }

  // ---------- combinações relevantes ----------
  const pd = out['corpo.mao_dir.posicao'], pe2 = out['corpo.mao_esq.posicao'];
  if (pd.v === 'na orelha' && pe2.v === 'na orelha') out['corpo.gesto'] = L('tapando os ouvidos', Math.min(pd.c, pe2.c));
  else if (pd.v === 'no rosto' && pe2.v === 'no rosto') out['corpo.gesto'] = L('cobrindo o rosto', Math.min(pd.c, pe2.c));
  else if (maos.dir.v > 0.5 && maos.esq.v > 0.5 && dist(maos.dir.mao, maos.esq.mao) < 0.3 * s) out['corpo.gesto'] = L('mãos juntas', Math.min(maos.dir.v, maos.esq.v));
  else if (/agitando/.test(out['corpo.mao_dir.movimento'].v + out['corpo.mao_esq.movimento'].v)) out['corpo.gesto'] = L('mãos agitando (padrão repetitivo)', Math.max(out['corpo.mao_dir.movimento'].c, out['corpo.mao_esq.movimento'].c));
  else out['corpo.gesto'] = L('nenhum gesto destacado', 0.6 * visTronco);

  // ---------- índice de agitação (0-1) ----------
  const vels = ['mao_dir', 'mao_esq', 'perna_dir', 'perna_esq', 'cabeca', 'tronco'].map(k => analisarMovimento(est[k])?.vel ?? 0);
  const bruto = (vels[0] + vels[1]) * 0.25 + (vels[2] + vels[3]) * 0.2 + vels[4] * 0.8 + vels[5] * 1.2;
  const inst = 1 - Math.exp(-bruto / 2.5);
  est.agit = est.agit ? est.agit * 0.85 + inst * 0.15 : inst;
  num['corpo.agitacao_indice'] = r2(est.agit);
  out['corpo.agitacao'] = L(est.agit < 0.2 ? 'calmo' : est.agit < 0.45 ? 'moderado' : est.agit < 0.7 ? 'agitado' : 'muito agitado', visTronco * 0.85);

  return { leituras: out, numeros: num, escala: s, centro: [qM[0] / W, oM[1] / H], nariz: [lm[0].x, lm[0].y], vis: visTronco };
}
