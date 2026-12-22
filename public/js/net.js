// Connection to the room server. Reconnects by itself and reclaims our place.
const SEAT = 'last-light-seat';

export class Net extends EventTarget {
  constructor() {
    super();
    this.seat = JSON.parse(sessionStorage.getItem(SEAT) ?? 'null');
    this.queue = [];
    this.retry = 0;
    this.#open();
    addEventListener('online', () => this.#hurry());
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.#hurry(); });
    addEventListener('pointerdown', () => { if (this.asleep) this.#open(); }, true);
  }

  #open() {
    clearTimeout(this.timer);
    this.timer = null;
    this.asleep = false;
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      if (this.seat) ws.send(JSON.stringify({ t: 'rejoin', ...this.seat }));
      for (const m of this.queue.splice(0)) ws.send(m);
      this.#emit('online', true);
    };
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.t === 'welcome') this.#keepSeat({ code: msg.code, token: msg.token });
      if (msg.t === 'gone' || msg.t === 'kicked') this.#keepSeat(null);
      this.#emit(msg.t, msg);
    };
    ws.onclose = ({ code }) => {
      if (this.ws !== ws) return;
      // Closed for being idle: stay away until someone touches the page.
      if (code === 4000) { this.asleep = true; this.#emit('online', !this.seat); return; }
      this.#emit('online', false);
      this.timer = setTimeout(() => this.#open(), Math.min(4000, 300 * 2 ** this.retry++));
    };
  }

  #hurry() { if (this.timer || this.asleep) this.#open(); }
  #emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  #keepSeat(seat) {
    this.seat = seat;
    if (seat) sessionStorage.setItem(SEAT, JSON.stringify(seat));
    else sessionStorage.removeItem(SEAT);
  }

  on(type, fn) { this.addEventListener(type, (e) => fn(e.detail)); }

  send(t, data) {
    const msg = JSON.stringify({ t, ...data });
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(msg);
    // Joining can wait for the connection; a shot from 5 seconds ago cannot.
    else if (t === 'create' || t === 'join') this.queue = [msg];
  }

  leave() {
    this.send('leave');
    this.#keepSeat(null);
  }
}
