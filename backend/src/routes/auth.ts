import { Router, Request, Response } from 'express'
import { pool, queryOne } from '../db/pool'
import { AuthRequest, authAdminOrApiKey, signAdminToken } from '../middleware/auth'
import { hashPassword, randomToken, verifyPassword } from '../utils/crypto'
import { sendCompanyEmail } from '../services/mail'
import { env } from '../config/env'

export const authRouter = Router()

authRouter.get('/auth/theme', async (_req: Request, res: Response) => {
  try {
    const row = await queryOne<{ value: string }>(
      `SELECT value FROM settings WHERE option = 'app_theme'`
    )
    const appTheme = row?.value === 'graffiti' ? 'graffiti' : 'default'
    res.json({ app_theme: appTheme })
  } catch {
    res.json({ app_theme: 'default' })
  }
})

authRouter.post('/auth/login', async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body || {}
    if (!email || !password) {
      res.status(422).json({ message: 'Email and password are required.' })
      return
    }

    const user = await queryOne<any>('SELECT * FROM users WHERE LOWER(email) = LOWER($1)', [
      String(email).trim(),
    ])
    if (!user || !(await verifyPassword(String(password), user.password))) {
      res.status(401).json({ message: 'Invalid login credentials.' })
      return
    }

    const token = signAdminToken(user.id)
    const companiesRes = await pool.query(
      `SELECT c.id,c.name,c.slug,c.logo,c.unique_hash,c.owner_id FROM companies c
       LEFT JOIN user_company uc ON uc.company_id=c.id AND uc.user_id=$1
       WHERE uc.role IN ('billing','project','company admin') OR EXISTS
        (SELECT 1 FROM users WHERE id=$1 AND role='super admin') ORDER BY c.id ASC`,
      [user.id]
    )

    if (!companiesRes.rowCount) return res.sendStatus(403)
    res.cookie('cashtrack_token', token, {
      httpOnly:true, secure:env.appUrl.startsWith('https:'), sameSite:'lax', maxAge:7*86400000
    })
    res.json({
      type: 'Bearer',
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
      companies: companiesRes.rows,
    })
  } catch (err) {
    console.error('[Auth] Login error:', err)
    res.status(500).json({ message: 'Login failed.' })
  }
})

authRouter.post('/auth/logout', (_req: Request, res: Response) => {
  res.clearCookie('cashtrack_token')
  res.json({ success: true })
})

authRouter.get('/auth/check', authAdminOrApiKey, (req: AuthRequest, res: Response) => {
  res.json({ authenticated: true, user: req.user, companyId: req.companyId })
})

authRouter.post('/auth/password/email', async (req: Request, res: Response) => {
  const { email } = req.body || {}
  if (!email) {
    res.status(422).json({ message: 'Email is required.' })
    return
  }
  const user = await queryOne<any>('SELECT * FROM users WHERE LOWER(email) = LOWER($1)', [
    String(email).trim(),
  ])
  if (user) {
    const token = randomToken(24)
    await pool.query(
      'INSERT INTO password_resets (email, token, created_at) VALUES ($1, $2, NOW())',
      [user.email, token]
    )
    const comp = await queryOne<{ company_id: number }>(
      'SELECT company_id FROM user_company WHERE user_id = $1 LIMIT 1',
      [user.id]
    )
    if (comp) await sendCompanyEmail({
      companyId: comp.company_id,
      to: user.email,
      subject: 'Reset Your workx Password',
      html: `<p>Hello ${user.name},</p><p>Click the link below to reset your password:</p><p><a href="${env.appUrl}/reset-password/${token}?email=${encodeURIComponent(user.email)}">Reset Password</a></p>`,
    }).catch(() => {})
  }
  res.json({ message: 'If an account with that email exists, a reset link has been sent.' })
})

authRouter.post('/auth/reset/password', async (req: Request, res: Response) => {
  const { email, token, password } = req.body || {}
  if (!email || !token || !password) {
    res.status(422).json({ message: 'Email, token, and password are required.' })
    return
  }
  const resetRow = await queryOne<any>(
    `SELECT * FROM password_resets WHERE LOWER(email) = LOWER($1) AND token = $2 AND created_at > now()-interval '30 minutes'
     ORDER BY created_at DESC LIMIT 1`,
    [String(email).trim(), token]
  )
  if (!resetRow) {
    res.status(422).json({ message: 'Invalid or expired reset token.' })
    return
  }
  const hashed = await hashPassword(password)
  await pool.query('UPDATE users SET password = $1, updated_at = NOW() WHERE LOWER(email) = LOWER($2)', [
    hashed,
    String(email).trim(),
  ])
  await pool.query('DELETE FROM password_resets WHERE LOWER(email) = LOWER($1)', [
    String(email).trim(),
  ])
  res.json({ message: 'Password reset successfully.' })
})
