/**
 * How the buyer gets into a rented computer: the words of the seller's `delivery` message, and the files that the buyer's `ssh` needs.
 *
 *   {"at":{"host":"…","port":22},"hostKey":"ssh-ed25519 <base64>","user":"renter","v":1}      at: "relay" where it goes through Junction41's relay
 *
 * There is no login in it: the buyer has the key (extraKey, `ssh`), and its public half stood in the order. The host key tells the computer from any
 * other. What a seller writes ends up in a command that the buyer runs, so each value has one narrow form, and the command is made from checked values only.
 */
import { ed25519 } from '@noble/curves/ed25519';
import { canonicalJson } from '../sovdata/canonical.js';
import { b64u, concat, fixedB64u, isHash, lp, sha256, toHex, utf8 } from './format/bytes.js';
import { SealedHireError } from './format/errors.js';
import { readJson } from './format/packet.js';
import { sshKeyBytes, sshLine } from './format/ssh.js';
import { key32 } from './given';

export interface SshPlace { host: string; port: number }
export interface Access {
  /** Where to connect to. `relay`: Junction41 says which of its ports it is now. */
  at: SshPlace | 'relay';
  /** The key that the computer itself answers with, as sshLine writes it. */
  hostKey: string;
  user: string;
}

const wrong = (field?: string): SealedHireError => new SealedHireError('HIRE_ACCESS_FORM', field);

const LABEL = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
const USER = /^[a-z_][a-z0-9_-]{0,31}$/;

const isIPv4 = (s: string): boolean => /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?!$)|$)){4}$/.test(s);
/** Eight groups, or fewer around one `::`. No zone (`%eth0`): that names a part of the buyer's own computer. */
function isIPv6(s: string): boolean {
  const halves = s.split('::');
  const groups = halves.flatMap((half) => (half === '' ? [] : half.split(':')));
  return halves.length <= 2 && groups.every((g) => /^[0-9a-fA-F]{1,4}$/.test(g)) && (halves.length === 2 ? groups.length < 8 : groups.length === 8);
}
/** A last label of digits alone would be read as the rest of an address. */
const isName = (s: string): boolean => s.length <= 253 && s.split('.').every((label) => LABEL.test(label)) && /[A-Za-z]/.test(s.split('.').at(-1)!);

function place(v: unknown): SshPlace {
  const { host, port, ...more } = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
  if (host === undefined || port === undefined || Object.keys(more).length) throw wrong('at');
  if (typeof host !== 'string' || !(isIPv4(host) || isIPv6(host) || isName(host))) throw wrong('host');
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) throw wrong('port');
  return { host, port };
}

function checked(o: { at?: unknown; hostKey?: unknown; user?: unknown }): Access {
  const at = o.at === 'relay' ? 'relay' : place(o.at);
  if (!sshKeyBytes(o.hostKey)) throw wrong('hostKey');
  if (typeof o.user !== 'string' || !USER.test(o.user)) throw wrong('user');
  return { at, hostKey: o.hostKey as string, user: o.user };
}

/** The words of the `delivery` message, for the seller's program. It refuses what readAccess would refuse. */
export function accessText({ at, hostKey, user }: Access): string {
  return canonicalJson({ ...checked({ at, hostKey, user }), v: 1 });
}

/** What the words of a `delivery` message say, for a hire of a computer. HIRE_ACCESS_FORM where they aren't exactly what accessText writes. */
export function readAccess(text: string): Access {
  const o = readJson(text);
  if (!o || Array.isArray(o)) throw wrong();
  const access = checked(o);
  // Another version, one more field or another order of them: it isn't the text that comes out again.
  if (accessText(access) !== text) throw wrong();
  return access;
}

export interface TextFile { name: string; text: string }
export interface SshFiles {
  /** The private key. It never leaves the buyer's computer. */
  keyFile: TextFile;
  /** The computer's own key, under the name that `command` looks for. */
  hostFile: TextFile;
  /** For Linux and macOS, once before the first use: `ssh` refuses a key that others on the computer could read. */
  protect: string;
  /** To be run in the folder with the two files. */
  command: string;
  host: string;
  port: number;
  user: string;
  /** Of the computer's own key, as an SSH app shows it at the first contact. Without the files, whoever connects compares it. */
  fingerprint: string;
}

