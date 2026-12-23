/** A SovGuard with a made-up VerusID, for the tests: the identity, two chain sources, and a server that only answers here. */
import { createHash } from 'node:crypto';
import bs58check from 'bs58check';
import { keypairFromWIF } from '../../src/identity/keypair';
import { signDatahashOffline } from '../../src/identity/witness-verify';
import { makeSealingKey, makeSigningKey, type KeptKey } from '../../src/sealed-hire/sovguard/make-keys';
import { askHash, loadSovguardKeys, openAsk, type Asked } from '../../src/sealed-hire/sovguard/server';
import { fixedRandom } from './helper';

export const NOW = 1_766_500_000;
export const DAY = 86_400;
const sha = (s: string) => createHash('sha256').update(s).digest();
const wifOf = (name: string): string => bs58check.encode(Buffer.concat([Buffer.from([0xbc]), sha(name), Buffer.from([1])]));

export const OWNER = keypairFromWIF(wifOf('the owner of a made-up SovGuard'), 'verustest');
export const STRANGER = keypairFromWIF(wifOf('somebody else'), 'verustest');
/** No such identity is on any chain. */
export const GUARD_ID: string = bs58check.encode(Buffer.concat([Buffer.from([102]), sha('a made-up SovGuard').subarray(0, 20)]));
export const OTHER_ID: string = bs58check.encode(Buffer.concat([Buffer.from([102]), sha('another identity').subarray(0, 20)]));

export const identitySigns = (text: string, wif = OWNER.wif, id = GUARD_ID): string =>
  signDatahashOffline({ wif, signerIAddress: id, datahashHex: createHash('sha256').update(text).digest('hex'), blockHeight: 1000, network: 'verustest' });

/** A signing key that the made-up identity has signed. */
export function signingKey(name: string, from: number, days?: number): KeptKey {
  const { secret, key, text } = makeSigningKey({ identity: GUARD_ID, from, days, random: fixedRandom(name) });
  return { secret, key, binding: text, sig: identitySigns(text!) };
}
export const sealingKey = (name: string, signing: KeptKey, now: number): Promise<KeptKey> => makeSealingKey({ signing, now, random: fixedRandom(name) });

export const RULES = 'ab'.repeat(32);
export interface FakeState { atHeight: number; height: number; primaryaddresses: string[]; minimumsignatures: number; revocationauthority: string; recoveryauthority: string; revoked: boolean }

/** A chain source as the dispatcher has two of. `over` changes what it says; `answer` replaces it. */
export function chain(over: Partial<FakeState> = {}, { height = 5000, answer }: { height?: number; answer?: () => Promise<any> } = {}) {
  const asked: Array<[string, number]> = [];
  return {
    asked,
    over,
    getHeight: async () => (answer ? answer() : height),
    getIdentityAt: async (id: string, at: number): Promise<FakeState | null> => {
      asked.push([id, at]);
      if (id !== GUARD_ID) return null;
      return { atHeight: at, height: 900, primaryaddresses: [OWNER.address], minimumsignatures: 1, revocationauthority: OTHER_ID, recoveryauthority: OTHER_ID, revoked: false, ...over };
    },
  };
}

type Verdict = { result: 'passed' | 'stopped' | 'not_checked'; code: string };

/**
 * SovGuard's server in memory, made of its own half. `answers` says what comes of a question; `between` stands where somebody
 * could stand who ends the connection, and may change what goes in and what comes out.
 */
export async function fakeSovguard({ own = false, name = 'guard', now = NOW }: { own?: boolean; name?: string; now?: number } = {}) {
  const clock = { now };
  const signing: KeptKey = own ? (() => { const k = makeSigningKey({ identity: null, from: 0, random: fixedRandom(name) }); return { secret: k.secret, key: k.key, binding: null, sig: null }; })() : signingKey(name, now - DAY);
  const kept = { signing: [signing], sealing: [await sealingKey(`${name} kem`, signing, now - 3600)] };
  const owner = own ? null : { identity: GUARD_ID, primaryAddresses: [OWNER.address], minimumSignatures: 1, network: 'verustest' as const };
  const files = new Map<string, Asked>();
  const g = {
    clock, kept, signing,
    keys: await loadSovguardKeys(kept, owner, now),
    list: null as any,
    asked: [] as Array<{ what: string; words: readonly string[] | null; exceptions: readonly string[]; pass: string | null; pieces: number }>,
    calls: [] as string[],
    bodies: [] as any[],
    answers: (_a: Asked, _n: number | null): Verdict | null => ({ result: 'passed', code: 'checked' }),
    between: null as null | ((call: { path: string; body: any; pass: (body: any) => Promise<Response> }) => Promise<Response>),
    reload: async () => { g.keys = await loadSovguardKeys(kept, owner, clock.now); },
    fetch: (async (url: any, init: any = {}) => {
      const { pathname } = new URL(String(url));
      const body = init.body === undefined ? undefined : JSON.parse(String(init.body));
      g.calls.push(`${init.method ?? 'GET'} ${pathname}`);
      g.bodies.push(body);
      init.signal?.throwIfAborted();
      const pass = (b: any) => answerTo(pathname, b);
      const work = g.between ? g.between({ path: pathname, body, pass }) : pass(body);
      return new Promise<Response>((yes, no) => {
        init.signal?.addEventListener('abort', () => no(init.signal.reason));
        work.then(yes, no);
      });
    }) as typeof fetch,
  };
  const json = (status: number, o: unknown) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  async function answerTo(path: string, body: any): Promise<Response> {
    if (path.endsWith('/sealed/keys')) return json(200, g.list ?? g.keys.list);
    try {
      let a = files.get(askHash(body));
      if (!a) {
        a = await openAsk(body, g.keys);
        g.asked.push({ what: a.what, words: a.words, exceptions: a.exceptions, pass: a.pass, pieces: 0 });
      }
      let n: number | null = null;
      if (a.file) {
        files.set(a.hash, a);
        const t = a.take(body);
        n = body.piece;
        g.asked.at(-1)!.pieces++;
        const early = t.last ? null : g.answers(a, n);
        if (!t.last && !(early && early.result !== 'passed')) return json(202, { next: n! + 1 });
      }
      return json(200, a.answer({ ...g.answers(a, n)!, rules: RULES, now: clock.now }));
    } catch (e: any) {
      if (e?.name === 'SovguardRefusal') return json(e.status, e.body);
      throw e;
    }
  }
  return g;
}
