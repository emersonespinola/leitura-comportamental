// Interface do app
import * as db from './store.js';
import { Motor } from './motor.js';
import { tsLocal, horaCurta, idCurto, esc } from './util.js';

const $ = id => document.getElementById(id);
const LOCAIS = ['casa – sala', 'casa – quarto', 'casa – cozinha', 'casa – banheiro', 'escola', 'clínica / terapia', 'carro', 'rua / passeio', 'outro'];
const ATIVIDADES = ['brincadeira livre', 'tela (TV, celular, tablet)', 'refeição', 'tarefa / estudo', 'terapia', 'transição entre atividades', 'higiene / banho', 'hora de dormir', 'chegada de visita', 'saída de casa', 'descanso', 'outra'];
const INTERV = ['acolhimento / conversa calma', 'redução de estímulos (som, luz)', 'pausa sensorial', 'objeto de conforto', 'mudança de atividade', 'antecipação / aviso', 'pressão profunda / abraço', 'afastar de risco', 'medicação', 'outra'];
const SINAIS = ['choro', 'grito', 'balanço do corpo', 'mãos agitando', 'tapar ouvidos', 'fuga / correr', 'morder / bater em si', 'bater em outros / objetos', 'jogar objetos', 'recusa', 'isolamento', 'outro'];

let motor, sessao = null, t0 = 0, relogioT, criseAberta = null, pessoas = [];

// ---------- navegação ----------
document.querySelectorAll('nav button').forEach(b => b.onclick = () => {
  document.querySelectorAll('nav button').forEach(x => x.classList.toggle('ativa', x === b));
  document.querySelectorAll('.aba').forEach(a => a.classList.toggle('ativa', a.id === 'aba-' + b.dataset.aba));
  if (b.dataset.aba === 'dados') listarSessoes();
  if (b.dataset.aba === 'pessoas') listarPessoas();
});

// ---------- consentimento ----------
async function consentimento() {
  const c = await db.cfg('consentimento');
  if (c) return mostrarCons(c);
  $('cons').classList.add('aberta');
  const atual = () => $('cOk').disabled = !($('c1').checked && $('c2').checked && $('c3').checked);
  ['c1', 'c2', 'c3'].forEach(i => $(i).onchange = atual);
  $('cOk').onclick = async () => {
    const reg = { t: Date.now(), ts: tsLocal(), responsavel: $('cResp').value.trim() || null, texto_versao: 1 };
    await db.setCfg('consentimento', reg);
    $('cons').classList.remove('aberta');
    mostrarCons(reg);
  };
}
function mostrarCons(c) {
  $('consInfo').innerHTML = `<p>Consentimento registrado em ${esc(new Date(c.t).toLocaleString('pt-BR'))}${c.responsavel ? ' pelo responsável ' + esc(c.responsavel) : ''}.</p><p class="mut">Para revogar, use “Apagar todos os dados” na aba Dados. O app volta a pedir consentimento.</p>`;
}

// ---------- ajustes ----------
async function carregarAjustes() {
  $('aCam').value = await db.cfg('camera', 'environment');
  $('aCal').value = await db.cfg('calibracao', 90);
  $('aEsq').checked = await db.cfg('esqueleto', true);
  $('aRet').value = String(await db.cfg('retencao', 0));
  $('aCam').onchange = () => db.setCfg('camera', $('aCam').value);
  $('aCal').onchange = () => { db.setCfg('calibracao', +$('aCal').value); if (motor?.audio) motor.audio.cal = +$('aCal').value; };
  $('aEsq').onchange = () => { db.setCfg('esqueleto', $('aEsq').checked); if (motor) motor.mostrarEsqueleto = $('aEsq').checked; };
  $('aRet').onchange = () => db.setCfg('retencao', +$('aRet').value);
  $('local').innerHTML = LOCAIS.map(x => `<option>${esc(x)}</option>`).join('');
  $('atividade').innerHTML = ATIVIDADES.map(x => `<option>${esc(x)}</option>`).join('');
  $('local').value = await db.cfg('ultimoLocal', LOCAIS[0]);
  $('local').onchange = () => { db.setCfg('ultimoLocal', $('local').value); mudouContexto('local', $('local').value); };
  $('atividade').onchange = () => mudouContexto('atividade', $('atividade').value);
}

