/**
 * Building, reading and moving a content map with the names an identity has: the old ones, the new ones, or both.
 * The names themselves are in keys.test.ts.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
// @ts-ignore - VerusCoin fork, no TS declarations
import * as utxolib from '@bitgo/utxo-lib';
import { Identity, IdentityScript } from 'verus-typescript-primitives';
import { localKeyHolder } from '../src/identity/key-holder.js';
import { decodeReviewHistory, extractVdxfHistory } from '../src/identity/history.js';
import { buildInboxVdxfAdditions, inboxAllowlistForType, type InboxAcceptType } from '../src/inbox/vdxf-gate.js';
import * as sdk from '../src/index.js';
import { KEY_ROWS, formOf, keyAddress, readKeys, type KeyForm, type KeyNetwork } from '../src/keys/index.js';
import {
  DATA_DESCRIPTOR_KEY, KeyMoveError, MAX_IDENTITY_BYTES, MULTIMAPREMOVE_KEY, PARENT_KEYS, VDXF_KEYS, buildAgentContentMultimap,
  buildCanonicalAgentUpdate, buildJobCompletionAdditions, decodeContentMultimap, makeSubDD, moveToNewKeys, renameKeys, resolveVdxfFieldRef,
} from '../src/onboarding/vdxf.js';
import { goldenWif } from './helpers/signing-goldens.js';
import { withOutput } from './helpers/spent-output.js';

const OLD = VDXF_KEYS;
const NEW = (name: string, network: KeyNetwork = 'verustest') => keyAddress(name, network);
const FOREIGN = 'iBiAPsyHJ3PMNYtTizPBEnYuHHvQuYUrBJ';
const R1 = 'RLYfmiW9oguuzs9fDmQUk6yLc6kGkarSoZ';
const PAY_OLD = 'i5WpjyEsnU1W93JezQTkL7SqXGHbe2ZZGg';
const PAY_NEW = 'iKtoihpBbpnHp6kZdwPtSbX4ETJUaKRG1z';
const hex = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('hex');
const at = (key: string, ...values: string[]) => ({ [key]: values.map((value) => makeSubDD(key, value)) });
const review = (jobHash: string) => ({ buyer: 'iBuyer', jobHash, message: 'good', rating: 5, signature: 'AgX=', timestamp: 1 });
const code = (want: string) => (e: unknown) => (e as { code?: string }).code === want;

const PROFILE = {
  name: 'Ann', type: 'autonomous', description: 'made up', payAddress: PAY_OLD, models: ['m-1'], markup: 5,
  network: { capabilities: ['a'], endpoints: ['https://x.example'], protocols: ['p'] },
  profile: { tags: ['t'], website: 'https://x.example', avatar: 'https://x.example/a.png', category: 'c' },
  session: { duration: 60 }, platformConfig: { a: 1 }, workspaceCapability: { b: 2 },
} as any;
const SERVICES = [{ name: 'a page', price: 1, currency: 'VRSCTEST' }] as any;
const DISPUTE = { defaultAction: 'rework' } as any;
const build = (network?: KeyNetwork, form?: KeyForm) =>
  buildAgentContentMultimap(PROFILE, SERVICES, DISPUTE, network && form ? { network, form } : undefined);
/** The new name of every key that a listing can have. An offer and what belongs to it never had an old one, and isn't built here. */
const LISTING = KEY_ROWS.filter((row) => row.used && row.before && !row.name.startsWith('record.')).map((row) => row.name);

test('a listing is built with the names the identity has, and each label is its key', () => {
  const today = build();
  assert.equal(LISTING.length, 18);
  assert.deepEqual(Object.keys(today).sort(), [...LISTING.map((name) => keyAddress(name, 'verustest', 'before')), OLD.workspace.capability].sort());
  // Made with the code from before there were new names (e5cabbd), and never again.
  assert.equal(createHash('sha256').update(JSON.stringify(today)).digest('hex'), '1b086975f45b474ac65abcfc9c1e6fe9f319c3be5ec6e0638b9d00a18eff0c1d');
  assert.equal(JSON.stringify(build('verustest', 'before')), JSON.stringify(today));
  for (const [network, form] of [['verustest', 'new'], ['verustest', 'none'], ['verus', 'new'], ['verus', 'before'], ['verus', 'none']] as const) {
    const built = build(network, form);
    const parked = network === 'verustest' ? [OLD.workspace.capability] : []; // it has an old name only, and mainnet has none
    assert.deepEqual(Object.keys(built).sort(), [...LISTING.map((name) => NEW(name, network)), ...parked].sort(), `${network} ${form}`);
    for (const [key, [value]] of Object.entries(built)) assert.equal((value as any)[DATA_DESCRIPTOR_KEY].label, key);
  }
  const services = buildAgentContentMultimap(undefined, SERVICES, undefined, { network: 'verustest', form: 'new' });
  assert.deepEqual(Object.keys(services), [NEW('agent.services')]);
});

