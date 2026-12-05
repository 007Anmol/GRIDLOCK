import pg from 'pg';

export function createDatabase(connectionString: string) {
  return new pg.Pool({ connectionString, connectionTimeoutMillis: 4000, statement_timeout: 4000, idleTimeoutMillis: 10000, max: 4 });
}

export async function pingDatabase(pool: pg.Pool): Promise<boolean> {
  try {
    const result = await pool.query<{ value: number }>('SELECT 1 AS value');
    return result.rows[0]?.value === 1;
  } catch {
    return false;
  }
}
