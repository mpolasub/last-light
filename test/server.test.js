// The real server over real sockets: codes, joining, reconnecting, files.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';

const PORT = 3977;
let proc;
before(async () => {
  proc = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, PORT } });
  await new Promise((ok, no) => { proc.stdout.once('data', ok); proc.once('exit', no); });
});
after(() => proc.kill());

async function phone() {
  const ws = new WebSocket(`ws://localhost:${PORT}/ws`);
  const seen = [];
  const waiting = [];
  ws.on('message', (d) => {
    const m = JSON.parse(d);
    seen.push(m);
    for (const w of [...waiting]) if (w.match(m)) { waiting.splice(waiting.indexOf(w), 1); w.ok(m); }
  });
  await new Promise((ok) => ws.once('open', ok));
  return {
    ws, seen,
    send: (t, o) => ws.send(JSON.stringify({ t, ...o })),
    until: (match) => new Promise((ok, no) => {
      const found = seen.find(match);
      if (found) return ok(found);
      waiting.push({ match, ok });
      setTimeout(() => no(new Error('timed out')), 3000).unref();
    }),
  };
}

test('host, join by code, ready up, drop and come back', async () => {
  const a = await phone(), b = await phone();
  a.send('create', { name: 'Ann' });
  const { code } = await a.until((m) => m.t === 'welcome');
  assert.match(code, /^[A-HJ-NP-Z]{4}$/);
  b.send('join', { name: 'Bo', code: code.toLowerCase() });
  const me = await b.until((m) => m.t === 'welcome');
  await a.until((m) => m.t === 'state' && m.players.length === 2);
  a.send('ready', { ready: true });
  await b.until((m) => m.t === 'state' && m.players[0].ready);

  const b2 = await phone();
  b2.send('rejoin', { code, token: me.token });
  await b2.until((m) => m.t === 'state' && m.you.id === me.id);
  b.ws.close(); // the stale socket closing late must not drop the player
  await new Promise((ok) => setTimeout(ok, 100));
  b2.send('ready', { ready: true });
  const s = await a.until((m) => m.t === 'state' && m.phase === 'countdown');
  assert.ok(s.players.every((p) => p.connected));
  assert.ok(!JSON.stringify(a.seen.filter((m) => m.t === 'state')).includes(me.token), 'tokens are private');
  a.ws.close(); b2.ws.close();
});

test('wrong codes and garbage get a polite answer', async () => {
  const a = await phone();
  a.ws.send('not json'); a.ws.send('null'); a.send('constructor'); a.send('shoot');
  a.send('join', { code: 'ZZZZ', name: 'x' });
  assert.match((await a.until((m) => m.t === 'error')).message, /No room/);
  a.ws.close();
});

test('serves what the game needs and nothing outside it', async () => {
  const get = (p) => fetch(`http://localhost:${PORT}${p}`).then(async (r) => { await r.arrayBuffer(); return r.status; });
  const ok = ['/shared/rules.js', '/vendor/three/three.module.js', '/vendor/three/three.core.js',
    '/vendor/vision/vision_bundle.mjs', '/vendor/vision/wasm/vision_wasm_internal.js'];
  assert.deepEqual(await Promise.all(ok.map(get)), ok.map(() => 200));
  const no = ['/package.json', '/server/index.js', '/..%2fpackage.json', '/shared/..%2fserver%2findex.js', '/%zz', '/nope.js'];
  assert.deepEqual(await Promise.all(no.map(get)), no.map(() => 404));
});

test('a page left idle is disconnected', async () => {
  const idle = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, PORT: PORT + 1, IDLE_MS: '600' } });
  try {
    await new Promise((ok, no) => { idle.stdout.once('data', ok); idle.once('exit', no); });
    const ws = new WebSocket(`ws://localhost:${PORT + 1}/ws`);
    assert.equal(await new Promise((ok) => ws.once('close', ok)), 4000);
  } finally { idle.kill(); }
});
