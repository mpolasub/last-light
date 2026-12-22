// The body detector itself. Used from a worker where possible, otherwise directly.
import { pickTarget, shirtRect } from '/shared/aim.js';
import { signatureFromPixels } from '/shared/identity.js';

const MODEL = 'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite';
const MIN_SCORE = 0.35;
export const SIZE = 320; // what the model works at

export class VisionCore {
  constructor(canvas) {
    canvas.width = canvas.height = SIZE;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { willReadFrequently: true });
  }

  async load({ cpuOnly, inWorker }) {
    const [{ FilesetResolver, ObjectDetector }, model] = await Promise.all([
      import('/vendor/vision/vision_bundle.mjs'),
      fetch(MODEL).then((r) => { if (!r.ok) throw new Error(`model ${r.status}`); return r.arrayBuffer(); }),
    ]);
    const files = await FilesetResolver.forVisionTasks('/vendor/vision/wasm', inWorker);
    const make = async (delegate) => {
      const detector = await ObjectDetector.createFromOptions(files, {
        baseOptions: { modelAssetBuffer: new Uint8Array(model.slice(0)), delegate },
        runningMode: 'IMAGE',
        categoryAllowlist: ['person'],
        scoreThreshold: MIN_SCORE,
        maxResults: 6,
      });
      detector.detect(this.canvas); // the first look is slow, so get it over with here
      return detector;
    };
    if (cpuOnly) this.detector = await make('CPU');
    else {
      try { this.detector = await make('GPU'); }
      catch { this.detector = await make('CPU'); }
    }
  }

  /**
   * Who is at the centre of this square of the picture?
   * @param {number} turn degrees the player's view is rotated on the screen
   * @returns {{zone:'head'|'body', sig:number[], tint:string}|null}
   */
  look(image, { x, y, side }, turn) {
    const { ctx } = this;
    ctx.save();
    ctx.translate(SIZE / 2, SIZE / 2);
    ctx.rotate((-turn * Math.PI) / 180);
    ctx.drawImage(image, x, y, side, side, -SIZE / 2, -SIZE / 2, SIZE, SIZE);
    ctx.restore();
    const boxes = this.detector.detect(this.canvas).detections
      .map(({ boundingBox: b }) => ({ x: b.originX, y: b.originY, w: b.width, h: b.height }));
    const target = pickTarget(boxes, SIZE / 2, SIZE / 2, SIZE);
    if (!target) return null;
    const r = shirtRect(target.box, SIZE);
    return { zone: target.zone, ...signatureFromPixels(ctx.getImageData(r.x, r.y, r.w, r.h).data) };
  }
}
