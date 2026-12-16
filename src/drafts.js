// Post drafts, kept in this browser's IndexedDB with their files. Each draft has an owner
// (the signed-in user's id or handle), so another account on the same browser doesn't see it.
const DB = "strayblog";
const STORE = "drafts";

let dbp = null;
function open() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "id" });
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => { dbp = null; reject(r.error); };
    });
  }
  return dbp;
}

async function run(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const newDraftId = () => `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// A draft: { id, owner, format, title, body, caption, files: [{ type, name, file, mute, trim }], updatedAt }
export async function listDrafts(owner) {
  if (!owner || typeof indexedDB === "undefined") return [];
  const all = await run("readonly", (s) => s.getAll());
  return all.filter((d) => d.owner === owner).sort((a, b) => b.updatedAt - a.updatedAt);
}

export const putDraft = (draft) => run("readwrite", (s) => s.put(draft));
export const deleteDraft = (id) => run("readwrite", (s) => s.delete(id));