async function retencao() {
  const dias = await db.cfg('retencao', 0);
  if (!dias) return;
  const lim = Date.now() - dias * 864e5;
  for (const s of await db.todos('sessoes')) if (s.t_inicio < lim) await db.apagarSessao(s.id);
}

function mudouContexto(campo, valor) {
  if (!sessao) return;
  motor.contexto[campo] = valor;
  const t = Date.now();
  db.put('eventos', { sessao: sessao.id, t, ts: tsLocal(t), pessoa: null, tipo: 'mudança de contexto', campo, para: valor });
}

// ---------- pessoas ----------
async function listarPessoas() {
  pessoas = (await db.todos('participantes')).filter(p => !p.removido);
  $('pLista').innerHTML = pessoas.length ? '<tr><th>Código</th><th>Tipo</th><th>Observação</th><th></th></tr>' + pessoas.map(p =>
    `<tr><td><b>${esc(p.codigo)}</b></td><td>${esc(p.tipo)}</td><td>${esc(p.obs || '')}</td><td><button data-rm="${esc(p.codigo)}">Remover</button></td></tr>`).join('') : '<tr><td class="mut">Nenhuma pessoa cadastrada.</td></tr>';
  $('pLista').querySelectorAll('[data-rm]').forEach(b => b.onclick = async () => {
    const p = await db.get('participantes', b.dataset.rm);
    p.removido = Date.now(); await db.put('participantes', p); listarPessoas();
  });
  preencherQuem();
}
$('pAdd').onclick = async () => {
  const codigo = idCurto('P-');
  await db.put('participantes', { codigo, tipo: $('pTipo').value, obs: $('pObs').value.trim(), criado: tsLocal() });
  $('pObs').value = '';
  listarPessoas();
};

function preencherQuem() {
  const atual = $('quem').value;
  $('quem').innerHTML = '<option value="">Cena toda / não sei</option>' + pessoas.map(p => `<option value="${esc(p.codigo)}">${esc(p.codigo)} · ${esc(p.tipo)}</option>`).join('');
  if ([...$('quem').options].some(o => o.value === atual)) $('quem').value = atual;
  else if (pessoas.filter(p => p.tipo === 'criança').length === 1) $('quem').value = pessoas.find(p => p.tipo === 'criança').codigo;
}

