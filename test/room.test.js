import test from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../server/room.js';
import { RULES } from '../shared/rules.js';
import { signatureFromPixels } from '../shared/identity.js';

const shirt = (r, g, b) => signatureFromPixels(Uint8ClampedArray.from({ length: 400 }, (_, i) => [r, g, b, 255][i % 4])).sig;
const RED = shirt(200, 30, 30), BLUE = shirt(30, 60, 200), GREEN = shirt(40, 160, 60), BLACK = shirt(20, 20, 20);

function setup(n, opts = {}) {
  const clock = { t: 1_000_000 };
  const room = new Room('TEST', { now: () => clock.t, random: () => 0.5, ...opts });
  const players = Array.from({ length: n }, (_, i) => {
    const inbox = [];
    const { player } = room.add({ name: `P${i + 1}`, device: `d${i + 1}`, send: (m) => inbox.push(m) });
    player.inbox = inbox;
    return player;
  });
  const wait = (ms) => { clock.t += ms; room.tick(); };
  return { room, players, wait, clock };
}
function begin(n, sigs = [RED, BLUE, GREEN, BLACK]) {
  const g = setup(n);
  if (n > 2) g.players.forEach((p, i) => g.room.scan(g.players[(i + 1) % n], p.id, sigs[i]));
  g.players.forEach((p) => g.room.setReady(p, true));
  g.wait(RULES.countdownMs);
  assert.equal(g.room.phase, 'playing');
  g.fire = (p, shot = {}) => { g.clock.t += RULES.fireCooldownMs; g.room.shoot(p, { target: 'person', zone: 'body', ...shot }); };
  return g;
}
const last = (p, t) => p.inbox.filter((m) => m.t === t).at(-1);

test('room holds four players, and names and colours stay distinct', () => {
  const { room, players } = setup(4);
  assert.equal(new Set(players.map((p) => p.color)).size, 4);
  assert.match(room.add({ name: 'x', send() {} }).error, /full/);
  const two = setup(1);
  assert.equal(two.room.add({ name: 'p1', send() {} }).player.name, 'p1 2');
});

test('starts only when everyone is ready, and unready cancels the countdown', () => {
  const { room, players: [a, b], wait } = setup(2);
  room.setReady(a, true);
  assert.equal(room.phase, 'lobby');
  room.setReady(b, true);
  assert.equal(room.phase, 'countdown');
  room.setReady(b, false);
  assert.equal(room.phase, 'lobby');
  room.setReady(b, true);
  wait(RULES.countdownMs - 1);
  assert.equal(room.phase, 'countdown');
  wait(1);
  assert.equal(room.phase, 'playing');
  assert.match(room.add({ name: 'late', send() {} }).error, /started/);
});

test('one player alone cannot start', () => {
  const { room, players: [a] } = setup(1);
  room.setReady(a, true);
  assert.equal(room.phase, 'lobby');
});

test('three players must be scanned before the match starts', () => {
  const { room, players: [a, b, c] } = setup(3);
  [a, b, c].forEach((p) => room.setReady(p, true));
  assert.equal(room.phase, 'lobby');
  room.scan(b, a.id, RED); room.scan(a, b.id, BLUE); room.scan(c, c.id, GREEN); // self-scan ignored
  assert.equal(room.phase, 'lobby');
  room.scan(a, c.id, GREEN);
  assert.equal(room.phase, 'countdown');
});

test('players dressed alike are flagged', () => {
  const { room, players: [a, b, c] } = setup(3);
  room.scan(b, a.id, RED); room.scan(a, b.id, shirt(190, 40, 35)); room.scan(a, c.id, BLUE);
  assert.deepEqual(room.alikes(), [['P1', 'P2']]);
});

test('body and head hits take health and use one round', () => {
  const g = begin(2);
  const [a, b] = g.players;
  g.fire(a);
  assert.equal(b.health, 100 - RULES.bodyDamage);
  g.fire(a, { zone: 'head' });
  assert.equal(b.health, 100 - RULES.bodyDamage - RULES.headDamage);
  g.fire(a, { target: 'miss' });
  assert.equal(a.ammo, RULES.startAmmo - 3);
  assert.deepEqual([a.shots, a.hits], [3, 2]);
  assert.equal(last(b, 'hit').by, a.id);
});

test('last one standing wins, then the host can bring everyone back', () => {
  const g = begin(2);
  const [a, b] = g.players;
  for (let i = 0; i < 5; i++) g.fire(b, { zone: 'head' });
  assert.equal(a.alive, false);
  assert.equal(g.room.phase, 'over');
  assert.equal(last(a, 'state').winner, b.id);
  g.room.playAgain(b);
  assert.equal(g.room.phase, 'over', 'only the host can restart');
  g.room.playAgain(a);
  assert.equal(g.room.phase, 'lobby');
  assert.ok(g.players.every((p) => !p.ready && p.health === 100 && p.alive));
});

test('shots land on the player whose shirt matches', () => {
  const g = begin(4);
  const [a, b, c, d] = g.players;
  g.fire(a, { sig: shirt(45, 80, 190) }); // b's blue in different light
  g.fire(a, { sig: shirt(60, 180, 90) }); // c's green
  g.fire(a, { sig: shirt(35, 33, 34) }); // d's black
  assert.deepEqual([b.health, c.health, d.health], [90, 90, 90]);
});

