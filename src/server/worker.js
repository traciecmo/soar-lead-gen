// Standalone background worker (run with FI_INLINE_WORKER=false on the web process).
import { bootstrap, startWorker } from './bootstrap.js';
const { platform } = bootstrap(process.env);
startWorker(platform);
console.log('InfuseOS Prospecting worker running');
