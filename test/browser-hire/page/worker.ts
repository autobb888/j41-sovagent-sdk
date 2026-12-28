/** What a page's worker does with src/browser-hire, for chromium.test.ts: storage is IndexedDB, one tab at a time sends, and no key leaves it. */
import {
  askForKey, checkKeyRequest, deriveWith, openBuyerHire, openKeyAnswer, makeOrder, readSeller, useVerusLib, wrapRawLib, type BuyerHire, type FrameStore, type HireMessage, type Lock,
} from '../../../src/browser-hire/index';

declare const self: any;
const ask = async (path: string, body?: unknown): Promise<any> => {
  const res = await fetch(path, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) });
  const said = await res.json();
  if (!res.ok) throw Object.assign(new Error(said.code), { code: said.code });
  return said;
};

const done = <T>(r: IDBRequest<T>): Promise<T> => new Promise((yes, no) => { r.onsuccess = () => yes(r.result); r.onerror = () => no(r.error); });
const database: Promise<IDBDatabase> = (() => {
  const r = indexedDB.open('hires', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('keys'); r.result.createObjectStore('notes'); };
  return done(r);
})();
const get = async (table: string, name: string) => done((await database).transaction(table).objectStore(table).get(name));
const put = async (table: string, name: string, value: unknown) => done((await database).transaction(table, 'readwrite').objectStore(table).put(value, name));

/** Reading, changing and saving are one transaction, so no other tab comes between. */
const storeOf = (ref: string): FrameStore => ({
  update: (change) => database.then((db) => new Promise((yes, no) => {
    const tx = db.transaction('notes', 'readwrite');
    const table = tx.objectStore('notes');
    let result: any;
    let error: unknown = null;
    table.get(ref).onsuccess = (e) => {
      try {
        const is = change((e.target as IDBRequest).result);
        result = is.result;
        table.put(is.state, ref);
      } catch (why) { error = why; tx.abort(); }
    };
    tx.oncomplete = () => yes(result);
    tx.onabort = () => no(error ?? tx.error);
  })),
});
const lock: Lock = (name, work) => (navigator.locks as any).request(name, work);
const now = () => self.now as number;

const ready = (async () => {
  const [glue, wasm, start] = await Promise.all([fetch('/glue.js').then((r) => r.text()), fetch('/lib.wasm').then((r) => r.arrayBuffer()), ask('/start')]);
  self.now = start.now;
  useVerusLib(wrapRawLib(() => {
    const module = { exports: {} as any };
    new Function('exports', 'require', 'module', '__dirname', glue)(module.exports, () => ({ readFileSync: () => new Uint8Array(wasm) }), module, '');
    return module.exports;
  }));
  return start;
})();

const root = async (): Promise<CryptoKey> => (await get('keys', 'root')) as CryptoKey;
let hire: BuyerHire;
async function all(): Promise<HireMessage[]> {
  const { keys } = await ready;
  const items = [];
  for (let at = 0; ;) {
    const page = await ask(`/frames?after=${at}`);
    if (!page.length) return items as HireMessage[];
    items.push(...await hire.take(page, keys));
    at = page.at(-1).no;
  }
}

const DO: Record<string, (p: any) => Promise<unknown>> = {
  hasKey: async () => (await root()) !== undefined,
  async key() {
    const { person } = await ready;
    const { body, keep } = await askForKey({ network: 'verustest', person, number: 11 });
    const { deeplink, sealed } = await ask('/wallet', body);
    const { requestId } = checkKeyRequest(deeplink, keep);
    const { root: key, mark } = await openKeyAnswer({ keep, requestId, sealed, subtle: crypto.subtle });
    await put('keys', 'root', key);
    return { mark, isExtractable: key.extractable, exported: await crypto.subtle.exportKey('raw', key).then(() => 'yes', (e) => e.name) };
  },
  async order({ text }) {
    const { person, seller } = await ready;
    const from = readSeller({ ...seller, now: now() });
    const { body, ref } = await makeOrder({ derive: deriveWith(crypto.subtle, await root()), keyNumber: 11, buyer: person, from, text, sovguardToBuyer: null, sovguardToSeller: null, now: now() });
    await ask('/order', body);
    return ref;
  },
  async open() {
    const { keys } = await ready;
    const job = await ask('/job');
    hire = await openBuyerHire({ network: 'verustest', derive: deriveWith(crypto.subtle, await root()), job, store: storeOf(job.jobHash), lock, now });
    return { order: hire.order, look: await hire.look(job, keys) };
  },
  toPay: async () => hire.toPay(await ask('/job'), (await ready).keys),
  async say({ texts }) {
    for (const text of texts) {
      await hire.say({ kind: 'chat', text });
      const { code } = await hire.flush((frame) => ask('/frames', { frame }));
      if (code) throw new Error(code);
    }
    return (await hire.waiting()).length;
  },
  read: async () => (await all()).map((m) => `${m.by}: ${m.text}${m.code ? ` (${m.code})` : ''}`),
  async files() {
    await all();
    const { files } = hire.delivery(await ask('/job'), (await ready).keys);
    const parts: Uint8Array[] = [];
    const [file] = files;
    const source = (await fetch(`/file?name=${file.stored}`)).body as any;
    return hire.openFile(file, source, { write: (p) => { parts.push(p.slice()); }, finish: () => new Blob(parts as any).text(), discard: () => undefined });
  },
  complete: async () => hire.complete(await ask('/job'), (await ready).keys),
  /** Everything that this browser keeps, as text. */
  async kept() {
    const db = await database;
    const tables = await Promise.all(['keys', 'notes'].map((t) => done(db.transaction(t).objectStore(t).getAll())));
    return JSON.stringify(tables.map((rows) => rows.map((r) => (r instanceof CryptoKey ? `a key, ${r.extractable}` : r))));
  },
  vectors: async ({ examples }) => {
    const { deriveFromIvk } = await import('../../../src/browser-hire/index');
    const { hireSecrets, rootKey } = await import('../../../src/sealed-hire/person-key');
    const bytes = (hex: string) => Uint8Array.from(hex.match(/../g)!, (h) => parseInt(h, 16));
    const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
    return Promise.all(examples.map(async ({ ivk, facts }: any) => {
      const key = await crypto.subtle.importKey('raw', rootKey(bytes(ivk)) as any, 'HKDF', false, ['deriveBits']);
      const both = await Promise.all([deriveWith(crypto.subtle, key), deriveFromIvk(bytes(ivk))].map((d) => hireSecrets(d, facts)));
      return both.map((s) => [s.kHire, s.jobSecret, s.signSecret].map(hex));
    }));
  },
};

self.onmessage = async ({ data: { id, what, ...p } }: MessageEvent) => {
  try {
    await ready;
    self.postMessage({ id, result: await DO[what](p) });
  } catch (e: any) { self.postMessage({ id, error: `${e?.code ?? ''} ${e?.stack ?? e}` }); }
};
