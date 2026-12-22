import { randomUUID } from 'node:crypto';
import { RULES } from '../shared/rules.js';
import { bestSimilarity, cleanSignature } from '../shared/identity.js';

const COLORS = ['red', 'blue', 'green', 'violet'];

/**
 * One game room. The server owns every number that matters: phones only report
 * "I fired and this is what was under my crosshair".
 *
 * Phases: lobby -> countdown -> playing -> over -> lobby
 */
export class Room {
  constructor(code, { practice = false, now = Date.now, random = Math.random } = {}) {
    this.code = code;
    this.practice = practice;
    this.now = now;
    this.random = random;
    this.phase = 'lobby';
    this.players = [];
    this.hostId = null;
    this.startsAt = 0;
    this.winnerId = null;
    this.banned = new Set();
    this.needScan = false;
  }

  // ---- membership ----

  add({ name, device, send }) {
    if (this.phase !== 'lobby') return { error: 'That match has already started. Join when it ends.' };
    if (this.players.length >= RULES.maxPlayers) return { error: 'That room is full.' };
    if (device && this.banned.has(device)) return { error: 'The host removed you from this room.' };
    const base = cleanName(name) || 'Player';
    const taken = new Set(this.players.map((p) => p.name.toLowerCase()));
    let unique = base;
    for (let i = 2; taken.has(unique.toLowerCase()); i++) unique = `${base.slice(0, 10)} ${i}`;
    const used = new Set(this.players.map((p) => p.color));
    const player = {
      id: randomUUID().slice(0, 8),
      token: randomUUID(),
      device: device || null,
      name: unique,
      color: COLORS.find((c) => !used.has(c)),
      send,
      connected: true,
      goneAt: 0,
      left: false,
      ready: false,
      bot: false,
      sigs: [],
      tint: null,
      ...freshStats(),
    };
    this.players.push(player);
    this.hostId ??= player.id;
    if (this.practice) this.#beginPractice(player);
    this.sync();
    return { player };
  }

  rejoin(token, send) {
    const player = this.players.find((p) => p.token && p.token === token && !p.left);
    if (!player) return null;
    player.send = send;
    player.connected = true;
    player.goneAt = 0;
    this.#maybeStart();
    this.sync();
    return player;
  }

  disconnected(player) {
    if (!this.players.includes(player) || player.left) return;
    player.connected = false;
    player.goneAt = this.now();
    player.send = () => {};
    if (this.phase === 'countdown' && !this.practice) this.#cancelCountdown();
    this.sync();
  }

  remove(player) {
    const i = this.players.indexOf(player);
    if (i < 0 || player.left) return;
    if (this.phase === 'playing' || this.phase === 'over') {
      // Keep them on the scoreboard, but out of the fight.
      player.left = true;
      player.connected = false;
      player.send = () => {};
      if (this.phase === 'playing' && player.alive) {
        player.alive = false;
        player.health = 0;
        this.#broadcast({ t: 'out', id: player.id, by: null });
        this.#checkWinner();
      }
    } else {
      this.players.splice(i, 1);
      if (this.phase === 'countdown') this.#cancelCountdown();
    }
    if (this.hostId === player.id) this.hostId = this.humans()[0]?.id ?? null;
    this.#maybeStart();
    this.sync();
  }

  kick(by, targetId) {
    const target = this.get(targetId);
    if (by.id !== this.hostId || !target || target === by) return;
    if (this.phase !== 'lobby' && this.phase !== 'countdown') return;
    if (target.device) this.banned.add(target.device);
    target.send({ t: 'kicked' });
    this.remove(target);
  }

  humans() { return this.players.filter((p) => !p.bot && !p.left); }
  get(id) { return this.players.find((p) => p.id === id); }
  get empty() { return this.humans().length === 0; }

  // ---- lobby ----

  setReady(player, ready) {
    if (this.practice || (this.phase !== 'lobby' && this.phase !== 'countdown')) return;
    player.ready = !!ready;
    if (this.phase === 'countdown' && !player.ready) this.#cancelCountdown();
    this.#maybeStart();
    this.sync();
  }

