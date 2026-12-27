import { pool } from '../db/pool'

export async function getCustomFieldValues(
  modelType: string,
  modelId: number,
  companyId: number
) {
  const res = await pool.query<any>(
    `SELECT cfv.*, cf.name, cf.slug, cf.label, cf.type AS field_type, cf.is_required, cf.options
     FROM custom_field_values cfv
     JOIN custom_fields cf ON cf.id = cfv.custom_field_id
     WHERE cfv.custom_field_valuable_type = $1
       AND cfv.custom_field_valuable_id = $2
       AND cfv.company_id = $3
     ORDER BY cf."order" ASC, cf.id ASC`,
    [modelType, modelId, companyId]
  )
  return res.rows.map((r) => ({
    ...r,
    defaultAnswer:
      r.string_answer ??
      r.number_answer ??
      r.boolean_answer ??
      r.date_answer ??
      r.time_answer ??
      r.date_time_answer ??
      null,
  }))
}

export async function saveCustomFieldValues(
  modelType: string,
  modelId: number,
  companyId: number,
  customFields: Array<{ id: number; value?: any; type?: string }> | undefined
) {
  if (!Array.isArray(customFields)) return

  for (const cf of customFields) {
    if (!cf || !cf.id) continue
    const fieldDef = await pool.query<any>('SELECT * FROM custom_fields WHERE id = $1 AND company_id=$2', [cf.id,companyId])
    const def = fieldDef.rows[0]
    if (!def) continue

    const type = cf.type || def.type || 'Input'
    const val = cf.value ?? null

    let boolVal: boolean | null = null
    let dateVal: string | null = null
    let timeVal: string | null = null
    let strVal: string | null = null
    let numVal: number | null = null
    let dtVal: string | null = null

    if (type === 'Switch') boolVal = Boolean(val)
    else if (type === 'Number') numVal = val !== null && val !== '' ? Number(val) : null
    else if (type === 'Date') dateVal = val || null
    else if (type === 'Time') timeVal = val || null
    else if (type === 'DateTime') dtVal = val || null
    else strVal = val !== null && val !== undefined ? String(val) : null

    const existing = await pool.query<{ id: number }>(
      `SELECT id FROM custom_field_values
       WHERE custom_field_valuable_type = $1 AND custom_field_valuable_id = $2 AND custom_field_id = $3`,
      [modelType, modelId, cf.id]
    )

    if (existing.rows[0]) {
      await pool.query(
        `UPDATE custom_field_values
         SET boolean_answer=$1, date_answer=$2, time_answer=$3, string_answer=$4, number_answer=$5, date_time_answer=$6, updated_at=NOW()
         WHERE id=$7`,
        [boolVal, dateVal, timeVal, strVal, numVal, dtVal, existing.rows[0].id]
      )
    } else {
      await pool.query(
        `INSERT INTO custom_field_values
         (custom_field_valuable_type, custom_field_valuable_id, type, boolean_answer, date_answer, time_answer, string_answer, number_answer, date_time_answer, custom_field_id, company_id, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW(),NOW())`,
        [modelType, modelId, type, boolVal, dateVal, timeVal, strVal, numVal, dtVal, cf.id, companyId]
      )
    }
  }
}
