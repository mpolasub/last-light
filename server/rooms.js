import { randomInt } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { Room } from './room.js';

// Everything live about the game. Rooms exist only in this process's memory,
// so whatever hosts it must run a single instance.

const rooms = new Map();
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O, they read as 1 and 0
const MAX_ROOMS = 2000;
// A forgotten tab must not keep a metered host awake. The page reconnects when touched.
const IDLE_MS = Number(process.env.IDLE_MS) || 10 * 60_000;

function newCode() {
  for (;;) {
    const code = Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
    if (!rooms.has(code)) return code;
  }
}

/** Answers the game's WebSocket at /ws on the given HTTP server. */
export function attachRooms(server) {
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });

  wss.on('connection', (ws) => {
    let room = null, player = null, badJoins = 0;
    ws.isAlive = true;
    ws.lastMessage = Date.now();
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('error', () => {});

    const send = (msg) => {
      if (msg.t === 'kicked') { room = null; player = null; }
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
    };
    const fail = (message) => send({ t: 'error', message });
    const leave = () => {
      if (player) room.remove(player);
      room = null; player = null;
    };
    const enter = (r, msg) => {
      const result = r.add({ name: msg.name, device: str(msg.device), send() {} });
      if (result.error) return fail(result.error);
      room = r; player = result.player;
      player.send = send;
      send({ t: 'welcome', id: player.id, token: player.token, code: r.code });
      r.sync(player);
    };

    const handlers = {
      create(msg) {
        if (rooms.size >= MAX_ROOMS) return fail('The server is full right now. Try again in a minute.');
        leave();
        const r = new Room(newCode(), { practice: !!msg.practice });
        rooms.set(r.code, r);
        enter(r, msg);
      },
      join(msg) {
        const r = rooms.get(str(msg.code).toUpperCase());
        if (!r || r.practice) {
          if (++badJoins > 15) return ws.close(); // slow down anyone guessing codes
          return fail('No room with that code. Check the letters with the host.');
        }
        leave();
        enter(r, msg);
      },
      rejoin(msg) {
        const r = rooms.get(str(msg.code).toUpperCase());
        const p = r?.rejoin(str(msg.token), send);
        if (!p) return send({ t: 'gone' });
        room = r; player = p;
      },
      leave,
      ready: (msg) => player && room.setReady(player, msg.ready),
      scan: (msg) => player && room.scan(player, msg.id, msg.sig, msg.tint),
      kick: (msg) => player && room.kick(player, msg.id),
      shoot: (msg) => player && room.shoot(player, msg),
      again: () => player && room.playAgain(player),
    };

    ws.on('message', (data) => {
      ws.lastMessage = Date.now();
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      if (msg && typeof msg.t === 'string' && Object.hasOwn(handlers, msg.t)) handlers[msg.t](msg);
    });
    // If the phone already came back on a newer socket, `send` has been replaced
    // and this late close must not mark it as gone.
    ws.on('close', () => { if (player?.send === send) room.disconnected(player); });
  });

  setInterval(() => {
    for (const [code, room] of rooms) {
      room.tick();
      if (room.empty) rooms.delete(code);
    }
  }, 200);

  setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) { ws.terminate(); continue; }
      if (Date.now() - ws.lastMessage > IDLE_MS) { ws.close(4000, 'idle'); continue; }
      ws.isAlive = false;
      ws.ping();
    }
  }, Math.min(10_000, IDLE_MS));
}

function str(v) { return typeof v === 'string' ? v.slice(0, 64) : ''; }