  /** Another player pointed their phone at `targetId` and read their shirt. */
  scan(by, targetId, sig, tint) {
    if (this.phase !== 'lobby') return;
    const target = this.get(targetId);
    const clean = cleanSignature(sig);
    if (!target || target === by || !clean) return;
    // A new scan replaces the old one, so a bad scan can always be redone.
    target.sigs = [clean];
    target.tint = /^#[0-9a-f]{6}$/.test(tint) ? tint : null;
    this.#maybeStart();
    this.sync();
  }

  /** With two players anyone you hit is the other one; with more we need scans. */
  scansNeeded() { return !this.practice && this.players.length > 2; }

  alikes() {
    const pairs = [];
    if (!this.scansNeeded()) return pairs;
    for (let i = 0; i < this.players.length; i++) {
      for (let j = i + 1; j < this.players.length; j++) {
        const a = this.players[i], b = this.players[j];
        if (bestSimilarity(a.sigs, b.sigs) >= RULES.alikeMatch) pairs.push([a.name, b.name]);
      }
    }
    return pairs;
  }

  #maybeStart() {
    if (this.phase !== 'lobby' || this.practice || this.players.length < 2) return;
    if (!this.players.every((p) => p.ready && p.connected)) return;
    if (this.scansNeeded() && !this.players.every((p) => p.sigs.length)) return;
    this.phase = 'countdown';
    this.startsAt = this.now() + RULES.countdownMs;
  }

  #cancelCountdown() {
    this.phase = 'lobby';
    this.startsAt = 0;
  }

  #beginPractice(player) {
    this.players.push({
      id: 'dummy', token: null, name: 'Target', color: 'blue', bot: true, send() {},
      connected: true, left: false, ready: true, sigs: [], tint: null, ...freshStats(),
    });
    player.ready = true;
    this.phase = 'countdown';
    this.startsAt = this.now() + RULES.practiceCountdownMs;
  }

  // ---- match ----

  #start() {
    this.phase = 'playing';
    this.winnerId = null;
    // Frozen for the match: people leaving must not change how hits are matched.
    this.needScan = this.scansNeeded();
    for (const p of this.players) {
      Object.assign(p, freshStats());
      p.nextCrateAt = this.now() + 3_000;
    }
    this.sync();
  }

  shoot(player, { seq, target, zone, sig, crate } = {}) {
    if (this.phase !== 'playing' || !player.alive) return;
    if (Number.isSafeInteger(seq)) player.ack = seq;
    const now = this.now();
    // Allow most of one shot of slack so network jitter does not eat honest shots.
    const next = Math.max(now, player.nextShotAt) + RULES.fireCooldownMs;
    if (next - now > RULES.fireCooldownMs * 1.8) return this.sync(player);
    player.nextShotAt = next;

    // Crates are free to shoot, otherwise an empty blaster could never refill.
    if (target === 'crate') {
      const i = player.crates.findIndex((c) => c.id === crate);
      if (i >= 0) {
        player.crates.splice(i, 1);
        const before = player.ammo;
        player.ammo = Math.min(RULES.maxAmmo, before + RULES.crateAmmo);
        this.#scheduleCrate(player);
        player.send({ t: 'pickup', amount: player.ammo - before });
      }
      return this.sync(player);
    }

    if (player.ammo <= 0) return this.sync(player);
    player.ammo--;
    player.shots++;
    if (player.ammo === 0) player.nextCrateAt = Math.min(player.nextCrateAt, now + RULES.crateEveryMsWhenEmpty);

    if (target === 'person') {
      const { victim, reason } = this.#whoWasHit(player, cleanSignature(sig));
      if (victim) this.#damage(player, victim, zone === 'head' ? 'head' : 'body');
      else player.send({ t: 'nohit', reason });
    }
    this.sync();
  }

  #whoWasHit(shooter, sig) {
    const others = this.players.filter((p) => p !== shooter);
    if (!this.needScan) {
      const victim = others.find((p) => p.alive);
      return victim ? { victim } : { reason: 'out' };
    }
    if (!sig) return { reason: 'unknown' };
    // Compare against eliminated players too, so shooting someone who is already
    // out does not land on whoever happens to be dressed most like them.
    let best = null, score = 0;
    for (const p of others) {
      const s = bestSimilarity([sig], p.sigs);
      if (s > score) { best = p; score = s; }
    }
    if (!best || score < RULES.minMatch) return { reason: 'unknown' };
    return best.alive ? { victim: best } : { reason: 'out' };
  }

  #damage(shooter, victim, zone) {
    const amount = zone === 'head' ? RULES.headDamage : RULES.bodyDamage;
    victim.health = Math.max(0, victim.health - amount);
    shooter.hits++;
    this.#broadcast({ t: 'hit', by: shooter.id, id: victim.id, amount, zone, health: victim.health });
    if (victim.health > 0) return;
    shooter.outs++;
    this.#broadcast({ t: 'out', id: victim.id, by: shooter.id });
    if (victim.bot) {
      victim.health = RULES.maxHealth;
      return;
    }
    victim.alive = false;
    victim.crates = [];
    this.#checkWinner();
  }

  #checkWinner() {
    if (this.practice || this.phase !== 'playing') return;
    const alive = this.players.filter((p) => p.alive);
    if (alive.length > 1) return;
    this.phase = 'over';
    this.winnerId = alive[0]?.id ?? null;
  }

  playAgain(player) {
    if (this.phase !== 'over' || player.id !== this.hostId) return;
    this.players = this.players.filter((p) => !p.left && p.connected);
    for (const p of this.players) Object.assign(p, freshStats(), { ready: false });
    this.phase = 'lobby';
    this.winnerId = null;
    this.sync();
  }

  // ---- clock ----

  tick() {
    const now = this.now();
    for (const p of this.humans()) {
      if (!p.connected && now - p.goneAt > RULES.reconnectGraceMs) this.remove(p);
    }
    if (this.phase === 'countdown' && now >= this.startsAt) this.#start();
    if (this.phase !== 'playing') return;
    for (const p of this.players) {
      if (p.bot || !p.alive) continue;
      const kept = p.crates.filter((c) => c.until > now);
      let changed = kept.length !== p.crates.length;
      p.crates = kept;
      if (now >= p.nextCrateAt && p.crates.length < RULES.maxCrates) {
        p.crates.push(this.#makeCrate(now));
        this.#scheduleCrate(p);
        changed = true;
      }
      if (changed) this.sync(p);
    }
  }

  #makeCrate(now) {
    // Degrees relative to wherever the player is facing when it appears.
    const side = this.random() < 0.5 ? -1 : 1;
    return {
      id: randomUUID().slice(0, 6),
      yaw: Math.round(side * (20 + this.random() * 60)),
      pitch: Math.round(-8 + this.random() * 24),
      until: now + RULES.crateLifeMs,
    };
  }

  #scheduleCrate(p) {
    const [min, max] = RULES.crateEveryMs;
    const wait = p.ammo === 0 ? RULES.crateEveryMsWhenEmpty : min + this.random() * (max - min);
    p.nextCrateAt = this.now() + wait;
  }

  // ---- talking to phones ----

  #broadcast(msg) {
    for (const p of this.players) p.send(msg);
  }

  /** Sends the full picture to one player, or to everybody. */
  sync(only) {
    const shared = {
      t: 'state',
      code: this.code,
      phase: this.phase,
      practice: this.practice,
      host: this.hostId,
      winner: this.winnerId,
      startsIn: this.phase === 'countdown' ? Math.max(0, this.startsAt - this.now()) : 0,
      scansNeeded: this.scansNeeded(),
      alikes: this.phase === 'lobby' ? this.alikes() : [],
      players: this.players.map((p) => ({
        id: p.id, name: p.name, color: p.color, ready: p.ready, connected: p.connected,
        left: p.left, scanned: p.sigs.length > 0, tint: p.tint, health: p.health,
        alive: p.alive, shots: p.shots, hits: p.hits, outs: p.outs,
      })),
    };
    for (const p of only ? [only] : this.players) {
      const crates = p.crates.map(({ id, yaw, pitch }) => ({ id, yaw, pitch }));
      p.send({ ...shared, you: { id: p.id, ammo: p.ammo, ack: p.ack, crates } });
    }
  }
}

function freshStats() {
  return {
    health: RULES.maxHealth, alive: true, ammo: RULES.startAmmo, shots: 0, hits: 0, outs: 0,
    nextShotAt: 0, nextCrateAt: 0, crates: [], ack: 0,
  };
}

export function cleanName(name) {
  return String(name ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 12);
}
