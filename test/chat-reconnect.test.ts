import { describe, it, before } from 'node:test';
import assert from 'node:assert';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { ChatClient } from '../src/chat/client.js';
import { RECONNECT_CONFIG } from '../src/chat/reconnect-config.js';

/**
 * Junction41 goes away and comes back (a deploy, a broken line). A sovagent's chat has to come back with it, in the rooms it
 * was in, or say that it can't. socket.io-client 4 tells `reconnect_failed` on its manager; the SDK listened on the
 * socket, so nothing ever happened. Run against a real socket.io server where the junction41 repo is next door, and
 * always against a few lines that speak the same protocol (socket.io's server isn't a dependency here).
 */
interface Rig { url: string; port: number; tokens: number; joined: string[]; send(room: string, text: string): void; drop(): void; end(): void; close(): Promise<void> }
type Rules = { cookie?: boolean };
type Start = (port: number, rules?: Rules) => Promise<Rig>;

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tag = /^wt-sdk-(.+)$/.exec(path.basename(root))?.[1];
const nextDoor = [`../wt-j41-${tag}`, '../junction41'].map((d) => path.join(root, d, 'node_modules/socket.io')).find((d) => fs.existsSync(d));

let given = 0; // tokens are never the same twice, also after the server came back
/** The HTTP side: GET /v1/chat/token. `ok(token, cookie)` says whether a connection may come in, a token once. */
function httpSide(rules: Rules) {
  const unused = new Set<string>();
  const rig = { tokens: 0, joined: [] as string[] };
  const server = http.createServer((req, res) => {
    if (!req.url?.startsWith('/v1/chat/token')) { res.statusCode = 404; res.end(); return; }
    rig.tokens++;
    const token = `t${++given}`;
    unused.add(token);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ data: { token } }));
  });
  const ok = (token: unknown, cookie?: string) => Boolean(rules.cookie && cookie?.includes('verus_session=')) || unused.delete(String(token));
  const listen = (port: number) => new Promise<number>((r) => server.listen(port, '127.0.0.1', () => r((server.address() as AddressInfo).port)));
  return { server, rig, ok, listen };
}

const startReal: Start = async (port, rules = {}) => {
  const { Server } = require(nextDoor!);
  const { server, rig, ok, listen } = httpSide(rules);
  const io = new Server(server, { path: '/ws' });
  io.use((socket: any, next: any) => (ok(socket.handshake.auth?.token, socket.handshake.headers.cookie) ? next() : next(new Error('Authentication required'))));
  io.on('connection', (socket: any) => socket.on('join_job', ({ jobId }: any) => { socket.join(jobId); rig.joined.push(jobId); }));
  const p = await listen(port);
  return Object.assign(rig, {
    url: `http://127.0.0.1:${p}`, port: p,
    send: (room: string, content: string) => io.to(room).emit('message', { jobId: room, content }),
    drop: () => { for (const s of io.sockets.sockets.values()) s.conn.close(); },
    end: () => io.disconnectSockets(true),
    close: () => new Promise<void>((r) => { io.close(() => r()); server.closeAllConnections(); }),
  });
};

const startSmall: Start = async (port, rules = {}) => {
  const { WebSocketServer } = require('ws');
  const { server, rig, ok, listen } = httpSide(rules);
  const wss = new WebSocketServer({ server });
  const rooms = new Map<any, Set<string>>();
  wss.on('connection', (ws: any, req: http.IncomingMessage) => {
    ws.send(`0${JSON.stringify({ sid: 'e', upgrades: [], pingInterval: 25_000, pingTimeout: 20_000, maxPayload: 1e6 })}`);
    ws.on('message', (raw: Buffer) => {
      const text = raw.toString();
      if (text.startsWith('40')) {
        const fine = ok(JSON.parse(text.slice(2) || '{}').token, req.headers.cookie);
        if (fine) rooms.set(ws, new Set());
        ws.send(fine ? '40{"sid":"s"}' : '44{"message":"Authentication required"}');
      } else if (text.startsWith('42')) {
        const [event, data] = JSON.parse(text.slice(2));
        if (event === 'join_job') { rooms.get(ws)?.add(data.jobId); rig.joined.push(data.jobId); }
      }
    });
    ws.on('close', () => rooms.delete(ws));
  });
  const p = await listen(port);
  return Object.assign(rig, {
    url: `http://127.0.0.1:${p}`, port: p,
    send: (room: string, content: string) => { for (const [ws, r] of rooms) if (r.has(room)) ws.send(`42${JSON.stringify(['message', { jobId: room, content }])}`); },
    drop: () => { for (const ws of wss.clients) ws.close(); },
    end: () => { for (const ws of wss.clients) { ws.send('41'); ws.close(); } },
    close: () => new Promise<void>((r) => { for (const ws of wss.clients) ws.terminate(); wss.close(); server.close(() => r()); server.closeAllConnections(); }),
  });
};

