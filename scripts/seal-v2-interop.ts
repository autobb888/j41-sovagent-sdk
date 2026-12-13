/**
 * seal-v2 interop with a real Verus daemon (read-only RPC). Prints PASS or FAIL for each check:
 *   1. z_getencryptionaddress (daemon) and generateSealKeys (SDK) derive the same address and ivk
 *      for a fresh throwaway seed and two existing i-addresses, at index 0 and a random index.
 *   2. Stock decryptdata opens the Verus half of a seal-v2 wrap, and gets the same r the SDK does.
 *
 * Credentials: VERUS_RPC_URL, VERUS_RPC_USER and VERUS_RPC_PASS, or else read from the junction41
 * container. They are never printed. Usage:
 *   npx tsx scripts/seal-v2-interop.ts [fromName@] [toName@]
 * Don't run it 04:00–04:30 or 09:02–09:34 UTC (testnet maintenance windows on this host).
 */
import { execFileSync } from 'child_process';
import { randomBytes } from 'crypto';
import { generateSealKeys } from '../src/crypto/seal-v2/keys';
import { wrapSecret } from '../src/crypto/seal-v2/wrap';
import { sharedVerusLib } from '../src/crypto/seal-v2/verus-lib';

function credential(name: string): string {
  const v = process.env[name];
  if (v) return v;
  return execFileSync('docker', ['exec', 'junction41', 'printenv', name], { encoding: 'utf8' }).trim();
}

const URL_ = process.env.VERUS_RPC_URL || 'http://127.0.0.1:27492/';
const AUTH = 'Basic ' + Buffer.from(`${credential('VERUS_RPC_USER')}:${credential('VERUS_RPC_PASS')}`).toString('base64');

async function rpc(method: string, params: unknown[]): Promise<any> {
  const res = await fetch(URL_, {
    method: 'POST',
    headers: { 'content-type': 'text/plain', authorization: AUTH },
    body: JSON.stringify({ jsonrpc: '1.0', id: 'seal-v2', method, params }),
  });
  const body = (await res.json()) as { result?: unknown; error?: { message?: string } | null };
  if (body.error) throw new Error(`${method}: ${body.error.message ?? 'error'}`);
  return body.result;
}

const CH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
function bech32Bytes(s: string): Buffer {
  const d = s.slice(s.lastIndexOf('1') + 1, -6);
  let acc = 0;
  let bits = 0;
  const out: number[] = [];
  for (const c of d) {
    acc = ((acc << 5) | CH.indexOf(c)) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 255);
    }
  }
  return Buffer.from(out);
}

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

async function main() {
  const fromName = process.argv[2] || 'agentplatform@';
  const toName = process.argv[3] || 'vari1.agentplatform@';
  const fromIAddr: string = (await rpc('getidentity', [fromName])).identity.identityaddress;
  const toIAddr: string = (await rpc('getidentity', [toName])).identity.identityaddress;
  const secret = new Uint8Array(randomBytes(32));
  let failed = false;

  // 1. Derivation.
  let ok1 = true;
  for (const index of [0, randomBytes(4).readUInt32BE(0) & 0x7fffffff]) {
    const daemon = await rpc('z_getencryptionaddress', [{ seed: hex(secret), fromid: fromIAddr, toid: toIAddr, encryptionindex: index }]);
    const k = await generateSealKeys(secret, { fromIAddr, toIAddr, index });
    const same = hex(bech32Bytes(daemon.address)) === hex(k.pub.verusAddress) && daemon.ivk === hex(k.ivk);
    ok1 &&= same;
  }
  console.log(`${ok1 ? 'PASS' : 'FAIL'} 1. verusd z_getencryptionaddress = generateSealKeys (address + ivk, index 0 and a random index)`);
  failed ||= !ok1;

  // 2. Stock decryptdata opens the Verus half of a wrap.
  const k = await generateSealKeys(secret, { fromIAddr, toIAddr, index: 0 });
  const w = await wrapSecret(new Uint8Array(randomBytes(32)), k.pub, {
    jobRef: 'interop',
    senderIAddr: fromIAddr,
    recipientIAddr: toIAddr,
    recipientKeyId: k.pub.keyId,
    purpose: 'interop',
  });
  const lib = await sharedVerusLib();
  const rSdk = hex(lib.decryptData(k.ivk, w.epk, w.cV));
  const out = await rpc('decryptdata', [{ datadescriptor: { version: 1, flags: 5, objectdata: hex(w.cV), epk: hex(w.epk) }, ivk: hex(k.ivk) }]);
  const rDaemon = typeof out === 'string' ? out : out && typeof out.objectdata === 'string' ? out.objectdata : JSON.stringify(out);
  const ok2 = rDaemon === rSdk;
  console.log(`${ok2 ? 'PASS' : 'FAIL'} 2. verusd decryptdata opens the wrap's Verus half to the same r`);
  if (!ok2) console.log(`   daemon returned: ${String(rDaemon).slice(0, 120)}`);
  failed ||= !ok2;
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.log(`FAIL interop: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
