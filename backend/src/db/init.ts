import { protectExistingCredentials } from '../services/credentials'
import { deploymentUrls } from '../config/env'
import fs from 'fs'
import path from 'path'
import { pool, queryOne } from './pool'

const DEFAULT_COUNTRIES = [
  { code: 'ZA', name: 'South Africa', phonecode: 27 },
  { code: 'US', name: 'United States', phonecode: 1 },
  { code: 'GB', name: 'United Kingdom', phonecode: 44 },
  { code: 'AU', name: 'Australia', phonecode: 61 },
  { code: 'CA', name: 'Canada', phonecode: 1 },
]

const DEFAULT_CURRENCIES = [
  {
    name: 'South African Rand',
    code: 'ZAR',
    symbol: 'R',
    precision: 2,
    thousand_separator: ',',
    decimal_separator: '.',
    swap_currency_symbol: false,
    exchange_rate: 1,
  },
  {
    name: 'US Dollar',
    code: 'USD',
    symbol: '$',
    precision: 2,
    thousand_separator: ',',
    decimal_separator: '.',
    swap_currency_symbol: false,
    exchange_rate: 1,
  },
  {
    name: 'Euro',
    code: 'EUR',
    symbol: '€',
    precision: 2,
    thousand_separator: '.',
    decimal_separator: ',',
    swap_currency_symbol: false,
    exchange_rate: 1,
  },
  {
    name: 'British Pound',
    code: 'GBP',
    symbol: '£',
    precision: 2,
    thousand_separator: ',',
    decimal_separator: '.',
    swap_currency_symbol: false,
    exchange_rate: 1,
  },
]

export async function initDatabase(): Promise<void> {
  const schemaPath = path.join(__dirname, 'schema.sql')
  const sql = fs.readFileSync(schemaPath, 'utf8')
  await pool.query(sql)
  await protectExistingCredentials()

  // Additive migrations for existing deployments
  const migrations = [
    `ALTER TABLE invoices ADD COLUMN IF NOT EXISTS project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL`,
    `ALTER TABLE invoices ADD COLUMN IF NOT EXISTS colab_project_slug VARCHAR(160)`,
    `ALTER TABLE invoices ADD COLUMN IF NOT EXISTS colab_project_name VARCHAR(255)`,
    `ALTER TABLE estimates ADD COLUMN IF NOT EXISTS colab_project_slug VARCHAR(160)`,
    `ALTER TABLE estimates ADD COLUMN IF NOT EXISTS colab_project_name VARCHAR(255)`,
    `CREATE INDEX IF NOT EXISTS idx_invoices_colab_slug ON invoices(company_id, colab_project_slug)`,
    `CREATE INDEX IF NOT EXISTS idx_invoices_project_id ON invoices(company_id, project_id)`,
    `CREATE INDEX IF NOT EXISTS idx_estimates_colab_slug ON estimates(company_id, colab_project_slug)`,
    `CREATE INDEX IF NOT EXISTS idx_doc_attachments_doc ON document_attachments(company_id, document_type, document_id)`,
  ]
  for (const stmt of migrations) {
    await pool.query(stmt)
  }

  // Run versioned SQL migrations in src/db/migrations/ (idempotent & tracked)
  await pool.query(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       name TEXT PRIMARY KEY,
       applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
     )`
  )
  const candidateDirs = [
    path.join(__dirname, 'migrations'),
    path.resolve(__dirname, '../../src/db/migrations'),
  ]
  const migrationsDir = candidateDirs.find((dir) => fs.existsSync(dir))
  if (!migrationsDir) {
    throw new Error('Database migrations directory not found')
  }
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
  for (const file of files) {
    const existing = await queryOne<{ name: string }>(
      'SELECT name FROM schema_migrations WHERE name = $1',
      [file]
    )
    if (!existing) {
      const migrationSql = fs.readFileSync(path.join(migrationsDir, file), 'utf8')
      await pool.query(migrationSql)
      await pool.query(
        'INSERT INTO schema_migrations (name) VALUES ($1) ON CONFLICT (name) DO NOTHING',
        [file]
      )
    }
  }

  // Seed minimal defaults if empty (full dataset is populated by migration script)
  const countryCount = await queryOne<{ cnt: number }>('SELECT COUNT(*)::int AS cnt FROM countries')
  if (!countryCount || countryCount.cnt === 0) {
    for (const c of DEFAULT_COUNTRIES) {
      await pool.query(
        'INSERT INTO countries (code, name, phonecode) VALUES ($1, $2, $3)',
        [c.code, c.name, c.phonecode]
      )
    }
  }

  const currencyCount = await queryOne<{ cnt: number }>('SELECT COUNT(*)::int AS cnt FROM currencies')
  if (!currencyCount || currencyCount.cnt === 0) {
    for (const cur of DEFAULT_CURRENCIES) {
      await pool.query(
        `INSERT INTO currencies (name, code, symbol, precision, thousand_separator, decimal_separator, swap_currency_symbol, exchange_rate, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW(),NOW())`,
        [
          cur.name,
          cur.code,
          cur.symbol,
          cur.precision,
          cur.thousand_separator,
          cur.decimal_separator,
          cur.swap_currency_symbol,
          cur.exchange_rate,
        ]
      )
    }
  }

  // Ensure default global settings exist
  const defaults = [
    ['version', '6.0.6'],
    ['profile_complete', 'COMPLETED'],
    ['admin_page_title', 'Hookitup Solutions'],
    ['copyright_text', 'Copyright © Hookitup Solutions'],
  ]
  for (const [option, value] of defaults) {
    await pool.query(
      `INSERT INTO settings (option, value, created_at, updated_at)
       VALUES ($1, $2, NOW(), NOW())
       ON CONFLICT (option) DO NOTHING`,
      [option, value]
    )
  }

  // Only these installation-owned URL options are managed by the environment.
  const entries = Object.entries(deploymentUrls)
  const values = entries.map((_, i) => `(CAST($${2 * i + 1} AS text), CAST($${2 * i + 2} AS text))`).join(', ')
  await pool.query(
    `WITH incoming(option, value) AS (VALUES ${values})
     INSERT INTO settings (option, value, created_at, updated_at)
     SELECT i.option, i.value, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP FROM incoming i
     LEFT JOIN settings s ON s.option = i.option
     WHERE s.value IS DISTINCT FROM i.value
     ORDER BY i.option
     ON CONFLICT (option) DO UPDATE SET value = EXCLUDED.value, updated_at = CURRENT_TIMESTAMP
     WHERE settings.value IS DISTINCT FROM EXCLUDED.value`,
    entries.flat()
  )

  console.log('[DB] PostgreSQL schema initialized successfully')
}
