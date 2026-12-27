import { Router, Response } from 'express'
import { pool, queryOne } from '../db/pool'
import { AuthRequest } from '../middleware/auth'

export const itemsRouter = Router()

itemsRouter.get('/items', async (req: AuthRequest, res: Response) => {
  const companyId = req.companyId!
  const search = String(req.query.search || '').trim()
  const params: any[] = [companyId]
  let where = 'i.company_id = $1'
  if (search) {
    params.push(`%${search}%`)
    where += ` AND (i.name ILIKE $2 OR i.description ILIKE $2)`
  }
  const rows = await pool.query(
    `SELECT i.*, u.name AS unit_name
     FROM items i
     LEFT JOIN units u ON u.id = i.unit_id
     WHERE ${where}
     ORDER BY i.id DESC`,
    params
  )
  res.json({ data: rows.rows })
})

itemsRouter.get('/items/:id', async (req: AuthRequest, res: Response) => {
  const id = parseInt(String(req.params.id), 10)
  const item = await queryOne(
    `SELECT i.*, u.name AS unit_name FROM items i LEFT JOIN units u ON u.id = i.unit_id
     WHERE i.id = $1 AND i.company_id = $2`,
    [id, req.companyId]
  )
  if (!item) {
    res.status(404).json({ message: 'Item not found' })
    return
  }
  const taxes = await pool.query('SELECT * FROM taxes WHERE item_id = $1', [id])
  res.json({ data: { ...item, taxes: taxes.rows } })
})

itemsRouter.post('/items', async (req: AuthRequest, res: Response) => {
  const b = req.body || {}
  if (!b.name) {
    res.status(422).json({ message: 'Item name is required.' })
    return
  }
  const inserted = await queryOne<any>(
    `INSERT INTO items (name, description, price, company_id, unit_id, creator_id, currency_id, tax_per_item, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW(),NOW()) RETURNING *`,
    [
      b.name,
      b.description || null,
      Math.round(Number(b.price || 0)),
      req.companyId,
      b.unit_id || null,
      req.user!.id,
      b.currency_id || 4,
      Boolean(b.tax_per_item),
    ]
  )
  if (Array.isArray(b.taxes) && inserted) {
    for (const t of b.taxes) {
      await pool.query(
        `INSERT INTO taxes (tax_type_id, item_id, company_id, name, amount, percent, compound_tax, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,NOW(),NOW())`,
        [t.tax_type_id, inserted.id, req.companyId, t.name, 0, t.percent, t.compound_tax || 0]
      )
    }
  }
  res.status(201).json({ data: inserted })
})

itemsRouter.put('/items/:id', async (req: AuthRequest, res: Response) => {
  const id = parseInt(String(req.params.id), 10)
  const b = req.body || {}
  const updated = await queryOne<any>(
    `UPDATE items SET name=$1, description=$2, price=$3, unit_id=$4, currency_id=$5, tax_per_item=$6, updated_at=NOW()
     WHERE id=$7 AND company_id=$8 RETURNING *`,
    [
      b.name,
      b.description || null,
      Math.round(Number(b.price || 0)),
      b.unit_id || null,
      b.currency_id || 4,
      Boolean(b.tax_per_item),
      id,
      req.companyId,
    ]
  )
  if (!updated) {
    res.status(404).json({ message: 'Item not found' })
    return
  }
  if (Array.isArray(b.taxes)) {
    await pool.query('DELETE FROM taxes WHERE item_id = $1', [id])
    for (const t of b.taxes) {
      await pool.query(
        `INSERT INTO taxes (tax_type_id, item_id, company_id, name, amount, percent, compound_tax, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,NOW(),NOW())`,
        [t.tax_type_id, id, req.companyId, t.name, 0, t.percent, t.compound_tax || 0]
      )
    }
  }
  res.json({ data: updated })
})

itemsRouter.post('/items/delete', async (req: AuthRequest, res: Response) => {
  const ids: number[] = Array.isArray(req.body?.ids) ? req.body.ids : []
  if (ids.length > 0) {
    await pool.query('DELETE FROM items WHERE id = ANY($1::int[]) AND company_id = $2', [
      ids,
      req.companyId,
    ])
  }
  res.json({ success: true })
})

itemsRouter.delete('/items/:id', async (req: AuthRequest, res: Response) => {
  await pool.query('DELETE FROM items WHERE id = $1 AND company_id = $2', [
    parseInt(String(req.params.id), 10),
    req.companyId,
  ])
  res.json({ success: true })
})

// Units
itemsRouter.get('/units', async (req: AuthRequest, res: Response) => {
  const rows = await pool.query('SELECT * FROM units WHERE company_id = $1 ORDER BY name ASC', [
    req.companyId,
  ])
  res.json({ data: rows.rows })
})

itemsRouter.post('/units', async (req: AuthRequest, res: Response) => {
  const row = await queryOne(
    'INSERT INTO units (name, company_id, created_at, updated_at) VALUES ($1,$2,NOW(),NOW()) RETURNING *',
    [req.body?.name, req.companyId]
  )
  res.status(201).json({ data: row })
})

itemsRouter.put('/units/:id', async (req: AuthRequest, res: Response) => {
  const row = await queryOne(
    'UPDATE units SET name=$1, updated_at=NOW() WHERE id=$2 AND company_id=$3 RETURNING *',
    [req.body?.name, parseInt(String(req.params.id), 10), req.companyId]
  )
  res.json({ data: row })
})

itemsRouter.delete('/units/:id', async (req: AuthRequest, res: Response) => {
  await pool.query('DELETE FROM units WHERE id = $1 AND company_id = $2', [
    parseInt(String(req.params.id), 10),
    req.companyId,
  ])
  res.json({ success: true })
})
