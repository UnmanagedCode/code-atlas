// A fake parser worker that hangs for good once it is sent the source "hang", as a stuck Mermaid parse blocks its thread:
// it answers nothing after that. Any other source is answered ok. The state is per worker instance, so a replacement
// worker answers again.
import { parentPort } from 'node:worker_threads';

let hung = false;
parentPort.on('message', ({ id, source }) => {
  if (source === 'hang') hung = true;
  if (hung) return;
  setTimeout(() => parentPort.postMessage({ id, ok: true }), 30);
});
