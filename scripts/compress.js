// Compresses the large files ahead of time, so a small host does not have to
// do it on the first visit. Optional: the server compresses anything missing.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const VISION = 'node_modules/@mediapipe/tasks-vision';
const FILES = [
  'node_modules/three/build/three.module.js',
  'node_modules/three/build/three.core.js',
  `${VISION}/vision_bundle.mjs`,
  `${VISION}/wasm/vision_wasm_module_internal.js`,
  `${VISION}/wasm/vision_wasm_module_internal.wasm`,
  `${VISION}/wasm/vision_wasm_internal.js`,
  `${VISION}/wasm/vision_wasm_internal.wasm`,
];

for (const file of FILES) {
  const out = path.join(root, '.gz', `${file}.gz`);
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, gzipSync(await readFile(path.join(root, file)), { level: 9 }));
}
console.log(`Compressed ${FILES.length} files into .gz/`);
