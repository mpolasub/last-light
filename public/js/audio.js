// All sounds are synthesised, so there is nothing to download.
let ctx = null, noise = null, out = null;

/** Phones stay silent until audio is started from a tap. */
export function unlockAudio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  if (!ctx) {
    ctx = new AC();
    out = ctx.createDynamicsCompressor();
    out.connect(ctx.destination);
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
}

function envelope(g, t, attack, len, gain) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
}
function tone({ type = 'sine', from, to = from, at = 0, len, gain = 0.2, attack = 0.002 }) {
  if (ctx?.state !== 'running') return;
  const t = ctx.currentTime + at, o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(from, t);
  o.frequency.exponentialRampToValueAtTime(to, t + len);
  envelope(g, t, attack, len, gain);
  o.connect(g).connect(out);
  o.start(t); o.stop(t + len);
}
function hiss({ filter = 'bandpass', freq, to = freq, at = 0, len, gain = 0.3, q = 0.7 }) {
  if (ctx?.state !== 'running') return;
  const t = ctx.currentTime + at, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = noise;
  f.type = filter; f.Q.value = q;
  f.frequency.setValueAtTime(freq, t);
  f.frequency.exponentialRampToValueAtTime(to, t + len);
  envelope(g, t, 0.001, len, gain);
  s.connect(f).connect(g).connect(out);
  s.start(t, Math.random() * 0.5); s.stop(t + len);
}

export const sound = {
  shot() { // crack, body, then the action cycling
    hiss({ filter: 'lowpass', freq: 5200, to: 500, len: 0.2, gain: 0.7 });
    tone({ from: 150, to: 42, len: 0.17, gain: 0.7 });
    hiss({ freq: 3400, at: 0.075, len: 0.03, gain: 0.14, q: 3 });
  },
  empty() { hiss({ freq: 2600, len: 0.025, gain: 0.3, q: 4 }); },
  hit() { hiss({ freq: 4200, len: 0.035, gain: 0.5, q: 5 }); tone({ from: 1900, len: 0.04, gain: 0.12 }); },
  headshot() { this.hit(); tone({ from: 2600, at: 0.05, len: 0.3, gain: 0.14 }); },
  hurt() { tone({ from: 95, to: 38, len: 0.32, gain: 0.8 }); hiss({ filter: 'lowpass', freq: 700, to: 120, len: 0.25, gain: 0.6 }); },
  pickup() { hiss({ freq: 2200, len: 0.03, gain: 0.3, q: 3 }); hiss({ freq: 1500, at: 0.11, len: 0.04, gain: 0.35, q: 3 }); tone({ from: 660, at: 0.11, len: 0.22, gain: 0.08 }); },
  beep() { tone({ from: 440, len: 0.12, gain: 0.14 }); },
  go() { tone({ from: 110, len: 1.1, gain: 0.35, attack: 0.02 }); tone({ from: 880, len: 0.45, gain: 0.1 }); },
  out() { tone({ from: 130, to: 49, len: 1.3, gain: 0.5, attack: 0.03 }); tone({ from: 196, to: 98, len: 1.1, gain: 0.14, attack: 0.05 }); },
  win() { [110, 165, 220, 277].forEach((f, i) => tone({ from: f, at: i * 0.09, len: 2.2, gain: 0.16, attack: 0.25 })); },
};
