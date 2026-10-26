import { SqliteStore } from '../src/store/sqlite.js';
const s = new SqliteStore(process.env.FI_DB_PATH || 'data/infuse-prospect.db');
console.log('Applied migrations:', s.migrate().applied.join(', ') || 'none (up to date)');