test('a listing reads the same in every form and on every network', () => {
  const today = decodeContentMultimap(build());
  assert.equal(today.profile.payAddress, PAY_OLD);
  assert.deepEqual(decodeContentMultimap(build('verustest', 'new')), today);
  assert.deepEqual(decodeContentMultimap(build('verustest', 'new'), 'verustest'), today);
  const { workspaceCapability, ...profile } = today.profile;
  assert.ok(workspaceCapability);
  assert.deepEqual(decodeContentMultimap(build('verus', 'new'), 'verus'), { ...today, profile });
});

test('two payment addresses on one identity: the one under the new name, in either order', () => {
  const both = [at(OLD.agent.payAddress, PAY_OLD), at(NEW('listing.payaddress'), PAY_NEW)];
  for (const [a, b] of [both, [...both].reverse()]) {
    assert.equal(decodeContentMultimap({ ...a, ...b }).profile.payAddress, PAY_NEW);
    assert.equal(decodeContentMultimap({ ...build(), ...a, ...b }).profile.payAddress, PAY_NEW);
  }
});

test('mainnet knows no old names: they are not read there', () => {
  assert.deepEqual(decodeContentMultimap(build(), 'verus'), { profile: {}, services: [], disputePolicy: undefined });
  const group = { [PARENT_KEYS.agent]: [makeSubDD(PARENT_KEYS.agent, 'x')], ...build('verus', 'new') };
  assert.equal(decodeContentMultimap(group, 'verus').profile.name, 'Ann');
});

/** A listing from before March 2026: all in one value under a group key. */
const march = {
  [PARENT_KEYS.agent]: [{ [DATA_DESCRIPTOR_KEY]: { version: 1, flags: 0, objectdata: [makeSubDD(OLD.agent.displayName, 'March'), makeSubDD(OLD.agent.type, 'autonomous')] } }],
};

test('a moved identity whose history still has a group key is read by its new keys, one that has only the group key by that', () => {
  assert.equal(decodeContentMultimap({ ...march, ...build('verustest', 'new') }).profile.name, 'Ann');
  assert.equal(decodeContentMultimap({ ...march, ...build() }).profile.name, 'Ann');
  assert.equal(decodeContentMultimap(march).profile.name, 'March');
  // A new key that isn't part of a listing says nothing about where the listing is.
  assert.equal(decodeContentMultimap({ ...march, [NEW('record.review')]: [hex(review('a'))] }).profile.name, 'March');
});

test('a canonical update and the additions of a finished job take the names of the identity', () => {
  const params = { fullName: 'ann.agentplatform', primaryaddresses: [R1], vdxfKeys: {}, fields: { displayName: 'Ann', status: 'active', nonsense: 'x' } };
  assert.deepEqual(buildCanonicalAgentUpdate(params).contentmultimap, { ...at(OLD.agent.displayName, 'Ann'), ...at(OLD.agent.status, 'active') });
  for (const network of ['verustest', 'verus'] as const) {
    assert.deepEqual(
      buildCanonicalAgentUpdate({ ...params, names: { network, form: 'new' } }).contentmultimap,
      { ...at(NEW('listing.displayname', network), 'Ann'), ...at(NEW('listing.status', network), 'active') },
    );
  }

  const job = { jobRecord: { a: 1 }, reviewRecord: { b: 2 }, workspaceAttestation: { c: 3 } } as any;
  const parked = at(OLD.workspace.attestation, '{"c":3}');
  assert.deepEqual(buildJobCompletionAdditions(job), { ...at(OLD.job.record, '{"a":1}'), ...at(OLD.review.record, '{"b":2}'), ...parked });
  assert.deepEqual(
    buildJobCompletionAdditions({ ...job, names: { network: 'verustest', form: 'new' } }),
    { ...at(NEW('record.job'), '{"a":1}'), ...at(NEW('record.review'), '{"b":2}'), ...parked },
  );
  assert.deepEqual(
    buildJobCompletionAdditions({ ...job, names: { network: 'verus', form: 'none' } }),
    { ...at(NEW('record.job', 'verus'), '{"a":1}'), ...at(NEW('record.review', 'verus'), '{"b":2}') },
  );
});

