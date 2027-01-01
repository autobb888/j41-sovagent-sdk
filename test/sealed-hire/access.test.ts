/** How the buyer gets into a rented computer: the words of the seller's message, and the files and the command for `ssh`. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { accessText, extraKey, readAccess, sshFiles, sshPublicKey, type Access } from '../../src/sealed-hire/index';
import { fixedRandom, h64, refused } from './helper';

const HOST_KEY = sshPublicKey(new Uint8Array(32).fill(7));
const REF = `0123abcd${h64('ef').slice(8)}`;
const good: Access = { at: { host: 'gpu.example.org', port: 2222 }, hostKey: HOST_KEY, user: 'renter' };
const json = (o: object) => JSON.stringify(o);
/** Fields in the order of the alphabet, as they have to stand. */
const words = (part: object = {}) => json({ at: { host: 'gpu.example.org', port: 2222 }, hostKey: HOST_KEY, user: 'renter', v: 1, ...part });

test('the words of the access, and back', () => {
  assert.equal(accessText(good), words());
  assert.deepEqual(readAccess(words()), good);
  const relay: Access = { ...good, at: 'relay' };
  assert.equal(accessText(relay), words({ at: 'relay' }));
  assert.deepEqual(readAccess(accessText(relay)), relay);
  for (const host of ['a', 'GPU-1.Example.org', '203.0.113.7', '0.0.0.0', '2001:db8::1', '::1', '1:2:3:4:5:6:7:8', `${'a'.repeat(63)}.org`, 'xn--bcher-kva.example']) assert.deepEqual(readAccess(accessText({ ...good, at: { host, port: 65535 } })).at, { host, port: 65535 });
  for (const user of ['root', '_x', `a${'b'.repeat(31)}`]) assert.equal(readAccess(accessText({ ...good, user })).user, user);
});

test('what would be an option, a second line or another command is no host, no user and no key', () => {
  const no = (part: object, field?: string) => {
    assert.throws(() => readAccess(words(part)), refused('HIRE_ACCESS_FORM', field), json(part));
    assert.throws(() => accessText({ ...good, ...part } as any), refused('HIRE_ACCESS_FORM', field), json(part));
  };
  for (const host of [
    '-oProxyCommand=touch', '-v', '', ' ', 'a b', 'a;b', 'a|b', '$(id)', '`id`', 'a\nb', 'a.org\n', "a'b", 'a/b', 'me@a.org', 'a.org:22', '.a', 'a.', 'a..b', 'a-.org', 'a_b.org', 'fe80::1%eth0', '%h', '1.2.3', '1.2.3.256', '01.2.3.4', '127.1', '2130706433',
    '1:2:3', '1::2::3', '1:2:3:4:5:6:7:8:9', '1:2:3:4:5:6:7::8', '::ffff:1.2.3.4', ':', `${'a'.repeat(64)}.org`, `${'a.'.repeat(127)}org`, 'bücher.example', 5, null,
  ]) no({ at: { host, port: 22 } }, 'host');
  for (const port of [0, 65536, -1, 1.5, '22', null, NaN]) no({ at: { host: 'a', port } }, 'port');
  for (const at of ['Relay', '', null, 5, [], {}, { host: 'a' }, { host: 'a', port: 22, x: 1 }]) no({ at }, 'at');
  for (const user of ['', '-l', 'Root', 'a b', 'a;b', 'a@b', '1a', 'a\n', `a${'b'.repeat(32)}`, null]) no({ user }, 'user');
  for (const hostKey of ['', `${HOST_KEY} x`, `${HOST_KEY}\n`, `${HOST_KEY}\n* ${HOST_KEY}`, HOST_KEY.replace('ed25519', 'rsa'), `@cert-authority ${HOST_KEY}`, null]) no({ hostKey }, 'hostKey');
  for (const text of ['Words', '', 'null', '[]', ` ${words()}`, `${words()}\n`, words({ v: 2 }), words({ v: '1' }), words({ until: 5 }), json({ ...good, v: 1, at: { port: 22, host: 'a' } }), json({ user: 'a', at: 'relay', hostKey: HOST_KEY, v: 1 }), words().replace('2222', '2222.0'), undefined]) assert.throws(() => readAccess(text as any), refused('HIRE_ACCESS_FORM'), String(text));
});

