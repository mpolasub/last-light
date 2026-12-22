// Telling players apart by what they are wearing.
//
// A signature is a small colour histogram of a player's shirt: 12 hue bins for
// colourful pixels and 4 brightness bins for black/grey/white ones. Bins are
// filled softly (a pixel is split between its two nearest bins) so a small
// change in lighting moves the signature a little rather than a lot.

export const HUE_BINS = 12;
export const GREY_BINS = 4;
export const SIG_LENGTH = HUE_BINS + GREY_BINS;

/** @param {Uint8ClampedArray} rgba @returns {{sig:number[], tint:string}|null} */
export function signatureFromPixels(rgba) {
  const sig = new Array(SIG_LENGTH).fill(0);
  const sum = [0, 0, 0];
  let n = 0;
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
    sum[0] += r; sum[1] += g; sum[2] += b; n++;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    const sat = max ? d / max : 0;
    // Colour is unreliable in very dark pixels, so those lean to the grey bins.
    const chroma = clamp01((sat - 0.15) / 0.2) * clamp01((max - 25) / 40);
    if (chroma > 0) {
      let h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      h = (h / 6) * HUE_BINS;
      const lo = Math.floor(h) % HUE_BINS, f = h - Math.floor(h);
      sig[lo] += chroma * (1 - f);
      sig[(lo + 1) % HUE_BINS] += chroma * f;
    }
    if (chroma < 1) {
      const v = (max / 255) * (GREY_BINS - 1);
      const lo = Math.min(Math.floor(v), GREY_BINS - 2), f = v - lo;
      sig[HUE_BINS + lo] += (1 - chroma) * (1 - f);
      sig[HUE_BINS + lo + 1] += (1 - chroma) * f;
    }
  }
  if (!n) return null;
  const tint = '#' + sum.map((c) => Math.round(c / n).toString(16).padStart(2, '0')).join('');
  return { sig: normalise(sig), tint };
}

/** Checks and normalises a signature that came over the network. */
export function cleanSignature(sig) {
  if (!Array.isArray(sig) || sig.length !== SIG_LENGTH) return null;
  if (!sig.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e6)) return null;
  return sig.some((v) => v > 0) ? normalise(sig) : null;
}

/** 1 = same colours, 0 = nothing in common (Bhattacharyya coefficient). */
export function similarity(a, b) {
  let s = 0;
  for (let i = 0; i < SIG_LENGTH; i++) s += Math.sqrt(a[i] * b[i]);
  return Math.min(1, s);
}

/** Best similarity between any of A's scans and any of B's. */
export function bestSimilarity(sigsA, sigsB) {
  let best = 0;
  for (const a of sigsA) for (const b of sigsB) best = Math.max(best, similarity(a, b));
  return best;
}

export function averageSignatures(sigs) {
  return normalise(sigs[0].map((_, i) => sigs.reduce((t, s) => t + s[i], 0)));
}

function normalise(sig) {
  const total = sig.reduce((t, v) => t + v, 0) || 1;
  return sig.map((v) => Math.round((v / total) * 1e4) / 1e4);
}
function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
