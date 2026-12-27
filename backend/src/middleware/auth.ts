import { Request, Response, NextFunction } from 'express'
import { authorize } from './permissions'
import jwt from 'jsonwebtoken'
import { env } from '../config/env'
import { queryOne } from '../db/pool'
import { sha256Hex } from '../utils/crypto'

export interface AuthRequest extends Request {
  user?: {
    id: number
    name: string
    email: string
    role: string
  }
  membershipId?:number
  companyId?: number
  apiKey?: {
    id: number
    name: string
    scopes: string[]
  }
  customer?: {
    id: number
    company_id: number
    name: string
    email: string
  }
  telemetryNode?: {
    id: number
    public_id: string
    company_id: number
    name: string
    platform: string
    agent_version: string | null
  }
}

export function signAdminToken(userId: number): string {
  return jwt.sign({ sub: userId, type: 'admin' }, env.jwtSecret, { expiresIn: '7d' })
}

export function signCustomerToken(customerId: number, companyId: number): string {
  return jwt.sign({ sub: customerId, companyId, type: 'customer' }, env.jwtSecret, {
    expiresIn: '7d',
  })
}

export async function authAdminOrApiKey(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization || ''
    const xApiKey = (req.headers['x-api-key'] as string) || ''
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
    const cookieToken = req.cookies?.cashtrack_token || ''

    const apiKeyCandidate =
      xApiKey || (bearerToken.startsWith('ctk_') ? bearerToken : '')

    const selected = req.headers.company ?? req.headers['x-company-id'] ?? req.query.company
    if (apiKeyCandidate) {
      const key = await queryOne(`SELECT * FROM api_keys WHERE key_hash=$1 AND revoked_at IS NULL
        AND (expires_at IS NULL OR expires_at>now())`,[sha256Hex(apiKeyCandidate)])
      if (!key) { res.sendStatus(401); return }
      if (selected != null && Number(selected) !== key.company_id) { res.sendStatus(403); return }
      req.apiKey = { id:key.id, name:key.name, scopes:Array.isArray(key.scopes) ? key.scopes : [] }
      req.companyId = key.company_id
      req.user = (await queryOne<NonNullable<AuthRequest['user']>>('SELECT id,name,email,role FROM users WHERE id=$1',[key.user_id])) || undefined
    } else {
      const token = bearerToken || cookieToken
      const decoded = jwt.verify(token,env.jwtSecret) as unknown as {sub:number; type:string}
      if (decoded.type !== 'admin') { res.sendStatus(401); return }
      req.user = (await queryOne<NonNullable<AuthRequest['user']>>('SELECT id,name,email,role FROM users WHERE id=$1',[decoded.sub])) || undefined
      req.companyId = Number(selected)
    }
    if (!req.user) { res.sendStatus(401); return }
    if (!Number.isSafeInteger(req.companyId) || !req.companyId) { res.sendStatus(403); return }
    const membership = await queryOne(`SELECT uc.id,uc.role FROM companies c LEFT JOIN user_company uc
      ON uc.company_id=c.id AND uc.user_id=$1 WHERE c.id=$2`,[req.user.id,req.companyId])
    if (!membership) { res.sendStatus(403); return }
    req.membershipId=membership.id
    if (req.user.role !== 'super admin') req.user.role = membership.role
    if (req.apiKey) await queryOne('UPDATE api_keys SET last_used_at=now() WHERE id=$1',[req.apiKey.id])
    await authorize(req,res,next)
  } catch (err) {
    res.status(401).json({ message: 'Unauthenticated.' })
  }
}

export async function authCustomer(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization || ''
    const token = authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : req.cookies?.cashtrack_customer_token || ''

    if (!token) {
      res.status(401).json({ message: 'Unauthenticated.' })
      return
    }

    const decoded = jwt.verify(token, env.jwtSecret) as unknown as {
      sub: number
      companyId: number
      type?: string
    }
    if (decoded.type !== 'customer') {
      res.status(401).json({ message: 'Unauthenticated.' })
      return
    }

    const customer = await queryOne<any>(
      `SELECT id, company_id, name, email, enable_portal FROM customers
       WHERE id=$1 AND company_id=$2 AND company_id=(SELECT id FROM companies WHERE slug=$3)`,
      [decoded.sub,decoded.companyId,req.params.companySlug]
    )
    if (!customer || !customer.enable_portal) {
      res.status(401).json({ message: 'Customer portal access disabled.' })
      return
    }

    req.customer = customer
    req.companyId = customer.company_id
    next()
  } catch {
    res.status(401).json({ message: 'Unauthenticated.' })
  }
}

export async function authTelemetryNode(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization || ''
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
    if (!token) {
      res.status(401).json({ message: 'Telemetry node token required.' })
      return
    }

    const tokenHash = sha256Hex(token)
    const node = await queryOne<any>(
      `SELECT id, public_id, company_id, name, platform, agent_version
       FROM telemetry_nodes
       WHERE token_hash = $1 AND revoked_at IS NULL`,
      [tokenHash]
    )

    if (!node) {
      res.status(401).json({ message: 'Invalid or revoked telemetry node token.' })
      return
    }

    req.telemetryNode = node
    req.companyId = node.company_id
    next()
  } catch {
    res.status(401).json({ message: 'Authentication error.' })
  }
}
