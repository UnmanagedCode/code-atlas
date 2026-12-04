// The harness backend: seeds the fixture world in $ATLAS_HARNESS_DIR, then starts the real server on $PORT against the
// fake cc. Spawned by run.mjs through code-playwright's bootServer.
import { start } from '../../server.js';
import { seedWorld } from './seed.mjs';

const dir = process.env.ATLAS_HARNESS_DIR;
if (!dir) throw new Error('ATLAS_HARNESS_DIR is not set');
const world = await seedWorld(dir);
await start({ port: Number(process.env.PORT), ccUrl: world.ccUrl, dataDir: world.dataDir });
