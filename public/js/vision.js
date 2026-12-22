// Finds people in the camera picture. Runs entirely on the phone: no picture
// ever leaves it, only a short list of shirt-colour numbers.
//
// Detection happens in a worker so the game keeps drawing smoothly meanwhile.
// Browsers that cannot do that run it on the page instead.
import { SIZE, VisionCore } from './vision-core.js';

export class Vision {
  constructor() {
    this.ready = false;
    this.pending = null; // the look in progress, if any
    this.cost = 0; // ms per look, smoothed
  }

  /** Safe to call repeatedly; a failed load can be retried. */
  load() {
    this.loading ??= this.#load().then(() => { this.ready = true; }, (err) => {
      this.loading = null;
      console.error(err);
      throw new Error('Could not load body detection. Check your connection and try again.');
    });
    return this.loading;
  }

  async #load() {
    const cpuOnly = new URLSearchParams(location.search).has('cpu');
    try {
      this.#startWorker();
      await this.#ask('load', { cpuOnly, inWorker: true });
    } catch (err) {
      console.warn('Detecting on the page instead of a worker:', err.message);
      this.worker?.terminate();
      this.worker = null;
      this.core = new VisionCore(document.createElement('canvas'));
      await this.core.load({ cpuOnly, inWorker: false });
    }
  }

  #startWorker() {
    if (!window.Worker || !window.OffscreenCanvas || !window.createImageBitmap) throw new Error('not supported');
    this.waiting = new Map();
    this.worker = new Worker('/js/vision-worker.js', { type: 'module' });
    this.worker.onmessage = ({ data: { id, result, error } }) => {
      const w = this.waiting.get(id);
      this.waiting.delete(id);
      if (error) w?.reject(new Error(error)); else w?.resolve(result);
    };
    this.worker.onerror = (e) => {
      e.preventDefault();
      for (const w of this.waiting.values()) w.reject(new Error(e.message || 'worker failed'));
      this.waiting.clear();
    };
  }

  #ask(op, args, transfer = []) {
    return new Promise((resolve, reject) => {
      const id = (this.asked = (this.asked ?? 0) + 1);
      this.waiting.set(id, { resolve, reject });
      this.worker.postMessage({ id, op, args }, transfer);
    });
  }

  /** Who is under the crosshair? One look at a time; repeat calls share it. */
  look(camera, zoom, turn) {
    if (!this.ready || !camera.ready) return Promise.resolve(null);
    this.pending ??= this.#look(camera, zoom, turn)
      .catch((err) => { console.error(err); return null; })
      .finally(() => { this.pending = null; });
    return this.pending;
  }

  async #look(camera, zoom, turn) {
    const t0 = performance.now(), crop = camera.crop(zoom);
    let result;
    if (this.worker) {
      const frame = await createImageBitmap(camera.video, Math.round(crop.x), Math.round(crop.y), Math.round(crop.side), Math.round(crop.side), { resizeWidth: SIZE, resizeHeight: SIZE });
      result = await this.#ask('look', { frame, turn }, [frame]);
    } else result = this.core.look(camera.video, crop, turn);
    const ms = performance.now() - t0;
    this.cost = this.cost ? this.cost * 0.8 + ms * 0.2 : ms;
    return result;
  }
}
