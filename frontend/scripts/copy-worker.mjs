import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const sourceCandidates = [
  path.join(rootDir, 'node_modules', '@zama-fhe', 'sdk', 'dist', 'esm', 'encrypt.worker.js'),
  path.resolve(rootDir, '..', 'node_modules', '@zama-fhe', 'sdk', 'dist', 'esm', 'encrypt.worker.js'),
];

const source = sourceCandidates.find((candidate) => fs.existsSync(candidate));
if (!source) {
  console.warn('[copy-worker] Could not locate @zama-fhe/sdk encrypt.worker.js yet. Skipping.');
  process.exit(0);
}

const publicDir = path.join(rootDir, 'public');
const target = path.join(publicDir, 'encrypt.worker.js');
fs.mkdirSync(publicDir, { recursive: true });
fs.copyFileSync(source, target);
console.log(`[copy-worker] Copied encrypt.worker.js to public/encrypt.worker.js`);
