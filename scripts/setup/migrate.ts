import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { loadConfig } from '../../apps/api/src/config.js';
import { createDatabase } from '../../apps/api/src/db.js';

const config = loadConfig();
if (!config.DATABASE_URL) {
  console.error('BLOCKED: DATABASE_URL is not configured.');
  process.exit(2);
}
if (config.NODE_ENV === 'production' || !process.argv.includes('--apply-development')) {
  console.error('Use --apply-development with an authorized development database.');
  process.exit(2);
}
const directory = new URL('../../database/migrations/', import.meta.url);
const pool = createDatabase(config.DATABASE_URL);
try {
  const connection = await pool.connect();
  try {
    await connection.query('BEGIN');
    await connection.query('SELECT pg_advisory_xact_lock(4762449)');
    await connection.query('CREATE SCHEMA IF NOT EXISTS gridlock');
    await connection.query('CREATE TABLE IF NOT EXISTS gridlock.schema_migrations (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
    for (const name of (await readdir(directory)).filter(name => /^\d+_[a-z0-9_]+\.sql$/.test(name)).sort()) {
      const sql = await readFile(new URL(name, directory), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      const stored = await connection.query<{ checksum: string }>('SELECT checksum FROM gridlock.schema_migrations WHERE name = $1', [name]);
      if (stored.rows[0]) {
        if (stored.rows[0].checksum !== checksum) throw new Error('Applied migration checksum mismatch');
        continue;
      }
      await connection.query(sql);
      await connection.query('INSERT INTO gridlock.schema_migrations(name, checksum) VALUES ($1, $2)', [name, checksum]);
    }
    await connection.query('COMMIT');
    console.log('PASS: Development migrations verified and applied.');
  } catch (error) {
    await connection.query('ROLLBACK');
    throw error;
  } finally {
    connection.release();
  }
} catch {
  console.error('FAIL: Migration failed. Check development database permissions, connectivity and migration checksums.');
  process.exitCode = 1;
} finally {
  await pool.end();
}