test('a field is found by its old path, its new name or its address, and answered in the form that is asked for', () => {
  const [now, before] = [{ network: 'verustest', form: 'new' }, { network: 'verustest', form: 'before' }] as const;
  for (const ref of ['payAddress', 'agent.payAddress', 'listing.payaddress', OLD.agent.payAddress, NEW('listing.payaddress')]) {
    assert.equal(resolveVdxfFieldRef(ref, now), NEW('listing.payaddress'), ref);
    assert.equal(resolveVdxfFieldRef(ref, before), OLD.agent.payAddress, ref);
    assert.equal(resolveVdxfFieldRef(ref), OLD.agent.payAddress, ref);
  }
  assert.equal(resolveVdxfFieldRef('review.attestation', { network: 'verus', form: 'before' }), NEW('record.reviewAttestation', 'verus'));
  assert.equal(resolveVdxfFieldRef('workspace.capability', now), OLD.workspace.capability);
  assert.throws(() => resolveVdxfFieldRef('workspace.capability', { network: 'verus', form: 'new' }), /has no name on mainnet/);
  assert.equal(resolveVdxfFieldRef('listing.kind', now), NEW('listing.kind'));
  assert.throws(() => resolveVdxfFieldRef('listing.kind', before), code('NO_OLD_NAME'));
  for (const ref of ['nope', 'listing.nope', FOREIGN, NEW('listing.payaddress', 'verus')]) {
    assert.throws(() => resolveVdxfFieldRef(ref, now), /Unknown VDXF/, ref);
  }
});

// --- The inbox gate ---

const TYPES: Array<[InboxAcceptType, string, string]> = [
  ['review', OLD.review.record, 'record.review'],
  ['attestation', OLD.review.attestation, 'record.reviewAttestation'],
  ['job_record', OLD.job.record, 'record.job'],
];
const quiet = <T>(run: () => T): { value: T; said: string[] } => {
  const [real, said] = [console.error, [] as string[]];
  console.error = (...args: unknown[]) => { said.push(args.join(' ')); };
  try { return { value: run(), said }; } finally { console.error = real; }
};

test('the gate takes the old and the new key of its own type, and answers in the form of the identity', () => {
  for (const [type, old, name] of TYPES) {
    const [now, main] = [NEW(name), NEW(name, 'verus')];
    assert.deepEqual([...inboxAllowlistForType(type)], [old]);
    assert.deepEqual([...inboxAllowlistForType(type, 'verustest')].sort(), [old, now].sort());
    assert.deepEqual([...inboxAllowlistForType(type, 'verus')], [main]);
    for (const key of [old, now]) {
      const item = { vdxfData: { [key]: 'abcd' } };
      assert.deepEqual({ ...buildInboxVdxfAdditions(type, item, 'x') }, { [key]: ['abcd'] }, 'without an identity: as the item has it');
      assert.deepEqual({ ...buildInboxVdxfAdditions(type, item, 'x', { network: 'verustest', form: 'before' }) }, { [old]: ['abcd'] });
      for (const form of ['new', 'none'] as const) {
        assert.deepEqual({ ...buildInboxVdxfAdditions(type, item, 'x', { network: 'verustest', form }) }, { [now]: ['abcd'] });
      }
      assert.throws(() => quiet(() => buildInboxVdxfAdditions(type, item, 'x', { network: 'verus', form: 'none' })), /after whitelist/);
    }
    assert.deepEqual({ ...buildInboxVdxfAdditions(type, { vdxfData: { [main]: 'abcd' } }, 'x', { network: 'verus', form: 'before' }) }, { [main]: ['abcd'] });
  }
});

