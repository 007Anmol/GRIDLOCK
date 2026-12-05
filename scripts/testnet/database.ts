import { loadConfig } from '../../apps/api/src/config.js';
import { createDatabase, pingDatabase } from '../../apps/api/src/db.js';
import { report } from './results.js';

const { DATABASE_URL } = loadConfig();
if (!DATABASE_URL) {
  report([{ component: 'Database SELECT 1', status: 'BLOCKED', details: 'DATABASE_URL missing', nextAction: 'Set the development PostgreSQL URI in root .env' }]);
} else {
  const pool = createDatabase(DATABASE_URL);
  try {
    const ok = await pingDatabase(pool);
    report([{ component: 'Database SELECT 1', status: ok ? 'PASS' : 'FAIL', details: ok ? 'Received exact integer 1' : 'Connection or query failed; check URI, network and TLS' }]);
  } finally { await pool.end(); }
}
