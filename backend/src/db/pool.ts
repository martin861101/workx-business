import { Pool, PoolClient, QueryResult, QueryResultRow, types } from 'pg'

// Parse PostgreSQL BIGINT (OID 20) as JS Number (all Crater monetary values are minor-unit integers well within MAX_SAFE_INTEGER)
types.setTypeParser(20, (val: string) => (val === null ? null : parseInt(val, 10)))
// Parse PostgreSQL NUMERIC/DECIMAL (OID 1700) as JS Number
types.setTypeParser(1700, (val: string) => (val === null ? null : parseFloat(val)))

import { env } from '../config/env'

export const pool = new Pool({
  connectionString: env.databaseUrl,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
})

pool.on('error', (err) => {
  console.error('[DB] Unexpected idle client error:', err)
})

export async function query<T extends QueryResultRow = any>(
  text: string,
  params?: any[]
): Promise<QueryResult<T>> {
  return pool.query<T>(text, params)
}

export async function queryOne<T extends QueryResultRow = any>(
  text: string,
  params?: any[]
): Promise<T | null> {
  const res = await pool.query<T>(text, params)
  return res.rows[0] ?? null
}

export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

export async function waitForDatabase(retries = 15, delayMs = 2000): Promise<void> {
  for (let i = 1; i <= retries; i++) {
    try {
      await pool.query('SELECT 1')
      return
    } catch (err) {
      if (i === retries) throw err
      console.log(`[DB] Waiting for PostgreSQL (${i}/${retries})...`)
      await new Promise((r) => setTimeout(r, delayMs))
    }
  }
}