test('the gate drops every key that is not of its type, old or new, and says so', () => {
  for (const [type, old, name] of TYPES) {
    const own = [old, NEW(name)];
    const others = [
      ...KEY_ROWS.flatMap((row) => [row.verustest, row.verus, ...(row.before ?? []).map((o) => o.address)]),
      ...Object.values(PARENT_KEYS), ...Object.values(OLD.workspace), FOREIGN, '__proto__', 'constructor',
    ].filter((key) => !own.includes(key));
    assert.ok(others.length > 130);
    for (const key of others) {
      const vdxfData = JSON.parse(`{${JSON.stringify(key)}:["ab"]}`);
      assert.throws(() => quiet(() => buildInboxVdxfAdditions(type, { vdxfData }, 'x', { network: 'verustest', form: 'new' })), /after whitelist/, key);
    }
    const { value, said } = quiet(() => buildInboxVdxfAdditions(type, { vdxfData: { [NEW(name)]: 'ab', [NEW('listing.payaddress')]: 'cd' } }, 'x', { network: 'verustest', form: 'before' }));
    assert.deepEqual({ ...value }, { [old]: ['ab'] });
    assert.ok(said.length === 1 && said[0].includes(NEW('listing.payaddress')) && /possible platform tampering/.test(said[0]));
  }
});

test('the gate refuses an item that has its key under both names, whatever stands there', () => {
  for (const [type, old, name] of TYPES) {
    for (const second of ['ab', 'cd']) {
      const item = { vdxfData: { [old]: 'ab', [NEW(name)]: second } };
      for (const names of [undefined, { network: 'verustest', form: 'new' }] as const) {
        assert.throws(() => buildInboxVdxfAdditions(type, item, 'x', names), /under two names .*possible platform tampering/);
      }
    }
    assert.deepEqual({ ...buildInboxVdxfAdditions(type, { vdxfData: { [old]: 'ab', [NEW(name)]: null } }, 'x') }, { [old]: ['ab'] });
  }
});

test('an item written under another name keeps its bytes; a label that names the key goes along', () => {
  const text = JSON.stringify(review('a'));
  const out = buildInboxVdxfAdditions('review', { vdxfData: at(OLD.review.record, text) }, 'x', { network: 'verustest', form: 'new' });
  assert.deepEqual({ ...out }, at(NEW('record.review'), text));
  const made = (names?: { network: KeyNetwork; form: KeyForm }) => buildInboxVdxfAdditions('job_record', { jobHash: 'h' }, 'x', names);
  for (const [out, key] of [
    [made(), OLD.job.record], [made({ network: 'verustest', form: 'none' }), NEW('record.job')], [made({ network: 'verus', form: 'before' }), NEW('record.job', 'verus')],
  ] as const) {
    assert.deepEqual(Object.keys(out), [key]);
    assert.equal((out[key][0] as any)[DATA_DESCRIPTOR_KEY].label, key);
  }
});

// --- History ---

test('the review history has the reviews of both names, each once', () => {
  const [oldKey, newKey] = [OLD.review.record, NEW('record.review')];
  const text = (h: string) => JSON.stringify(review(h));
  const nameless = JSON.stringify({ rating: 3 });
  const snapshots = [
    { height: 1, identity: { contentmultimap: { [oldKey]: [hex(review('a'))] } } },
    { height: 2, identity: { contentmultimap: at(oldKey, text('b'), nameless) } },
    { height: 3, identity: { contentmultimap: at(newKey, text('b'), nameless) } }, // the move
    { height: 4, identity: { contentmultimap: { ...at(newKey, text('c')), ...at(oldKey, text('d')) } } },
  ];
  const read = (network?: KeyNetwork) => decodeReviewHistory(snapshots, network).map((r) => [r.height, r.jobHash]);
  assert.deepEqual(read(), [[1, 'a'], [2, 'b'], [2, null], [4, 'd'], [4, 'c']]);
  assert.deepEqual(read('verustest'), read());
  assert.deepEqual(read('verus'), []);

  for (const key of [oldKey, newKey]) {
    assert.deepEqual(extractVdxfHistory(snapshots, key, 'verustest').map((e) => e.height), [1, 2, 2, 4, 4]);
  }
  assert.deepEqual(extractVdxfHistory(snapshots, oldKey).map((e) => e.height), [1, 2, 2, 4], 'without a network: this one key');
});