test('bystanders and already-out players do not pass damage to someone else', () => {
  const g = begin(3);
  const [a, b, c] = g.players;
  g.fire(a, { sig: shirt(240, 220, 20) }); // yellow: nobody
  assert.equal(last(a, 'nohit').reason, 'unknown');
  for (let i = 0; i < 5; i++) g.fire(a, { sig: BLUE, zone: 'head' });
  assert.equal(b.alive, false);
  assert.equal(g.room.phase, 'playing');
  g.fire(a, { sig: BLUE });
  assert.equal(last(a, 'nohit').reason, 'out');
  assert.equal(c.health, 100);
});

test('an eliminated player cannot shoot', () => {
  const g = begin(3);
  const [a, b, c] = g.players;
  for (let i = 0; i < 5; i++) g.fire(a, { sig: BLUE, zone: 'head' });
  g.fire(b, { sig: GREEN });
  assert.equal(c.health, 100);
});

test('fire rate is capped even if a phone spams shots', () => {
  const g = begin(2);
  const [a, b] = g.players;
  for (let i = 0; i < 20; i++) g.room.shoot(a, { target: 'person' });
  assert.equal(b.health, 100 - RULES.bodyDamage);
});

test('an empty blaster can still shoot a crate to refill', () => {
  const g = begin(2);
  const [a, b] = g.players;
  for (let i = 0; i < RULES.startAmmo; i++) g.fire(a, { target: 'miss' });
  assert.equal(a.ammo, 0);
  g.fire(a);
  assert.equal(b.health, 100, 'no ammo, no damage');
  a.crates = [];
  g.wait(RULES.crateEveryMsWhenEmpty);
  g.wait(RULES.crateEveryMsWhenEmpty);
  const [crate] = last(a, 'state').you.crates;
  assert.ok(crate);
  g.fire(a, { target: 'crate', crate: 'made-up' });
  assert.equal(a.ammo, 0);
  g.fire(a, { target: 'crate', crate: crate.id });
  assert.equal(a.ammo, RULES.crateAmmo);
  g.fire(a, { target: 'crate', crate: crate.id });
  assert.equal(a.ammo, RULES.crateAmmo, 'a crate pays out once');
});

test('ammo is capped and crates expire', () => {
  const g = begin(2);
  const [a] = g.players;
  a.ammo = RULES.maxAmmo - 3;
  g.wait(3_000);
  g.fire(a, { target: 'crate', crate: a.crates[0].id });
  assert.equal(a.ammo, RULES.maxAmmo);
  g.wait(12_000);
  const { id } = a.crates[0];
  g.wait(RULES.crateLifeMs + 1);
  assert.ok(!a.crates.some((c) => c.id === id));
});

test('leaving mid-match hands the win to whoever is left', () => {
  const g = begin(2);
  g.room.remove(g.players[0]);
  assert.equal(g.room.phase, 'over');
  assert.equal(g.room.winnerId, g.players[1].id);
  assert.equal(g.room.hostId, g.players[1].id);
});

test('a dropped phone can return, but not after the grace period', () => {
  const g = begin(2);
  const [a, b] = g.players;
  g.room.disconnected(b);
  g.wait(RULES.reconnectGraceMs - 1000);
  assert.equal(g.room.rejoin(b.token, () => {}), b);
  g.wait(RULES.reconnectGraceMs);
  assert.equal(g.room.phase, 'playing');
  g.room.disconnected(b);
  g.wait(RULES.reconnectGraceMs + 1);
  assert.equal(g.room.winnerId, a.id);
  assert.equal(g.room.rejoin(b.token, () => {}), null);
});

test('only the host can remove a player, who then cannot come back', () => {
  const { room, players: [a, b] } = setup(2);
  room.kick(b, a.id);
  assert.equal(room.players.length, 2);
  room.kick(a, b.id);
  assert.equal(room.players.length, 1);
  assert.ok(last(b, 'kicked'));
  assert.match(room.add({ name: 'b', device: 'd2', send() {} }).error, /removed/);
});

test('practice starts by itself and the target refills', () => {
  const { room, players: [a], wait, clock } = setup(1, { practice: true });
  wait(RULES.practiceCountdownMs);
  assert.equal(room.phase, 'playing');
  for (let i = 0; i < 5; i++) { clock.t += 400; room.shoot(a, { target: 'person', zone: 'head' }); }
  assert.equal(room.get('dummy').health, 100);
  assert.equal(a.outs, 1);
  assert.equal(room.phase, 'playing');
});

test('junk messages do not break a match', () => {
  const g = begin(3);
  for (const bad of [undefined, {}, { seq: 'x', target: 5 }, { target: 'person', sig: [1, 2] }, { target: 'person', sig: Array(16).fill(NaN) }, { target: 'person', sig: Array(16).fill(-1) }]) {
    g.clock.t += 1000;
    g.room.shoot(g.players[0], bad);
  }
  assert.ok(g.players.every((p) => p.health === 100));
});
