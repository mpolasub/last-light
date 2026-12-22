import { SIZE, VisionCore } from './vision-core.js';

const core = new VisionCore(new OffscreenCanvas(SIZE, SIZE));

onmessage = async ({ data: { id, op, args } }) => {
  try {
    let result;
    if (op === 'load') result = await core.load(args);
    else {
      result = core.look(args.frame, { x: 0, y: 0, side: args.frame.width }, args.turn);
      args.frame.close();
    }
    postMessage({ id, result });
  } catch (err) {
    postMessage({ id, error: String(err?.message ?? err) });
  }
};
