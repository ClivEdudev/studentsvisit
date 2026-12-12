// Encrypted key-value storage. On Cloudflare it is a D1 (SQLite) database bound as DB;
// the local test server plugs in a file-based store instead. Values are always encrypted
// before they leave the function, and every record carries a version number so two
// simultaneous changes can't overwrite each other.
import { encrypt, decrypt } from "./secure.mjs";

let backend = null;

// ---------------------------------------------------------------- Cloudflare D1
export function useD1(d1) {
  if (backend && backend.d1 === d1) return;
  let ready = null;
  const init = () => (ready ||= d1.prepare("CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL, ver INTEGER NOT NULL DEFAULT 1)").run());
  backend = {
    d1,
    async get(k) {
      await init();
      const r = await d1.prepare("SELECT v, ver FROM kv WHERE k = ?").bind(k).first();
      return r ? { data: r.v, ver: r.ver } : { data: null, ver: null };
    },
    async put(k, v, ver) {           // ver: undefined = always, null = only if new, number = only if unchanged
      await init();
      let r;
      if (ver === undefined) r = await d1.prepare("INSERT INTO kv (k, v, ver) VALUES (?, ?, 1) ON CONFLICT(k) DO UPDATE SET v = excluded.v, ver = kv.ver + 1").bind(k, v).run();
      else if (ver === null) r = await d1.prepare("INSERT INTO kv (k, v, ver) VALUES (?, ?, 1) ON CONFLICT(k) DO NOTHING").bind(k, v).run();
      else r = await d1.prepare("UPDATE kv SET v = ?, ver = ver + 1 WHERE k = ? AND ver = ?").bind(v, k, ver).run();
      return ver === undefined || (r.meta && r.meta.changes > 0);
    },
    async del(k) { await init(); await d1.prepare("DELETE FROM kv WHERE k = ?").bind(k).run(); },
    async list(prefix) {
      await init();
      const { results } = await d1.prepare("SELECT k FROM kv WHERE k >= ? AND k < ? ORDER BY k").bind(prefix, prefix + "￿").all();
      return results.map((r) => r.k);
    },
  };
}

// ---------------------------------------------------------------- local testing
export function useLocal(impl) { backend = impl; }

function b() {
  if (!backend) throw new Error("Storage is not configured (bind a D1 database as DB)");
  return backend;
}

// ---------------------------------------------------------------- the API used by the app
export async function get(k, fallback = null) {
  const { data } = await b().get(k);
  return data === null ? fallback : decrypt(data, k);
}
export async function set(k, value) { await b().put(k, await encrypt(value, k)); }
export async function del(k) { await b().del(k); }
export async function list(prefix) { return b().list(prefix); }

// Read-change-write that retries if somebody else changed the record in between.
export async function update(k, fallback, change) {
  for (let i = 0; i < 6; i++) {
    const { data, ver } = await b().get(k);
    const value = data === null ? structuredClone(fallback) : await decrypt(data, k);
    const result = await change(value);
    if (await b().put(k, await encrypt(value, k), data === null ? null : ver)) return result;
    await new Promise((r) => setTimeout(r, 40 * (i + 1) + Math.random() * 60));
  }
  throw new Error("The server is busy. Try again.");
}
