import fs from 'fs'
import path from 'path'
import multer from 'multer'
import { Router, Response } from 'express'
import { pool, queryOne } from '../db/pool'
import { AuthRequest } from '../middleware/auth'
import { env } from '../config/env'
import { getCustomFieldValues, saveCustomFieldValues } from '../utils/customFields'

const receiptUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
})

export const expensesRouter = Router()

expensesRouter.get('/expenses', async (req: AuthRequest, res: Response) => {
  const companyId = req.companyId!
  const categoryId = req.query.expense_category_id
    ? parseInt(String(req.query.expense_category_id), 10)
    : null
  const search = String(req.query.search || '').trim()

  const params: any[] = [companyId]
  let where = 'e.company_id = $1'
  if (categoryId) {
    params.push(categoryId)
    where += ` AND e.expense_category_id = $${params.length}`
  }
  if (search) {
    params.push(`%${search}%`)
    where += ` AND (ec.name ILIKE $${params.length} OR e.notes ILIKE $${params.length} OR c.name ILIKE $${params.length})`
  }

  const rows = await pool.query(
    `SELECT e.*,
            json_build_object('id', ec.id, 'name', ec.name) AS category,
            CASE WHEN c.id IS NOT NULL THEN json_build_object('id', c.id, 'name', c.name) ELSE NULL END AS customer,
            row_to_json(cur.*) AS currency
     FROM expenses e
     LEFT JOIN expense_categories ec ON ec.id = e.expense_category_id
     LEFT JOIN customers c ON c.id = e.customer_id
     LEFT JOIN currencies cur ON cur.id = COALESCE(e.currency_id, 4)
     WHERE ${where}
     ORDER BY e.expense_date DESC, e.id DESC`,
    params
  )
  res.json({ data: rows.rows })
})

expensesRouter.get('/expenses/:id', async (req: AuthRequest, res: Response) => {
  const id = parseInt(String(req.params.id), 10)
  const exp = await queryOne<any>(
    `SELECT e.*,
            json_build_object('id', ec.id, 'name', ec.name) AS category,
            CASE WHEN c.id IS NOT NULL THEN json_build_object('id', c.id, 'name', c.name) ELSE NULL END AS customer
     FROM expenses e
     LEFT JOIN expense_categories ec ON ec.id = e.expense_category_id
     LEFT JOIN customers c ON c.id = e.customer_id
     WHERE e.id = $1 AND e.company_id = $2`,
    [id, req.companyId]
  )
  if (!exp) {
    res.status(404).json({ message: 'Expense not found' })
    return
  }
  const fields = await getCustomFieldValues('Crater\\Models\\Expense', id, req.companyId!)
  const receipt = await queryOne<{ id: number; file_name: string }>(
    `SELECT id, file_name FROM media WHERE model_type LIKE '%Expense' AND model_id = $1 AND collection_name = 'receipts' ORDER BY id DESC LIMIT 1`,
    [id]
  )
  res.json({
    data: {
      ...exp,
      fields,
      receipt: receipt ? `/api/v1/expenses/${id}/show/receipt?company=${req.companyId}` : null,
    },
  })
})

expensesRouter.post('/expenses', async (req: AuthRequest, res: Response) => {
  const b = req.body || {}
  if (!b.expense_category_id || !b.amount) {
    res.status(422).json({ message: 'Expense category and amount are required.' })
    return
  }
  const amount = Math.round(Number(b.amount))
  const rate = Number(b.exchange_rate || 1)
  const exp = await queryOne<any>(
    `INSERT INTO expenses (
      expense_date, amount, notes, expense_category_id, company_id, creator_id,
      customer_id, exchange_rate, base_amount, currency_id, payment_method_id, created_at, updated_at
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW(),NOW()) RETURNING *`,
    [
      b.expense_date || new Date().toISOString().slice(0, 10),
      amount,
      b.notes || null,
      b.expense_category_id,
      req.companyId,
      req.user!.id,
      b.customer_id || null,
      rate,
      Math.round(amount * rate),
      b.currency_id || 4,
      b.payment_method_id || null,
    ]
  )
  if (exp) await saveCustomFieldValues('Crater\\Models\\Expense', exp.id, req.companyId!, b.customFields)
  res.status(201).json({ data: exp })
})

