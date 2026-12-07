// On-device storage (IndexedDB): the library list, each notebook, and imported page images.
let dbp;
const open = () => dbp ||= new Promise((res, rej) => {
  const r = indexedDB.open('ink-latex', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
async function tx(mode, fn) {
  const db = await open();
  return new Promise((res, rej) => { const t = db.transaction('kv', mode); const q = fn(t.objectStore('kv')); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });
}
const get = k => tx('readonly', s => s.get(k));
const put = (k, v) => tx('readwrite', s => s.put(v, k));
const del = k => tx('readwrite', s => s.delete(k));

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export async function getLib() {
  let lib = await get('lib');
  if (!lib) {
    lib = [];
    const old = await get('doc'); // notebook from the previous version
    if (old && old.pages) { const id = uid(); await put('nb:' + id, old); lib.push({ id, title: old.title || 'Untitled notes', updated: Date.now(), pages: old.pages.length }); await del('doc'); }
    await put('lib', lib);
  }
  return lib;
}
export async function saveMeta(meta) {
  const lib = await getLib(); const i = lib.findIndex(m => m.id === meta.id);
  if (i >= 0) lib[i] = { ...lib[i], ...meta }; else lib.push(meta);
  await put('lib', lib); return lib;
}
export const loadNb = id => get('nb:' + id);
export const saveNb = (id, doc) => put('nb:' + id, doc);
export async function deleteNb(id) {
  const doc = await get('nb:' + id);
  if (doc) for (const p of doc.pages) if (p.bg) { const lib = await getLib(); if (!(await imageUsedElsewhere(p.bg, id, lib))) await del('img:' + p.bg); }
  await del('nb:' + id);
  const lib = (await getLib()).filter(m => m.id !== id); await put('lib', lib); return lib;
}
async function imageUsedElsewhere(img, skipId, lib) {
  for (const m of lib) { if (m.id === skipId) continue; const d = await get('nb:' + m.id); if (d && d.pages.some(p => p.bg === img)) return true; }
  return false;
}
export async function putImg(blob) { const id = uid(); await put('img:' + id, blob); return id; }
export const getImg = id => get('img:' + id);