// ---------- sessão ----------
$('btIniciar').onclick = async () => {
  if (sessao) return pararSessao();
  $('btIniciar').disabled = true;
  try {
    if (!motor) {
      motor = new Motor({
        video: $('video'), canvas: $('cv'), aoAtualizar: atualizarVivo, aoFaixas: desenharFaixas,
        aoErro: m => { $('carregando').textContent = m; },
      });
      await motor.carregar(m => $('carregando').textContent = m);
    }
    motor.mostrarEsqueleto = $('aEsq').checked;
    const id = 'S-' + new Date().toISOString().slice(0, 10) + '-' + idCurto();
    sessao = { id, t_inicio: Date.now(), inicio: tsLocal(), fim: null, app_versao: '0.1', esquema: 1, camera: $('aCam').value, calibracao_db: +$('aCal').value, participantes: pessoas.map(p => p.codigo), contexto_inicial: { local: $('local').value, atividade: $('atividade').value }, aparelho: navigator.userAgent };
    await db.put('sessoes', sessao);
    await motor.iniciar({ sessao: id, camera: $('aCam').value, calibracao: +$('aCal').value, participantes: pessoas.map(p => p.codigo), contexto: { local: $('local').value, atividade: $('atividade').value } });
    $('vazio').style.display = 'none';
    $('btIniciar').textContent = 'Encerrar sessão'; $('btIniciar').classList.add('parar');
    $('dot').classList.add('on');
    $('carregando').textContent = '';
    $('feed').textContent = '';
    t0 = Date.now();
    relogioT = setInterval(() => { const s = (Date.now() - t0) / 1000 | 0; $('relogio').textContent = `${String(s / 60 | 0).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; }, 500);
  } catch (e) {
    console.error(e);
    $('carregando').textContent = 'Não foi possível iniciar: ' + (e.name === 'NotAllowedError' ? 'permita o acesso à câmera e ao microfone.' : e.message);
    if (sessao) { await db.del('sessoes', sessao.id); sessao = null; }
  }
  $('btIniciar').disabled = false;
};

async function pararSessao() {
  $('btIniciar').disabled = true;
  if (criseAberta) await fimCrise();
  await motor.parar();
  sessao.fim = tsLocal(); sessao.t_fim = Date.now();
  sessao.contagem = motor.contagem;
  await db.put('sessoes', sessao);
  sessao = null;
  clearInterval(relogioT); $('relogio').textContent = 'parado';
  $('dot').classList.remove('on');
  $('btIniciar').textContent = 'Iniciar sessão'; $('btIniciar').classList.remove('parar');
  $('btIniciar').disabled = false;
  $('vazio').style.display = ''; $('faixas').innerHTML = '';
  $('cv').getContext('2d').clearRect(0, 0, 9999, 9999);
}

// ---------- faixas (pessoas rastreadas) ----------
function desenharFaixas() {
  if (!motor) return;
  const ops = c => '<option value="">sem código</option>' + pessoas.map(p => `<option value="${esc(p.codigo)}" ${p.codigo === c ? 'selected' : ''}>${esc(p.codigo)} · ${esc(p.tipo)}</option>`).join('');
  $('faixas').innerHTML = [...motor.faixas.values()].map(f => `<div class="faixa"><b>${esc(f.faixa)}</b><select data-f="${f.id}" aria-label="Quem é ${esc(f.faixa)}">${ops(f.participante)}</select></div>`).join('');
  $('faixas').querySelectorAll('select').forEach(s => s.onchange = () => motor.atribuir(+s.dataset.f, s.value));
}

// ---------- leitura ao vivo ----------
const V = l => l ? (l.v === 'incerto' ? `<span class="inc">incerto (${esc(l.e)})</span>` : esc(l.v)) : '<span class="inc">–</span>';
function atualizarVivo({ leituras, amb, eventos }) {
  const q = amb.qualidade_cena;
  const melhor = leituras.map(l => l.qualidade).sort((a, b) => b.c - a.c)[0] ?? q;
  $('qual').innerHTML = `Qualidade: <span class="q-${melhor.v}">${melhor.v}</span>${melhor.motivos?.length ? ' · ' + esc(melhor.motivos[0]) : ''}`;
  $('npes').textContent = `${amb.pessoas_na_cena} ${amb.pessoas_na_cena === 1 ? 'pessoa' : 'pessoas'}`;
  $('vdb').textContent = amb.som ? `${Math.round(amb.som.db_max)} dB` : 'sem microfone';
  $('pessoasVivo').innerHTML = leituras.map(l => {
    const c = l.corpo ?? {}, r = l.rosto ?? {}, v = l.voz ?? {};
    const ag = l.medidas?.corpo?.agitacao_indice ?? 0;
    return `<div class="cartao pessoa"><h3><span class="tag">${esc(l.pessoa ?? l.faixa)}</span> <small>${esc(l.faixa)} · qualidade ${esc(l.qualidade.v)}</small></h3>
    <dl class="kv">
      <dt>Postura</dt><dd>${V(c.postura)}${c.apoio ? ' · ' + V(c.apoio) : ''}</dd>
      <dt>Gesto</dt><dd>${V(c.gesto)}</dd>
      <dt>Mão direita</dt><dd>${V(c.mao_dir?.posicao)} · ${V(c.mao_dir?.movimento)}</dd>
      <dt>Mão esquerda</dt><dd>${V(c.mao_esq?.posicao)} · ${V(c.mao_esq?.movimento)}</dd>
      <dt>Tronco</dt><dd>${V(c.tronco?.inclinacao)} · ${V(c.tronco?.movimento)}</dd>
      <dt>Expressão</dt><dd>${V(r.expressao)}</dd>
      <dt>Olhos</dt><dd>${V(r.olhos?.abertura)} · ${V(r.olhos?.olhar)}</dd>
      <dt>Sobrancelhas</dt><dd>${V(r.sobrancelhas)}</dd>
      <dt>Boca</dt><dd>${V(r.boca)} · ${V(r.labios)}</dd>
      <dt>Voz</dt><dd>${v.falando?.v === 'sim' ? `${V(v.tipo)} · ${esc(v.db)} dB · ${V(v.intensidade)}` : V(v.falando)}</dd>
      <dt>Agitação</dt><dd>${V(c.agitacao)}<div class="barra"><i style="width:${Math.round(ag * 100)}%"></i></div></dd>
    </dl></div>`;
  }).join('') || '<div class="cartao mut">Ninguém na cena.</div>';
  // feed compacto, como o exemplo do pedido
  const linhas = leituras.map(l => `{${l.pessoa ?? l.faixa}, ${l.ts.slice(0, 23).replace('T', ' ')}, ${l.corpo?.postura?.v}, mão dir ${l.corpo?.mao_dir?.posicao?.v}/${l.corpo?.mao_dir?.movimento?.v}, ${l.rosto?.expressao?.v ?? 'rosto não visto'}, voz ${l.voz?.falando?.v === 'sim' ? l.voz.db + ' dB' : l.voz?.falando?.v}}`);
  for (const e of eventos.filter(e => e.tipo !== 'mudança de estado').slice(0, 3)) linhas.push(`  · ${e.tipo} ${e.pessoa ?? e.faixa}: ${e.regiao ?? ''} ${e.blendshape ?? ''} ${e.duracao_ms ?? ''}ms`);
  const f = $('feed');
  f.textContent = (linhas.join('\n') + '\n' + f.textContent).slice(0, 6000);
  if (leituras[0]) $('exemplo').textContent = JSON.stringify(leituras[0], null, 2);
}

// ---------- rótulos do cuidador ----------
function folha(html) { $('folhaC').innerHTML = html; $('folha').classList.add('aberta'); }
function fecharFolha() { $('folha').classList.remove('aberta'); }
$('folha').onclick = e => { if (e.target === $('folha')) fecharFolha(); };

async function rotular(tipo, extra = {}) {
  if (!sessao) { $('carregando').textContent = 'Inicie uma sessão para marcar eventos.'; return; }
  const t = Date.now();
  const reg = { sessao: sessao.id, t, ts: tsLocal(t), pessoa: $('quem').value || null, tipo, ...extra };
  await db.put('rotulos', reg);
  $('feed').textContent = `>> RÓTULO ${tipo}${extra.detalhe ? ' – ' + extra.detalhe : ''} (${reg.pessoa ?? 'cena'}) ${horaCurta(t)}\n` + $('feed').textContent;
  return reg;
}

function escolha(titulo, lista, multipla, aoConfirmar, comIntensidade) {
  const sel = new Set(); let intens = null;
  folha(`<h2 style="margin-top:0">${esc(titulo)}</h2>
    ${comIntensidade ? `<label>Intensidade</label><div class="opcoes" id="fInt" style="grid-template-columns:repeat(5,minmax(0,1fr))">${[1, 2, 3, 4, 5].map(i => `<button data-i="${i}">${i}</button>`).join('')}</div>` : ''}
    <label>${multipla ? 'Marque o que observou (opcional)' : 'Escolha uma'}</label>
    <div class="opcoes" id="fOps">${lista.map((x, i) => `<button data-k="${i}">${esc(x)}</button>`).join('')}</div>
    <label for="fNota">Nota (opcional)</label><input type="text" id="fNota">
    <div class="duas" style="margin-top:12px"><button id="fCanc">Cancelar</button><button id="fOk" style="background:var(--ac);color:#111">Salvar</button></div>`);
  $('fOps').querySelectorAll('button').forEach(b => b.onclick = () => {
    const k = lista[+b.dataset.k];
    if (!multipla) { sel.clear(); $('fOps').querySelectorAll('button').forEach(x => x.classList.remove('sel')); }
    sel.has(k) ? sel.delete(k) : sel.add(k); b.classList.toggle('sel', sel.has(k));
  });
  $('fInt')?.querySelectorAll('button').forEach(b => b.onclick = () => { intens = +b.dataset.i; $('fInt').querySelectorAll('button').forEach(x => x.classList.toggle('sel', x === b)); });
  $('fCanc').onclick = fecharFolha;
  $('fOk').onclick = async () => { fecharFolha(); await aoConfirmar({ detalhe: [...sel].join('; ') || null, nota: $('fNota').value.trim() || null, intensidade: intens }); };
}

$('rCrise').onclick = () => {
  if (criseAberta) return fimCrise();
  escolha('Início de crise', SINAIS, true, async x => {
    criseAberta = await rotular('início de crise', x);
    $('rCrise').textContent = 'Encerrar crise'; $('rCrise').classList.add('ativo');
  }, true);
};
async function fimCrise() {
  const ini = criseAberta; criseAberta = null;
  await rotular('fim de crise', { pessoa: ini.pessoa, duracao_s: Math.round((Date.now() - ini.t) / 1000), inicio_ts: ini.ts });
  $('rCrise').textContent = 'Crise'; $('rCrise').classList.remove('ativo');
}
$('rAgit').onclick = () => escolha('Sinais de agitação', SINAIS, true, x => rotular('sinais de agitação', x), true);
$('rCalma').onclick = () => rotular('calma');
$('rInterv').onclick = () => escolha('Intervenção feita', INTERV, false, x => rotular('intervenção', x), false);
$('rNota').onclick = () => {
  folha(`<h2 style="margin-top:0">Observação</h2><textarea id="nTxt" rows="4" placeholder="O que aconteceu? Evite nomes."></textarea>
  <div class="duas" style="margin-top:12px"><button id="fCanc">Cancelar</button><button id="fOk" style="background:var(--ac);color:#111">Salvar</button></div>`);
  $('fCanc').onclick = fecharFolha;
  $('fOk').onclick = async () => { const n = $('nTxt').value.trim(); fecharFolha(); if (n) await rotular('observação', { nota: n }); };
};

// ---------- dados: sessões, exportação, apagar ----------
async function listarSessoes() {
  const ss = (await db.todos('sessoes')).sort((a, b) => b.t_inicio - a.t_inicio);
  if (!ss.length) { $('sessoes').innerHTML = '<div class="cartao mut">Nenhuma sessão ainda.</div>'; return; }
  const linhas = [];
  for (const s of ss) {
    const [nl, nr] = await Promise.all([db.contarDaSessao('leituras', s.id), db.contarDaSessao('rotulos', s.id)]);
    const seg = s.t_fim ? Math.round((s.t_fim - s.t_inicio) / 1000) : 0;
    const dur = s.t_fim ? (seg >= 60 ? `${seg / 60 | 0} min ${seg % 60} s` : `${seg} s`) : (s.id === sessao?.id ? 'em andamento' : 'interrompida');
    linhas.push(`<div class="cartao" style="margin-bottom:10px"><b>${esc(new Date(s.t_inicio).toLocaleString('pt-BR'))}</b> · ${esc(dur)}<br><small>${esc(s.id)} · ${nl} leituras · ${nr} rótulos · ${esc(s.contexto_inicial?.local ?? '')}</small>
      <div class="linha" style="margin-top:8px"><button data-j="${esc(s.id)}">Exportar JSON</button><button data-c="${esc(s.id)}">Exportar CSV</button>${navigator.canShare ? `<button data-s="${esc(s.id)}">Compartilhar</button>` : ''}<button data-d="${esc(s.id)}">Apagar</button></div></div>`);
  }
  $('sessoes').innerHTML = linhas.join('');
  $('sessoes').querySelectorAll('[data-j]').forEach(b => b.onclick = async () => baixar(await arquivoJSON(b.dataset.j)));
  $('sessoes').querySelectorAll('[data-c]').forEach(b => b.onclick = async () => baixar(await arquivoCSV(b.dataset.c)));
  $('sessoes').querySelectorAll('[data-s]').forEach(b => b.onclick = async () => {
    const f = await arquivoJSON(b.dataset.s);
    try { await navigator.share({ files: [f], title: f.name }); } catch { }
  });
  $('sessoes').querySelectorAll('[data-d]').forEach(b => b.onclick = () => confirmar('Apagar esta sessão e todas as suas leituras?', async () => { await db.apagarSessao(b.dataset.d); listarSessoes(); }));
}

async function arquivoJSON(id) {
  const [s, leituras, eventos, ambiente, rotulos] = await Promise.all([db.get('sessoes', id), db.daSessao('leituras', id), db.daSessao('eventos', id), db.daSessao('ambiente', id), db.daSessao('rotulos', id)]);
  const parts = (await db.todos('participantes')).filter(p => s.participantes?.includes(p.codigo));
  const doc = { app: 'leitura-comportamental', esquema: 1, exportado_em: tsLocal(), sessao: s, participantes: parts, rotulos, eventos, ambiente, leituras };
  return new File([JSON.stringify(doc)], `${id}.json`, { type: 'application/json' });
}

// Achata a leitura: corpo.mao_dir.posicao -> colunas _v e _c
function achatar(o, pre = '', out = {}) {
  for (const [k, v] of Object.entries(o ?? {})) {
    const n = pre ? pre + '.' + k : k;
    if (v && typeof v === 'object' && 'v' in v && 'c' in v) { out[n] = v.v; out[n + '_c'] = v.c; if (v.e) out[n + '_estimativa'] = v.e; }
    else if (v && typeof v === 'object' && !Array.isArray(v)) achatar(v, n, out);
    else out[n] = Array.isArray(v) ? v.join('; ') : v;
  }
  return out;
}
async function arquivoCSV(id) {
  const ls = await db.daSessao('leituras', id);
  const rows = ls.map(l => achatar({ ...l, id: undefined }));
  const cols = [...new Set(rows.flatMap(r => Object.keys(r)))].filter(c => rows.some(r => r[c] !== undefined));
  const q = v => v === undefined || v === null ? '' : /[",\n;]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
  const csv = '\ufeff' + [cols.join(','), ...rows.map(r => cols.map(c => q(r[c])).join(','))].join('\n');
  return new File([csv], `${id}-leituras.csv`, { type: 'text/csv' });
}
function baixar(f) {
  const u = URL.createObjectURL(f), a = document.createElement('a');
  a.href = u; a.download = f.name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 5000);
}

function confirmar(msg, ok) {
  folha(`<p>${esc(msg)}</p><div class="duas" style="margin-top:12px"><button id="fCanc">Cancelar</button><button id="fOk" class="b-crise">Apagar</button></div>`);
  $('fCanc').onclick = fecharFolha;
  $('fOk').onclick = async () => { fecharFolha(); await ok(); };
}
$('apagarTudo').onclick = () => confirmar('Apagar TODOS os dados deste aparelho, inclusive pessoas e consentimento?', async () => {
  if (sessao) await pararSessao();
  await db.apagarTudo();
  location.reload();
});

// ---------- início ----------
(async () => {
  if (!window.isSecureContext || !navigator.mediaDevices) $('carregando').innerHTML = '<div class="aviso">Abra este app por um endereço https:// (ou localhost) para a câmera funcionar.</div>';
  await carregarAjustes();
  await listarPessoas();
  await retencao();
  await consentimento();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => { });
})();