expensesRouter.put('/expenses/:id', async (req: AuthRequest, res: Response) => {
  const id = parseInt(String(req.params.id), 10)
  const existing = await queryOne<any>(
    'SELECT * FROM expenses WHERE id = $1 AND company_id = $2',
    [id, req.companyId]
  )
  if (!existing) {
    res.status(404).json({ message: 'Expense not found' })
    return
  }
  const b = req.body || {}
  const amount = b.amount !== undefined ? Math.round(Number(b.amount)) : existing.amount
  const rate = Number(b.exchange_rate ?? existing.exchange_rate ?? 1)
  const updated = await queryOne(
    `UPDATE expenses SET
      expense_date=$1, amount=$2, base_amount=$3, notes=$4, expense_category_id=$5,
      customer_id=$6, payment_method_id=$7, updated_at=NOW()
     WHERE id=$8 AND company_id=$9 RETURNING *`,
    [
      b.expense_date ?? existing.expense_date,
      amount,
      Math.round(amount * rate),
      b.notes !== undefined ? b.notes : existing.notes,
      b.expense_category_id ?? existing.expense_category_id,
      b.customer_id !== undefined ? b.customer_id : existing.customer_id,
      b.payment_method_id !== undefined ? b.payment_method_id : existing.payment_method_id,
      id,
      req.companyId,
    ]
  )
  await saveCustomFieldValues('Crater\\Models\\Expense', id, req.companyId!, b.customFields)
  res.json({ data: updated })
})

expensesRouter.post(
  '/expenses/:id/upload/receipts',
  receiptUpload.single('attachment_receipt'),
  async (req: AuthRequest, res: Response) => {
    const id = parseInt(String(req.params.id), 10)
    if (!req.file) {
      res.status(422).json({ message: 'Receipt file required.' })
      return
    }
    const ins = await queryOne<{ id: number }>(
      `INSERT INTO media (model_type, model_id, collection_name, name, file_name, mime_type, disk, size, created_at, updated_at)
       VALUES ('Crater\\Models\\Expense', $1, 'receipts', $2, $3, $4, 'public', $5, NOW(), NOW()) RETURNING id`,
      [id, path.parse(req.file.originalname).name, req.file.originalname, req.file.mimetype, req.file.size]
    )
    if (ins) {
      const dir = path.join(env.storageDir, 'uploads', String(ins.id))
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, req.file.originalname), req.file.buffer)
    }
    res.json({ success: true })
  }
)

expensesRouter.get('/expenses/:id/show/receipt', async (req: AuthRequest, res: Response) => {
  const id = parseInt(String(req.params.id), 10)
  const media = await queryOne<any>(
    `SELECT * FROM media WHERE model_type LIKE '%Expense' AND model_id = $1 AND collection_name = 'receipts' ORDER BY id DESC LIMIT 1`,
    [id]
  )
  if (!media) {
    res.status(404).json({ message: 'No receipt' })
    return
  }
  const filePath = path.join(env.storageDir, 'uploads', String(media.id), media.file_name)
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ message: 'File missing' })
    return
  }
  res.setHeader('Content-Type', media.mime_type || 'application/octet-stream')
  fs.createReadStream(filePath).pipe(res)
})

expensesRouter.post('/expenses/delete', async (req: AuthRequest, res: Response) => {
  const ids: number[] = Array.isArray(req.body?.ids) ? req.body.ids : []
  if (ids.length > 0) {
    await pool.query('DELETE FROM expenses WHERE id = ANY($1::int[]) AND company_id = $2', [
      ids,
      req.companyId,
    ])
  }
  res.json({ success: true })
})

expensesRouter.delete('/expenses/:id', async (req: AuthRequest, res: Response) => {
  await pool.query('DELETE FROM expenses WHERE id = $1 AND company_id = $2', [
    parseInt(String(req.params.id), 10),
    req.companyId,
  ])
  res.json({ success: true })
})

// Expense Categories
expensesRouter.get('/categories', async (req: AuthRequest, res: Response) => {
  const rows = await pool.query(
    'SELECT * FROM expense_categories WHERE company_id = $1 ORDER BY name ASC',
    [req.companyId]
  )
  res.json({ data: rows.rows })
})

expensesRouter.post('/categories', async (req: AuthRequest, res: Response) => {
  const row = await queryOne(
    `INSERT INTO expense_categories (name, description, company_id, created_at, updated_at)
     VALUES ($1,$2,$3,NOW(),NOW()) RETURNING *`,
    [req.body?.name, req.body?.description || null, req.companyId]
  )
  res.status(201).json({ data: row })
})

expensesRouter.put('/categories/:id', async (req: AuthRequest, res: Response) => {
  const row = await queryOne(
    `UPDATE expense_categories SET name=$1, description=$2, updated_at=NOW()
     WHERE id=$3 AND company_id=$4 RETURNING *`,
    [req.body?.name, req.body?.description || null, parseInt(String(req.params.id), 10), req.companyId]
  )
  res.json({ data: row })
})

expensesRouter.delete('/categories/:id', async (req: AuthRequest, res: Response) => {
  await pool.query('DELETE FROM expense_categories WHERE id = $1 AND company_id = $2', [
    parseInt(String(req.params.id), 10),
    req.companyId,
  ])
  res.json({ success: true })
})
