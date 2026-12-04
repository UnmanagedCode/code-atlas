// A fake parser worker that reports the parser itself failing.
import { parentPort } from 'node:worker_threads';

parentPort.on('message', ({ id }) => parentPort.postMessage({ id, crash: 'parser blew up' }));