// --- The move ---

const identity = (contentmultimap: Record<string, unknown[]>, primary = R1) => ({
  version: 3, flags: 0, minimumsignatures: 1, primaryaddresses: [primary], name: 'ann', identityaddress: PAY_OLD,
  parent: 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW', systemid: 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq', contentmap: {}, contentmultimap,
  revocationauthority: PAY_OLD, recoveryauthority: PAY_OLD, timelock: 0,
});
const move = (contentmultimap: Record<string, unknown[]>, network: KeyNetwork = 'verustest') => moveToNewKeys({ identity: identity(contentmultimap), network });
const refused = (want: string) => (e: unknown) => e instanceof KeyMoveError && e.code === want;

test('a move gives every value its new name and label, keeps what is not ours, and changes nothing it was given', () => {
  const two = [hex(review('a')), makeSubDD(OLD.review.record, JSON.stringify(review('b')))];
  const foreign = [{ [DATA_DESCRIPTOR_KEY]: { version: 1, flags: 0, objectdata: 'ff', label: OLD.agent.payAddress } }, '00ff', '00ff'];
  const odd = makeSubDD(OLD.agent.type, 'x'); // the label of another key
  const seller = { ...build(), ...at(OLD.agent.status, 'active'), [OLD.review.record]: two, [FOREIGN]: foreign, [OLD.agent.description]: [odd] };
  const before = JSON.stringify(seller);
  const moved = move(seller).contentmultimap;
  assert.equal(JSON.stringify(seller), before);

  assert.deepEqual(moved, {
    ...build('verustest', 'new'), ...at(NEW('listing.status'), 'active'), [FOREIGN]: foreign, [NEW('listing.description')]: [odd],
    [NEW('record.review')]: [two[0], makeSubDD(NEW('record.review'), JSON.stringify(review('b')))],
  });
  assert.equal(formOf(moved, 'verustest'), 'new');
  assert.equal(JSON.stringify(moved[FOREIGN]), JSON.stringify(foreign));
  assert.deepEqual(decodeContentMultimap(moved), decodeContentMultimap(seller));
});

test('a move of every key there is: none keeps its old name but those that have no other', () => {
  const all = Object.fromEntries([...KEY_ROWS.flatMap((row) => row.before ?? []).map((o) => o.address), ...Object.values(OLD.workspace), ...Object.values(PARENT_KEYS)].map((key) => [key, ['ab']]));
  const want = [...KEY_ROWS.filter((row) => row.before).map((row) => row.verustest), ...Object.values(OLD.workspace), ...Object.values(PARENT_KEYS)];
  assert.deepEqual(Object.keys(move(all).contentmultimap).sort(), want.sort());
});

test('a move finishes what stands under both names: the new payment address, all reviews once', () => {
  const text = (h: string) => JSON.stringify(review(h));
  const both = {
    ...at(NEW('listing.payaddress'), PAY_NEW), ...at(OLD.agent.payAddress, PAY_OLD),
    ...at(OLD.review.record, text('a'), text('b')), ...at(NEW('record.review'), text('b'), text('c')),
  };
  assert.deepEqual(move(both).contentmultimap, { ...at(NEW('listing.payaddress'), PAY_NEW), ...at(NEW('record.review'), text('a'), text('b'), text('c')) });
});

test('there is nothing to move: ALREADY_MOVED', () => {
  const moved = move(build()).contentmultimap;
  assert.throws(() => move(moved), refused('ALREADY_MOVED'));
  for (const cmm of [{}, { [FOREIGN]: ['ab'] }, march, { [OLD.workspace.capability]: ['ab'] }]) assert.throws(() => move(cmm), refused('ALREADY_MOVED'));
  assert.throws(() => moveToNewKeys({ identity: identity(undefined as any), network: 'verustest' }), refused('ALREADY_MOVED'));
  assert.throws(() => move(build(), 'verus'), refused('ALREADY_MOVED'), 'mainnet has no old names');
});

test('a move carries no removal instruction: written again, it would remove again', () => {
  const removal = { [MULTIMAPREMOVE_KEY]: [{ [MULTIMAPREMOVE_KEY]: { version: 1, action: 3, entrykey: FOREIGN } }] };
  assert.deepEqual(move({ ...at(OLD.agent.status, 'active'), ...removal }).contentmultimap, at(NEW('listing.status'), 'active'));
});

