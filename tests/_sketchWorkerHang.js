// A fake parser worker that never answers: stands in for a Mermaid parse that hangs.
import { parentPort } from 'node:worker_threads';

parentPort.on('message', () => {});
