// Turning a "there is a person in this rectangle" box into "is the crosshair on
// their body?". Boxes include empty corners beside the head and legs, so the box
// is carved into head, torso and leg regions that follow a body's outline.

const EDGE = 3; // px from the frame edge that counts as cut off
const PAD = 5; // px of forgiveness, so distant players are not pixel-hunts

/**
 * @param {{x:number,y:number,w:number,h:number}} box in detector pixels
 * @param {number} px crosshair @param {number} py crosshair @param {number} size frame size
 * @returns {'head'|'body'|null}
 */
export function bodyZone(box, px, py, size) {
  const dx = Math.abs(px - (box.x + box.w / 2));
  const dy = py - box.y;
  if (dy < -PAD || dy > box.h + PAD) return null;

  const w = bodyWidth(box, size);
  const headVisible = box.y > EDGE;
  const feetVisible = box.y + box.h < size - EDGE;
  const headH = headVisible ? headHeight(box, size) : 0;

  if (dy < headH) return dx <= w * 0.2 + PAD ? 'head' : null;
  if (feetVisible && dy > box.h * 0.6) return dx <= w * 0.32 + PAD ? 'body' : null;
  return dx <= w * 0.4 + PAD ? 'body' : null;
}

/** The person under the crosshair; the nearest (biggest) one if they overlap. */
export function pickTarget(boxes, px, py, size) {
  let best = null;
  for (const box of boxes) {
    const zone = bodyZone(box, px, py, size);
    if (zone && (!best || box.h > best.box.h)) best = { box, zone };
  }
  return best;
}

/** The patch of shirt to read colour from. */
export function shirtRect(box, size) {
  const w = bodyWidth(box, size), cx = box.x + box.w / 2;
  const top = box.y > EDGE ? box.y + headHeight(box, size) * 1.35 : box.y + box.h * 0.1;
  const x0 = Math.max(0, cx - w * 0.2), x1 = Math.min(size, cx + w * 0.2);
  const y0 = Math.max(0, top), y1 = Math.min(size, top + Math.min(box.h * 0.25, w * 0.7));
  return {
    x: Math.floor(x0), y: Math.floor(y0),
    w: Math.max(2, Math.floor(x1 - x0)), h: Math.max(2, Math.floor(y1 - y0)),
  };
}

// Outstretched arms widen the box a lot; a body is never this wide for its height.
// The less of the body is in frame, the wider it can fairly be.
function bodyWidth(box, size) {
  const headVisible = box.y > EDGE, feetVisible = box.y + box.h < size - EDGE;
  return Math.min(box.w, box.h * (headVisible && feetVisible ? 0.45 : headVisible ? 0.65 : 0.9));
}

// Errs small, so a high chest shot is not mistaken for a headshot.
function headHeight(box, size) {
  return Math.min(Math.max(bodyWidth(box, size) * 0.4, box.h * 0.14), box.h * 0.22);
}