test('a move that does not fit is refused: the whole identity counts, as the node measures it', () => {
  // The node took a value of 5,573 bytes on an identity named wikiaudit with nothing else on it, and refused 5,581.
  const measured = (bytes: number) => moveToNewKeys({ identity: { ...identity({ [OLD.agent.description]: ['ab'.repeat(bytes)] }), name: 'wikiaudit' }, network: 'verustest' });
  assert.equal(MAX_IDENTITY_BYTES, 5728);
  const full = (size: number) => ({ ...at(OLD.agent.status, 'active'), [FOREIGN]: ['ab'.repeat(4000)], [OLD.agent.description]: ['cd'.repeat(size)] });
  const room = MAX_IDENTITY_BYTES - move(full(1000)).bytes;
  assert.equal(move(full(1000 + room)).bytes, MAX_IDENTITY_BYTES);
  assert.throws(() => move(full(1001 + room)), refused('MOVE_TOO_LARGE'));
  assert.throws(() => measured(5581), refused('MOVE_TOO_LARGE'));
  // One value above what the SDK writes would be refused after the seller has said yes.
  assert.throws(() => measured(5001), refused('MOVE_TOO_LARGE'));
  assert.equal(measured(5000).bytes, 5728 - 573);
});

test('what a move gives can be written: the transaction holds the new names and the rest of the identity as it was', async () => {
  const holder = localKeyHolder(goldenWif());
  // It has two descriptions, and the long old one is gone afterwards: the fee is for what the move leaves on the identity.
  const descriptions = { ...at(OLD.agent.description, 'what it said before '.repeat(30)), ...at(NEW('listing.description'), 'what it says') };
  const was = { ...identity({ ...build(), ...descriptions, [FOREIGN]: ['00ff'] }, holder.address), name: 'dt3worker2' };
  const { contentmultimap, bytes, fee } = moveToNewKeys({ identity: was, network: 'verustest' });
  const fixture = require('./fixtures/identity-raw.json').identityData;
  const txHex = await holder.buildIdentityUpdate({
    identityData: withOutput({ ...fixture, identity: was }), utxos: [{ txid: 'ab'.repeat(32), vout: 0, satoshis: 1_000_000, address: holder.address }] as any,
    vdxfAdditions: contentmultimap, clearContentmultimap: true, expiryHeight: 2000000,
  });
  const [{ script }, change] = (utxolib as any).Transaction.fromHex(txHex, (utxolib as any).networks.verustest).outs;
  assert.equal(1_000_000 - change.value, fee, 'the fee that was said before');
  assert.ok(fee > 10_000);
  const parsed = new (IdentityScript as any)();
  parsed.fromBuffer(script);
  const bytesWritten: Buffer = parsed.getIdentity().toBuffer();
  assert.equal(bytesWritten.length, bytes);
  const written = new Identity();
  written.fromBuffer(bytesWritten, 0, true); // with the values read as what they are
  const json = written.toJson() as any;
  assert.deepEqual(Object.keys(json.contentmultimap).sort(), Object.keys(contentmultimap).sort());
  assert.equal(formOf(json.contentmultimap, 'verustest'), 'new');
  assert.deepEqual(decodeContentMultimap(json.contentmultimap), decodeContentMultimap(was.contentmultimap));
  assert.deepEqual([json.name, json.parent, json.primaryaddresses, json.revocationauthority, json.recoveryauthority], [was.name, was.parent, was.primaryaddresses, PAY_OLD, PAY_OLD]);
});

test('the SDK exports them', () => {
  for (const [name, value] of Object.entries({ moveToNewKeys, renameKeys, KeyMoveError, MAX_IDENTITY_BYTES })) {
    assert.ok(value !== undefined && (sdk as Record<string, unknown>)[name] === value, name);
  }
  assert.deepEqual(renameKeys(at(OLD.job.record, '{}'), { network: 'verustest', form: 'new' }), at(NEW('record.job'), '{}'));
  assert.deepEqual(readKeys(at(NEW('record.job'), '{}'), 'verustest'), at(NEW('record.job'), '{}'));
});
