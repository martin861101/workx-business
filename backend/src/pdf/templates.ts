import fs from 'fs'
import path from 'path'
import { env } from '../config/env'
import { queryOne } from '../db/pool'

export type PdfDocType = 'invoice' | 'estimate' | 'payment' | 'project'

export interface BrandPalette {
  folder: string
  ink: string
  muted: string
  accent: string
  strip: string
  rule: string
  panel: string
  highlight: string
  tableHead: string
}

export const COMPANY_FOLDERS: Record<number, string> = {
  1: 'hookitup-solutions',
  3: 'sample-enterprises',
}

export const PALETTES: Record<string, BrandPalette> = {
  'hookitup-solutions': {
    folder: 'hookitup-solutions',
    ink: '#0B1B46',
    muted: '#64748B',
    accent: '#1677FF',
    strip: '#12BDEB',
    rule: '#DCE8F5',
    panel: '#F8FBFF',
    highlight: '#EAF4FF',
    tableHead: '#0B1B46',
  },
  'sample-enterprises': {
    folder: 'sample-enterprises',
    ink: '#073e27',
    muted: '#617468',
    accent: '#a78137',
    strip: '#caa04c',
    rule: '#d3b168',
    panel: '#f5f8f4',
    highlight: '#f1f6f1',
    tableHead: '#06432a',
  },
  default: {
    folder: 'default',
    ink: '#1E1B4B',
    muted: '#64748B',
    accent: '#4C13DB',
    strip: '#6E34F2',
    rule: '#E2E8F0',
    panel: '#F8FAFC',
    highlight: '#F3EEFF',
    tableHead: '#1E1B4B',
  },
}

export function getCompanyBrandFolder(companyId?: number | null): string {
  if (!companyId) return 'default'
  return COMPANY_FOLDERS[companyId] || 'default'
}

export function getCompanyPalette(companyId?: number | null): BrandPalette {
  const folder = getCompanyBrandFolder(companyId)
  return PALETTES[folder] || PALETTES.default
}

export function getCompanyTemplateNames(type: PdfDocType, companyId?: number | null): string[] {
  const folder = getCompanyBrandFolder(companyId)
  if (folder === 'hookitup-solutions') {
    if (type === 'invoice') return ['HookitupTemplate']
    if (type === 'estimate') return ['estimate1']
    if (type === 'payment') return ['payment']
    if (type === 'project') return ['project1']
  }
  if (folder === 'sample-enterprises') {
    if (type === 'invoice') return ['sample_invoice_updated']
    if (type === 'estimate') return ['estimate1']
    if (type === 'payment') return ['payment']
    if (type === 'project') return ['project1']
  }
  if (type === 'invoice') return ['invoice1', 'invoice2', 'invoice3']
  if (type === 'estimate') return ['estimate1', 'estimate2', 'estimate3']
  if (type === 'payment') return ['payment']
  return ['project1']
}

export function resolveTemplateName(
  type: PdfDocType,
  companyId?: number | null,
  requestedName?: string | null
): string {
  const allowed = getCompanyTemplateNames(type, companyId)
  if (requestedName && allowed.includes(requestedName)) {
    return requestedName
  }
  const defaults: Record<PdfDocType, string> = {
    invoice: 'invoice1',
    estimate: 'estimate1',
    payment: 'payment',
    project: 'project1',
  }
  if (allowed.includes(defaults[type])) return defaults[type]
  return allowed[0]
}

export function listTemplatesWithPreviews(type: PdfDocType, companyId?: number | null) {
  const folder = getCompanyBrandFolder(companyId)
  const names = getCompanyTemplateNames(type, companyId)
  return names.map((name) => {
    const companyPreview = `/assets/img/PDF/previews/companies/${folder}/${name}.png`
    const sharedPreview = `/assets/img/PDF/previews/${name}.png`
    const fallbackPreview = `/assets/img/PDF/previews/${type === 'estimate' ? 'estimate1' : 'invoice1'}.png`

    const companyDisk = path.join(env.publicAssetsDir, 'img/PDF/previews/companies', folder, `${name}.png`)
    const sharedDisk = path.join(env.publicAssetsDir, 'img/PDF/previews', `${name}.png`)

    let previewPath = fallbackPreview
    if (folder !== 'default' && fs.existsSync(companyDisk)) {
      previewPath = companyPreview
    } else if (fs.existsSync(sharedDisk)) {
      previewPath = sharedPreview
    }

    return { name, path: previewPath }
  })
}

export async function getCompanyLogoDataUri(companyId?: number | null): Promise<string | null> {
  if (!companyId) return null
  try {
    const media = await queryOne<{ id: number; file_name: string; mime_type: string | null }>(
      `SELECT id, file_name, mime_type FROM media
       WHERE model_type LIKE '%Company' AND model_id = $1 AND collection_name = 'logo'
       ORDER BY id DESC LIMIT 1`,
      [companyId]
    )
    if (media) {
      const filePath = path.join(env.storageDir, 'uploads', String(media.id), media.file_name)
      if (fs.existsSync(filePath)) {
        const buf = fs.readFileSync(filePath)
        const mime = media.mime_type || detectImageMime(buf)
        return `data:${mime};base64,${buf.toString('base64')}`
      }
    }
    // Fallback for Hookitup Solutions public asset logo
    if (companyId === 1) {
      const fallback = path.join(env.publicAssetsDir, 'img/PDF/logo.png')
      if (fs.existsSync(fallback)) {
        const buf = fs.readFileSync(fallback)
        return `data:image/png;base64,${buf.toString('base64')}`
      }
    }
  } catch (err) {
    console.warn('[PDF] Logo read warning:', err)
  }
  return null
}

function detectImageMime(buf: Buffer): string {
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png'
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg'
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF') return 'image/webp'
  return 'image/png'
}
