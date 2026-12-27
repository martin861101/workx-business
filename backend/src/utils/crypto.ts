import crypto from 'crypto'
import bcrypt from 'bcryptjs'
import { env } from '../config/env'

function getKeyBuffer(): Buffer {
  const raw = env.encryptionKey.trim()
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex')
  }
  return crypto.createHash('sha256').update(raw).digest()
}

export function encryptBuffer(plaintext: Buffer): Buffer {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', getKeyBuffer(), iv)
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()])
  const tag = cipher.getAuthTag()
  // Format: [12 bytes IV][16 bytes authTag][ciphertext]
  return Buffer.concat([iv, tag, encrypted])
}

export function decryptBuffer(payload: Buffer): Buffer {
  const iv = payload.subarray(0, 12)
  const tag = payload.subarray(12, 28)
  const ciphertext = payload.subarray(28)
  const decipher = crypto.createDecipheriv('aes-256-gcm', getKeyBuffer(), iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(ciphertext), decipher.final()])
}

export function encryptJson(obj: unknown): string {
  const buf = encryptBuffer(Buffer.from(JSON.stringify(obj), 'utf8'))
  return buf.toString('base64')
}

export function decryptJson<T = any>(encoded: string): T {
  const buf = Buffer.from(encoded, 'base64')
  const plain = decryptBuffer(buf).toString('utf8')
  return JSON.parse(plain) as T
}

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex')
}

export function randomHash(length = 20): string {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  const bytes = crypto.randomBytes(length)
  let out = ''
  for (let i = 0; i < length; i++) {
    out += chars[bytes[i] % chars.length]
  }
  return out
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex')
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10)
}

export async function verifyPassword(password: string, hash: string | null | undefined): Promise<boolean> {
  if (!hash) return false
  // Laravel uses $2y$ prefix while bcryptjs expects $2a$ or $2b$
  const normalized = hash.startsWith('$2y$') ? '$2a$' + hash.slice(4) : hash
  return bcrypt.compare(password, normalized)
}