const base64 = (bytes: Uint8Array): string => { const s = b64u(bytes).replace(/-/g, '+').replace(/_/g, '/'); return s + '='.repeat((4 - (s.length % 4)) % 4); };
const u32 = (n: number): Uint8Array => Uint8Array.of(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
const TYPE = utf8('ssh-ed25519');

/** The key file as ssh-keygen writes one without a passphrase. The same secret gives the same file. */
function privateKeyFile(secret: Uint8Array, comment: string): string {
  const key = ed25519.getPublicKey(secret);
  // Two equal numbers, by which ssh sees that it opened the file right. They needn't be random where nothing is encrypted.
  const check = sha256(key).subarray(0, 4);
  const inner = concat(check, check, lp(TYPE, key, concat(secret, key), utf8(comment)));
  const filler = Uint8Array.from({ length: (8 - (inner.length % 8)) % 8 }, (_, i) => i + 1);
  const body = base64(concat(utf8('openssh-key-v1\0'), lp(utf8('none'), utf8('none'), new Uint8Array(0)), u32(1), lp(lp(TYPE, key), concat(inner, filler))));
  return `-----BEGIN OPENSSH PRIVATE KEY-----\n${body.match(/.{1,70}/g)!.join('\n')}\n-----END OPENSSH PRIVATE KEY-----\n`;
}

/**
 * What the buyer needs to connect. `secret`: extraKey(jobSecret, 'ssh'). `ref`: the number of the hire. `relay`: where `access.at` is `relay`, the host and the port that
 * POST /v1/jobs/:jobId/compute-edge/attach says now; a new port changes only the command.
 */
export function sshFiles({ secret, ref, access, relay }: { secret: Uint8Array; ref: string; access: Access; relay?: SshPlace }): SshFiles {
  key32('secret', secret);
  if (!isHash(ref)) throw new SealedHireError('HIRE_VALUE', 'ref');
  const { at, hostKey, user } = readAccess(accessText(access));
  if ((at === 'relay') !== (relay !== undefined)) throw new SealedHireError('HIRE_VALUE', 'relay');
  const { host, port } = at === 'relay' ? place({ host: relay!.host, port: relay!.port }) : at;
  const name = `j41-${ref.slice(0, 8)}`;
  const print = sha256(lp(TYPE, sshKeyBytes(hostKey)!));
  // The name of the host file goes with the computer's key: a browser keeps a file that is there, and the command would read the key of before.
  const hosts = `${name}-${toHex(print.subarray(0, 4))}.known_hosts`;
  const [keyFile, hostFile] = [{ name: `${name}.key`, text: privateKeyFile(secret, name) }, { name: hosts, text: `${name} ${hostKey}\n` }];
  const options = [
    // No key of an agent that is running, and none that `ssh` tries by itself. With `-i` it would try those where this file is missing.
    `IdentityFile=${keyFile.name}`, 'IdentitiesOnly=yes', 'IdentityAgent=none', 'ForwardAgent=no',
    `UserKnownHostsFile=${hostFile.name}`, 'GlobalKnownHostsFile=/dev/null', 'UpdateHostKeys=no', 'StrictHostKeyChecking=yes', 'HostKeyAlgorithms=ssh-ed25519', `HostKeyAlias=${name}`,
    // Something that works for long without a word isn't idle: the relay, and many a router, closes a line on which nothing goes.
    'ServerAliveInterval=60',
  ];
  return {
    // `-F none`: a `Host *` in the person's own settings adds to what stands here. Their other keys, their screen and their environment would go along.
    keyFile, hostFile, protect: `chmod 600 ${keyFile.name}`, command: `ssh -F none ${options.map((o) => `-o ${o}`).join(' ')} -p ${port} ${user}@${host}`,
    host, port, user, fingerprint: `SHA256:${base64(print).replace(/=+$/, '')}`,
  };
}
