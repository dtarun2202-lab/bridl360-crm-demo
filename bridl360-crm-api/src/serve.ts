/**
 * Runs the API and the background worker in one process, for small hosts where a
 * separate always-on worker would cost extra (e.g. one Render web service).
 * Bigger setups run `npm start` and `npm run start:worker` as separate processes.
 */
import { bootstrap } from './main.js';

await bootstrap();
await import('./worker.js');