const until = async (what: string, fine: () => boolean, ms = 6_000) => {
  const end = Date.now() + ms;
  while (!fine()) {
    if (Date.now() > end) assert.fail(`not in ${ms} ms: ${what}`);
    await new Promise((r) => setTimeout(r, 15));
  }
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function client(rig: Rig) {
  const chat = new ChatClient({ apiUrl: rig.url, sessionToken: 'session' });
  const got: string[] = []; const failed: string[] = [];
  chat.onMessage((m) => { got.push(m.content); });
  chat.onReconnectFailed = (e) => { failed.push(e.message); };
  return { chat, got, failed };
}

const kinds: Array<[string, Start | null]> = [['a real socket.io server', nextDoor ? startReal : null], ['a small one', startSmall]];
for (const [kind, start] of kinds) {
  describe(`chat: Junction41 goes away and comes back (${kind})`, { skip: start ? false : 'the junction41 repo is not next door', concurrency: true }, () => {
    before(() => Object.assign(RECONNECT_CONFIG, { reconnectionAttempts: 2, reconnectionDelay: 20, reconnectionDelayMax: 40 }));

    it('away for longer than socket.io tries: a new token, a new connection, the same rooms', async () => {
      let rig = await start!(0);
      const { chat, got, failed } = client(rig);
      chat.joinJob('job-1');
      await chat.connect();
      await until('in the room', () => rig.joined.includes('job-1'));
      await rig.close();
      await wait(500); // both of socket.io's own attempts are over
      assert.strictEqual(chat.isConnected, false);
      rig = await start!(rig.port);
      await until('connected again', () => chat.isConnected);
      assert.strictEqual(rig.tokens, 1, 'with a token of the server that came back');
      await until('in the room again', () => rig.joined.includes('job-1'));
      rig.send('job-1', 'are you there?');
      await until('the message', () => got.length > 0);
      assert.deepStrictEqual([got, failed], [['are you there?'], []]);
      chat.disconnect();
      await rig.close();
    });

    it('a short break, which socket.io mends by itself: the client is in its rooms again', async () => {
      const rig = await start!(0, { cookie: true });
      const { chat, got } = client(rig);
      chat.joinJob('job-1');
      await chat.connect();
      await until('in the room', () => rig.joined.length === 1);
      rig.drop();
      await until('in the room again', () => rig.joined.length === 2);
      rig.send('job-1', 'still there?');
      await until('the message', () => got.length > 0);
      await wait(100);
      assert.deepStrictEqual([got, rig.tokens], [['still there?'], 1], 'once, and with the first token');
      chat.disconnect();
      await rig.close();
    });

    it('a short break, and the used token is refused: a new token', async () => {
      const rig = await start!(0);
      const { chat, failed } = client(rig);
      await chat.connect();
      rig.drop();
      await until('a second token', () => rig.tokens === 2);
      await until('connected again', () => chat.isConnected);
      assert.deepStrictEqual(failed, []);
      chat.disconnect();
      await rig.close();
    });

    it('it does not come back: the client goes on for some rounds, then says so, once', async () => {
      const rig = await start!(0);
      const { chat, failed } = client(rig);
      await chat.connect();
      (chat as any)._reconnectCycles = 2; // the last round but one: two rounds take 12 seconds more
      await rig.close();
      await until('the last round', () => (chat as any)._reconnectCycles === 3);
      assert.deepStrictEqual(failed, [], 'one round is left');
      await until('told', () => failed.length > 0, 12_000);
      await wait(300);
      assert.strictEqual(failed.length, 1);
      assert.match(failed[0], /Reconnect limit reached/);
      chat.disconnect();
    });

    it('disconnect() while it waits for the next round: it stays disconnected', async () => {
      let rig = await start!(0);
      const { chat, failed } = client(rig);
      await chat.connect();
      await rig.close();
      await until('a round', () => (chat as any)._reconnectCycles === 1);
      chat.disconnect();
      rig = await start!(rig.port);
      await wait(3_300);
      assert.deepStrictEqual([rig.tokens, chat.isConnected, failed], [0, false, []]);
      await rig.close();
    });

    it('disconnect() while a token is on its way: no connection is made after it', async () => {
      const rig = await start!(0);
      const { chat } = client(rig);
      const connecting = chat.connect();
      chat.disconnect();
      await assert.rejects(connecting, /disconnected/);
      await wait(200);
      assert.strictEqual(chat.isConnected, false);
      await rig.close();
    });

    it('Junction41 ends the connection (the session is over): the owner hears it, socket.io never tries again', async () => {
      const rig = await start!(0);
      const { chat, failed } = client(rig);
      await chat.connect();
      rig.end();
      await until('told', () => failed.length > 0);
      await wait(200);
      assert.strictEqual(failed.length, 1);
      assert.match(failed[0], /ended by Junction41/);
      assert.strictEqual(rig.tokens, 1);
      chat.disconnect();
      await rig.close();
    });
  });
}