test('the files and the command: checked values only, and nothing of the person but this one key', () => {
  const secret = extraKey(fixedRandom('job')(32), 'ssh');
  const f = sshFiles({ secret, ref: REF, access: good });
  const hosts = `j41-0123abcd-${createHash('sha256').update(Buffer.from(HOST_KEY.split(' ')[1], 'base64')).digest('hex').slice(0, 8)}.known_hosts`;
  assert.deepEqual([f.keyFile.name, f.hostFile.name, f.protect], ['j41-0123abcd.key', hosts, 'chmod 600 j41-0123abcd.key']);
  assert.equal(f.hostFile.text, `j41-0123abcd ${HOST_KEY}\n`);
  assert.equal(f.command, 'ssh -F none -o IdentityFile=j41-0123abcd.key -o IdentitiesOnly=yes -o IdentityAgent=none -o ForwardAgent=no '
    + `-o UserKnownHostsFile=${hosts} ` + '-o GlobalKnownHostsFile=/dev/null -o UpdateHostKeys=no '
    + '-o StrictHostKeyChecking=yes -o HostKeyAlgorithms=ssh-ed25519 -o HostKeyAlias=j41-0123abcd -o ServerAliveInterval=60 -p 2222 renter@gpu.example.org');
  assert.deepEqual([f.host, f.port, f.user], ['gpu.example.org', 2222, 'renter']);
  assert.equal(f.fingerprint, `SHA256:${createHash('sha256').update(Buffer.from(HOST_KEY.split(' ')[1], 'base64')).digest('base64').replace(/=+$/, '')}`);
  assert.deepEqual(sshFiles({ secret, ref: REF, access: good }), f, 'the same files each time');

  const there = { host: 'gpu.junction41.io', port: 40001 };
  const relay = sshFiles({ secret, ref: REF, access: { ...good, at: 'relay' }, relay: there });
  assert.ok(relay.command.endsWith(' -p 40001 renter@gpu.junction41.io'));
  assert.deepEqual([relay.keyFile, relay.hostFile], [f.keyFile, f.hostFile], 'a new port asks for no new file');
  // A browser keeps the file that is there and calls the new one "… (1)". With the old name the command would read the key of before.
  const other = sshFiles({ secret, ref: REF, access: { ...good, hostKey: sshPublicKey(new Uint8Array(32).fill(8)) } });
  assert.deepEqual([other.keyFile, other.hostFile.name === hosts, other.command.includes(` -o UserKnownHostsFile=${other.hostFile.name} `)], [f.keyFile, false, true], 'another key of the computer is another file');
  assert.throws(() => sshFiles({ secret, ref: REF, access: { ...good, at: 'relay' } }), refused('HIRE_VALUE', 'relay'));
  assert.throws(() => sshFiles({ secret, ref: REF, access: good, relay: there }), refused('HIRE_VALUE', 'relay'));
  assert.throws(() => sshFiles({ secret, ref: REF, access: { ...good, at: 'relay' }, relay: { host: '-v', port: 1 } }), refused('HIRE_ACCESS_FORM', 'host'));
  assert.throws(() => sshFiles({ secret, ref: REF, access: { ...good, user: '-v' } }), refused('HIRE_ACCESS_FORM', 'user'));
  assert.throws(() => sshFiles({ secret, ref: 'x; id', access: good }), refused('HIRE_VALUE', 'ref'));
  assert.throws(() => sshFiles({ secret: new Uint8Array(31), ref: REF, access: good }), refused('HIRE_VALUE', 'secret'));
});

