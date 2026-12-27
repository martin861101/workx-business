import type { PoolClient } from 'pg'
import { pool, queryOne, withTransaction } from '../db/pool'
import type { AuthRequest } from '../middleware/auth'
import { encryptJson, decryptJson } from '../utils/crypto'

export function audit(req: AuthRequest, action:string, details:object, db: Pick<PoolClient,'query'> = pool) {
  return db.query('INSERT INTO audit_events(company_id,actor_id,action,details) VALUES($1,$2,$3,$4)',
    [req.companyId,req.user!.id,action,details])
}

export const sensitive = /pass(word|phrase)?|secret|token|api[_-]?key|private[_-]?key|smtp|credential|bearer|app[_-]?key/i

export async function credential(companyId:number, name:string) {
  const row = await queryOne('SELECT ciphertext FROM company_credentials WHERE company_id=$1 AND name=$2',[companyId,name])
  return row ? decryptJson<string>(row.ciphertext) : null
}

export async function credentialJson<T = any>(companyId: number, name: string): Promise<T | null> {
  const row = await queryOne<{ ciphertext: string }>(
    'SELECT ciphertext FROM company_credentials WHERE company_id=$1 AND name=$2',
    [companyId, name]
  )
  return row ? decryptJson<T>(row.ciphertext) : null
}

export async function setCredential(
  companyId: number,
  name: string,
  value: unknown,
  db: Pick<PoolClient, 'query'> = pool
): Promise<void> {
  await db.query(
    `INSERT INTO company_credentials(company_id, name, ciphertext, updated_at)
     VALUES($1, $2, $3, NOW())
     ON CONFLICT(company_id, name)
     DO UPDATE SET ciphertext = EXCLUDED.ciphertext, updated_at = NOW()`,
    [companyId, name, encryptJson(value)]
  )
}

export async function deleteCredential(
  companyId: number,
  name: string,
  db: Pick<PoolClient, 'query'> = pool
): Promise<void> {
  await db.query(
    'DELETE FROM company_credentials WHERE company_id=$1 AND name=$2',
    [companyId, name]
  )
}

export async function credentialStatus(
  companyId: number,
  names: string[]
): Promise<Record<string, { configured: boolean; updated_at: string | null }>> {
  const out: Record<string, { configured: boolean; updated_at: string | null }> = {}
  for (const name of names) {
    out[name] = { configured: false, updated_at: null }
  }
  if (names.length === 0) return out
  const rows = await pool.query<{ name: string; updated_at: string }>(
    'SELECT name, updated_at FROM company_credentials WHERE company_id=$1 AND name = ANY($2::text[])',
    [companyId, names]
  )
  for (const r of rows.rows) {
    out[r.name] = { configured: true, updated_at: r.updated_at || null }
  }
  return out
}

export async function protectExistingCredentials() {
  await withTransaction(async client => {
    for (const [table,column] of [['webhooks','secret'],['exchange_rate_providers','key']]) {
      const rows = await client.query(`SELECT id,${column} AS value FROM ${table} WHERE ${column}<>'' AND ${column} NOT LIKE 'gcm:%' FOR UPDATE`)
      for (const row of rows.rows) {
        await client.query(`UPDATE ${table} SET ${column}=$1 WHERE id=$2`,['gcm:'+encryptJson(row.value),row.id])
      }
    }
    for (const [table,column] of [['file_disks','credentials'],['exchange_rate_providers','driver_config']]) {
      const rows=await client.query(`SELECT id,${column} AS value FROM ${table} WHERE ${column} IS NOT NULL
        AND ${column}<>'{}'::jsonb AND NOT (${column} ? 'encrypted_v1') FOR UPDATE`)
      for (const row of rows.rows) await client.query(`UPDATE ${table} SET ${column}=$1 WHERE id=$2`,
        [{encrypted_v1:encryptJson(row.value)},row.id])
    }
    for (const table of ['company_settings','settings']) {
      const rows = await client.query(`SELECT * FROM ${table} WHERE option ~* $1 FOR UPDATE`,[sensitive.source])
      for (const row of rows.rows) {
        // Retain unmapped legacy values encrypted, without guessing their company.
        if (!row.value || row.value.startsWith('gcm:')) continue
        await client.query(`UPDATE ${table} SET value=$1 WHERE id=$2`,['gcm:'+encryptJson(row.value),row.id])
      }
    }
  })
}
