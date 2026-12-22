import test from 'node:test';
import assert from 'node:assert/strict';
import { bodyZone, pickTarget, shirtRect } from '../shared/aim.js';

const S = 320;
const standing = { x: 130, y: 60, w: 60, h: 180 }; // whole body in frame, centred on x=160

test('crosshair on head, chest and legs', () => {
  assert.equal(bodyZone(standing, 160, 70, S), 'head');
  assert.equal(bodyZone(standing, 160, 130, S), 'body');
  assert.equal(bodyZone(standing, 160, 220, S), 'body');
});
test('the empty corners of the box are misses', () => {
  assert.equal(bodyZone(standing, 186, 66, S), null, 'beside the head');
  assert.equal(bodyZone(standing, 189, 230, S), null, 'beside the shins');
  assert.equal(bodyZone(standing, 210, 130, S), null, 'outside');
  assert.equal(bodyZone(standing, 160, 45, S), null, 'above');
});
test('up close, a torso filling the frame is all body', () => {
  assert.equal(bodyZone({ x: 20, y: 0, w: 280, h: 320 }, 160, 20, S), 'body');
  assert.equal(bodyZone({ x: 20, y: 0, w: 280, h: 320 }, 160, 315, S), 'body');
});
test('the nearer of two overlapping people is hit', () => {
  const far = { x: 145, y: 100, w: 30, h: 90 };
  assert.equal(pickTarget([far, standing], 160, 130, S).box, standing);
  assert.equal(pickTarget([], 160, 130, S), null);
});
test('shirt patch stays on the chest and inside the frame', () => {
  const r = shirtRect(standing, S);
  assert.ok(r.y > 60 + 25 && r.y + r.h < 60 + 108);
  assert.ok(r.x > 140 && r.x + r.w < 180);
  const c = shirtRect({ x: -20, y: -10, w: 400, h: 400 }, S);
  assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= S && c.y + c.h <= S);
});
test('outstretched arms do not widen the target', () => {
  const armsOut = { x: 70, y: 60, w: 180, h: 180 };
  assert.equal(bodyZone(armsOut, 160, 130, S), 'body');
  assert.equal(bodyZone(armsOut, 160, 80, S), 'head');
  assert.equal(bodyZone(armsOut, 210, 150, S), null, 'under the arm');
});
test('with feet out of frame and arms out, the upper chest is body, not head', () => {
  const box = { x: 10, y: 104, w: 300, h: 216 }; // measured from a real photo
  assert.equal(bodyZone(box, 160, 160, S), 'body');
  assert.equal(bodyZone(box, 160, 125, S), 'head');
  assert.equal(bodyZone(box, 236, 160, S), null, 'under the arm');
});