const hasKeygen = spawnSync('ssh-keygen', ['-?']).error === undefined;
test('ssh-keygen reads the key file, and finds the key and the fingerprint that stand here', { skip: !hasKeygen && 'no ssh-keygen here' }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'j41-ssh-files-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  for (const name of ['one', 'two', 'three']) {
    const secret = extraKey(fixedRandom(name)(32), 'ssh');
    const { keyFile, hostFile, fingerprint } = sshFiles({ secret, ref: REF, access: good });
    for (const { name: file, text } of [keyFile, hostFile]) fs.writeFileSync(path.join(dir, file), text, { mode: 0o600 });
    const run = (...args: string[]) => { const r = spawnSync('ssh-keygen', args, { cwd: dir, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
    assert.equal(run('-y', '-f', keyFile.name).split(' ').slice(0, 2).join(' '), sshPublicKey(secret));
    fs.writeFileSync(path.join(dir, 'host.pub'), `${HOST_KEY}\n`);
    assert.equal(run('-l', '-f', 'host.pub').split(' ')[1], fingerprint);
    assert.match(run('-F', 'j41-0123abcd', '-f', hostFile.name), new RegExp(HOST_KEY.split(' ')[1].replace(/[+/]/g, '\\$&')));
  }
});

const hasSsh = spawnSync('ssh', ['-V']).error === undefined;
test('ssh takes nothing out of the person\'s own settings: no other key, no agent, no screen, no environment', { skip: !hasSsh && 'no ssh here' }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'j41-ssh-settings-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const settings = path.join(dir, 'config');
  const own = { identityfile: '/own/id_ed25519', certificatefile: '/own/cert.pub', forwardx11: 'yes', forwardx11trusted: 'yes', sendenv: 'TOKEN', setenv: 'A=b', proxycommand: 'nc %h %p', localforward: '8080 127.0.0.1:80', controlpath: '/own/%C', localcommand: 'date' };
  fs.writeFileSync(settings, `Host *\n${Object.entries(own).map(([word, value]) => `  ${word} ${value}\n`).join('')}`);

  const { command, keyFile } = sshFiles({ secret: extraKey(fixedRandom('job')(32), 'ssh'), ref: REF, access: good });
  const words = command.split(' ');
  // Looked at before ssh is started: without it, this test would read the settings of whoever runs it.
  assert.deepEqual(words.slice(0, 3), ['ssh', '-F', 'none']);
  const says = (file: string): Map<string, string[]> => {
    const r = spawnSync('ssh', ['-G', '-F', file, ...words.slice(3)], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const all = new Map<string, string[]>();
    for (const line of r.stdout.trim().split('\n')) { const [word, ...value] = line.split(' '); all.set(word, [...all.get(word) ?? [], value.join(' ')]); }
    return all;
  };
  const [bare, withThem] = [says('none'), says(settings)];
  // The files aren't there: also then `ssh` doesn't take the person's own keys.
  assert.deepEqual(withThem.get('identityfile'), [keyFile.name, own.identityfile], 'this is what the settings would do');
  for (const word of ['certificatefile', 'sendenv', 'setenv', 'proxycommand', 'localforward', 'controlpath']) {
    assert.ok(withThem.has(word), word);
    assert.ok(!bare.has(word), word);
  }
  assert.deepEqual(bare.get('identityfile'), [keyFile.name]);
  for (const [word, value] of Object.entries({ identitiesonly: 'yes', identityagent: 'none', forwardagent: 'no', forwardx11: 'no', stricthostkeychecking: 'true', updatehostkeys: 'false', globalknownhostsfile: '/dev/null' })) assert.deepEqual(bare.get(word), [value], word);
});

test('rules/hire-kinds.json: the access and the files for other programs', () => {
  const { access, sshFiles: files } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'rules', 'hire-kinds.json'), 'utf8'));
  assert.ok(access.examples.length > 1 && access.refused.length > 8);
  for (const { says, text } of access.examples) {
    assert.equal(accessText(says), text);
    assert.deepEqual(readAccess(text), says);
  }
  for (const { text } of access.refused) assert.throws(() => readAccess(text), refused('HIRE_ACCESS_FORM'), text);
  assert.ok(files.examples.length > 1);
  for (const { secret, ref, access: a, relay, gives } of files.examples) assert.deepEqual(sshFiles({ secret: Uint8Array.from(Buffer.from(secret, 'hex')), ref, access: a, ...(relay && { relay }) }), gives);
});
