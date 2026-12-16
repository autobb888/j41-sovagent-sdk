/**
 * Do a stock Verus node and our Verus library open each other's sealed data? Read-only RPC, throwaway keys, nothing
 * signed or broadcast. Prints PASS or FAIL for each check:
 *   1. The node seals (`signdata` with `encrypttoaddress`, no signing identity); our library opens it, and the plaintext
 *      is exactly the form `nodeForm` builds.
 *   2. Our library seals `nodeForm(data)`, built here from scratch; the node's `decryptdata` opens it.
 *   3. The node refuses the same data sealed without that form (why the 2026-12-13 check failed).
 *
 * The form: the 20-byte DataDescriptor key, version 1, the compact-size length, then a DataDescriptor
 * (version 1, flags 2 = salt present, compact-size length, data, 1-byte salt length 32, salt).
 *
 * Credentials as in seal-v2-interop.ts: from the environment, or read from the junction41 container; never printed.
 * Usage: npx tsx scripts/verus-node-seal-interop.ts
 * Don't run it 04:00–04:30 or 09:02–09:34 UTC (testnet maintenance windows on this host).
 */
import { execFileSync } from 'child_process';
import { randomBytes } from 'crypto';
import { sharedVerusLib } from '../src/crypto/seal-v2/verus-lib';

const DATA_DESCRIPTOR_KEY = Buffer.from('08a2ebb2c55f83a8e2a426a53320ed4d42124f4d', 'hex');

function credential(name: string): string {
  return process.env[name] || execFileSync('docker', ['exec', 'junction41', 'printenv', name], { encoding: 'utf8' }).trim();
}
const URL_ = process.env.VERUS_RPC_URL || 'http://127.0.0.1:27492/';
const AUTH = 'Basic ' + Buffer.from(`${credential('VERUS_RPC_USER')}:${credential('VERUS_RPC_PASS')}`).toString('base64');

async function rpc(method: string, params: unknown[]): Promise<any> {
  const res = await fetch(URL_, {
    method: 'POST',
    headers: { 'content-type': 'text/plain', authorization: AUTH },
    body: JSON.stringify({ jsonrpc: '1.0', id: 'seal-interop', method, params }),
  });
  const body = (await res.json()) as { result?: unknown; error?: { message?: string } | null };
  if (body.error) throw new Error(`${method}: ${body.error.message ?? 'error'}`);
  return body.result;
}

function compactSize(n: number): Buffer {
  if (n < 253) return Buffer.from([n]);
  if (n < 0x10000) { const b = Buffer.alloc(3); b[0] = 253; b.writeUInt16LE(n, 1); return b; }
  const b = Buffer.alloc(5); b[0] = 254; b.writeUInt32LE(n, 1); return b;
}

export function nodeForm(data: Buffer, salt: Buffer): Buffer {
  const dd = Buffer.concat([Buffer.from([1, 2]), compactSize(data.length), data, Buffer.from([32]), salt]);
  return Buffer.concat([DATA_DESCRIPTOR_KEY, Buffer.from([1]), compactSize(dd.length), dd]);
}

const CH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
function saplingBytes(address: string): Buffer {
  const d = address.slice(address.lastIndexOf('1') + 1, -6);
  let acc = 0, bits = 0; const out: number[] = [];
  for (const c of d) { acc = ((acc << 5) | CH.indexOf(c)) & 0xffffff; bits += 5; if (bits >= 8) { bits -= 8; out.push((acc >> bits) & 255); } }
  return Buffer.from(out);
}

let failed = 0;
function report(name: string, ok: boolean, note = ''): void {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note ? ` (${note})` : ''}`);
}

async function main(): Promise<void> {
  const lib = await sharedVerusLib();
  const key = await rpc('z_getencryptionaddress', [{ seed: randomBytes(32).toString('hex'), hdindex: 0, encryptionindex: 1 }]);
  const ivk = Buffer.from(key.ivk, 'hex');
  const address = saplingBytes(key.address);

  const text = '{"id":1,"kind":"fuji"}';
  const sealed = (await rpc('signdata', [{ message: text, encrypttoaddress: key.address }])).mmrdescriptor_encrypted.datadescriptors[0];
  const plain = Buffer.from(lib.decryptData(ivk, Buffer.from(sealed.epk, 'hex'), Buffer.from(sealed.objectdata, 'hex')));
  report('1. our library opens what the node sealed, in the form nodeForm builds', plain.equals(nodeForm(Buffer.from(text), plain.subarray(-32))));

  const ask = (data: Buffer) => {
    const e = lib.encryptData(address, data);
    return rpc('decryptdata', [{ datadescriptor: { version: 1, flags: 5, objectdata: Buffer.from(e.objectdata).toString('hex'), epk: Buffer.from(e.epk).toString('hex') }, ivk: key.ivk }]);
  };
  for (const size of [22, 300, 70_000, 1_048_576]) {
    const data = randomBytes(size);
    let ok = false, note = `${size} bytes`;
    try { ok = (await ask(nodeForm(data, randomBytes(32)))) === data.toString('hex'); } catch (e) { note += `; ${(e as Error).message}`; }
    report('2. the node opens what our library sealed', ok, note);
  }
  let refused = false;
  try { await ask(Buffer.from(text)); } catch { refused = true; }
  report('3. the node refuses data sealed without that form', refused);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error('FAILED', (e as Error).message); process.exit(1); });
