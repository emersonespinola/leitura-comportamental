// Armazenamento local (IndexedDB). Nada sai do aparelho.
const NOME = 'comportamento', VERSAO = 1;
export const STORES = ['sessoes', 'leituras', 'eventos', 'ambiente', 'rotulos', 'participantes', 'config'];
let dbp;

function abrir() {
  return dbp ??= new Promise((ok, erro) => {
    const r = indexedDB.open(NOME, VERSAO);
    r.onupgradeneeded = () => {
      const db = r.result;
      for (const s of ['leituras', 'eventos', 'ambiente', 'rotulos']) {
        const os = db.createObjectStore(s, { keyPath: 'id', autoIncrement: true });
        os.createIndex('sessao', 'sessao');
        os.createIndex('t', 't');
      }
      db.createObjectStore('sessoes', { keyPath: 'id' }).createIndex('inicio', 't_inicio');
      db.createObjectStore('participantes', { keyPath: 'codigo' });
      db.createObjectStore('config', { keyPath: 'k' });
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => erro(r.error);
  });
}

const prom = r => new Promise((ok, erro) => { r.onsuccess = () => ok(r.result); r.onerror = () => erro(r.error); });

async function tx(store, modo = 'readonly') {
  return (await abrir()).transaction(store, modo).objectStore(store);
}

export async function put(store, obj) { return prom((await tx(store, 'readwrite')).put(obj)); }
export async function get(store, k) { return prom((await tx(store)).get(k)); }
export async function del(store, k) { return prom((await tx(store, 'readwrite')).delete(k)); }
export async function todos(store) { return prom((await tx(store)).getAll()); }

// Grava vários registros numa transação só
export async function putMuitos(store, lista) {
  if (!lista.length) return;
  const db = await abrir();
  return new Promise((ok, erro) => {
    const t = db.transaction(store, 'readwrite'), os = t.objectStore(store);
    for (const o of lista) os.put(o);
    t.oncomplete = ok; t.onerror = () => erro(t.error);
  });
}

export async function daSessao(store, sessao) {
  return prom((await tx(store)).index('sessao').getAll(sessao));
}

export async function contarDaSessao(store, sessao) {
  return prom((await tx(store)).index('sessao').count(sessao));
}

export async function apagarSessao(sessao) {
  const db = await abrir();
  for (const s of ['leituras', 'eventos', 'ambiente', 'rotulos']) {
    await new Promise((ok, erro) => {
      const t = db.transaction(s, 'readwrite');
      const r = t.objectStore(s).index('sessao').openKeyCursor(IDBKeyRange.only(sessao));
      r.onsuccess = () => { const c = r.result; if (c) { t.objectStore(s).delete(c.primaryKey); c.continue(); } };
      t.oncomplete = ok; t.onerror = () => erro(t.error);
    });
  }
  await del('sessoes', sessao);
}

export async function apagarTudo() {
  const db = await abrir();
  db.close(); dbp = null;
  await prom(indexedDB.deleteDatabase(NOME));
}

export async function cfg(k, padrao) { return (await get('config', k))?.v ?? padrao; }
export async function setCfg(k, v) { return put('config', { k, v }); }
