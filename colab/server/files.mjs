import { existsSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import mammoth from 'mammoth';
import { readObject, storeUpload, removeObject } from './storage.mjs';
import { pool, withTransaction } from './db.mjs';

export const MAX_PROJECT_FILE_BYTES = 25 * 1024 * 1024;
const MAX_TEXT_PREVIEW_BYTES = 400 * 1024;
const MAX_TABLE_ROWS = 500;

export const ALLOWED_FILE_CATEGORIES = new Set([
  'General',
  'Specs',
  'Contracts',
  'Design',
  'Reports',
  'Deliverables',
  'Reference',
]);

export const BLOCKED_EXTENSIONS = new Set([
  '.exe',
  '.dll',
  '.bat',
  '.cmd',
  '.sh',
  '.msi',
  '.com',
  '.scr',
  '.ps1',
  '.php',
  '.phtml',
  '.jar',
  '.app',
]);

export const MIME_BY_FILE_EXT = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.doc': 'application/msword',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xls': 'application/vnd.ms-excel',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.csv': 'text/csv; charset=utf-8',
  '.tsv': 'text/tab-separated-values; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.markdown': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8',
  '.yml': 'text/yaml; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.ts': 'text/typescript; charset=utf-8',
  '.sql': 'text/plain; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
  '.rtf': 'application/rtf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.zip': 'application/zip',
  '.odt': 'application/vnd.oasis.opendocument.text',
  '.ods': 'application/vnd.oasis.opendocument.spreadsheet',
  '.odp': 'application/vnd.oasis.opendocument.presentation',
};

export const SAFE_INLINE_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

const TEXT_CODE_EXTS = new Set([
  '.txt',
  '.xml',
  '.yaml',
  '.yml',
  '.html',
  '.htm',
  '.css',
  '.js',
  '.ts',
  '.sql',
  '.log',
  '.svg',
]);

const RASTER_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

const PROVIDER_LABELS = {
  google_docs: 'Google Docs',
  google_sheets: 'Google Sheets',
  google_slides: 'Google Slides',
  google_forms: 'Google Forms',
  google_drive: 'Google Drive',
  figma: 'Figma',
  loom: 'Loom',
  onedrive: 'OneDrive / Office',
  notion: 'Notion',
  airtable: 'Airtable',
  external_pdf: 'PDF Link',
  external_link: 'Web Document',
};

function detectRasterMagic(buf) {
  if (!buf || buf.length < 12) return null;
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: '.png' };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', ext: '.jpg' };
  }
  if (
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38 &&
    (buf[4] === 0x37 || buf[4] === 0x39) &&
    buf[5] === 0x61
  ) {
    return { mime: 'image/gif', ext: '.gif' };
  }
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return { mime: 'image/webp', ext: '.webp' };
  }
  return null;
}

function isPdfBuffer(buf) {
  if (!buf || buf.length < 5) return false;
  return buf.subarray(0, 5).toString('ascii') === '%PDF-';
}

export function sanitizeFileCategory(cat) {
  if (typeof cat !== 'string') return 'General';
  const cleaned = cat
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 50);
  return cleaned || 'General';
}

export function parseFolderId(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < 1) return null;
  return n;
}

export function serializeProjectFolder(row) {
  return {
    id: row.id,
    parentId: row.parent_id ?? null,
    name: row.name,
    category: row.category || 'General',
    description: row.description || '',
    shared: Boolean(row.shared),
    role: row.role,
    author: row.author || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function filterVisibleFoldersForClient(folders, sharedFiles) {
  const byId = new Map(folders.map(f => [f.id, f]));
  const visible = new Set();
  const markAncestors = id => {
    let cur = id;
    const guard = new Set();
    while (cur != null && !guard.has(cur)) {
      guard.add(cur);
      const node = byId.get(cur);
      if (!node) break;
      visible.add(cur);
      cur = node.parentId ?? null;
    }
  };
  for (const f of folders) {
    if (f.shared) markAncestors(f.id);
  }
  for (const file of sharedFiles) {
    if (file.folderId != null) markAncestors(file.folderId);
  }
  return folders.filter(f => visible.has(f.id));
}

async function submissionFolder(projectId, folderId, contributorId, role) {
  const id = parseFolderId(folderId);
  if (id == null) return null;
  const check = await pool.query(
    `SELECT id FROM project_folders WHERE id = $1 AND project_id = $2
       AND ($3::boolean OR (contributor_id IS NOT DISTINCT FROM $4::int
            AND (shared OR $4::int IS NOT NULL)))`,
    [id, projectId, role === 'owner', contributorId]
  );
  if (!check.rowCount) throw new Error('Folder unavailable.');
  return id;
}

export async function createProjectFolder({
  project,
  parentId = null,
  name,
  category = 'General',
  description = '',
  shared = false,
  contributorId = null,
  role = 'owner',
  author = '',
}) {
  const cleanName = typeof name === 'string' ? name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120) : '';
  if (!cleanName) throw new Error('Folder name is required.');
  const cleanCat = sanitizeFileCategory(category);
  const cleanDesc = typeof description === 'string' ? description.trim().slice(0, 600) : '';
  const cleanAuthor = typeof author === 'string' ? author.trim().slice(0, 60) : '';
  const validParentId = await submissionFolder(project.id, parentId, contributorId, role);
  const isShared = contributorId == null && (role === 'client' || Boolean(shared));
  const ins = await pool.query(
    `INSERT INTO project_folders(project_id, parent_id, name, category, description, shared, role, author, contributor_id)
     VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING *`,
    [project.id, validParentId, cleanName, cleanCat, cleanDesc, isShared, role, cleanAuthor, contributorId]
  );
  return serializeProjectFolder(ins.rows[0]);
}

export async function updateProjectFolder({
  project,
  folderId,
  name,
  parentId,
  category,
  description,
  shared,
  applyShareToFiles = false,
}) {
  const curRes = await pool.query(
    'SELECT * FROM project_folders WHERE id = $1 AND project_id = $2',
    [folderId, project.id]
  );
  if (curRes.rowCount === 0) return null;
  const cur = curRes.rows[0];
  const nextName =
    typeof name === 'string' && name.trim()
      ? name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 120)
      : cur.name;
  const nextCat = category !== undefined ? sanitizeFileCategory(category) : cur.category;
  const nextDesc =
    typeof description === 'string' ? description.trim().slice(0, 600) : cur.description;
  const nextShared = typeof shared === 'boolean' ? shared : cur.shared;

  let nextParentId = cur.parent_id;
  if (parentId !== undefined) {
    const parsedParent = parseFolderId(parentId);
    if (parsedParent === null) {
      nextParentId = null;
    } else if (parsedParent !== folderId) {
      // Prevent parent cycles
      const allRes = await pool.query(
        'SELECT id, parent_id FROM project_folders WHERE project_id = $1',
        [project.id]
      );
      const parentById = new Map(allRes.rows.map(r => [r.id, r.parent_id]));
      if (parentById.has(parsedParent)) {
        let cursor = parsedParent;
        let cyclic = false;
        const guard = new Set();
        while (cursor != null && !guard.has(cursor)) {
          guard.add(cursor);
          if (cursor === folderId) {
            cyclic = true;
            break;
          }
          cursor = parentById.get(cursor) ?? null;
        }
        if (!cyclic) nextParentId = parsedParent;
      }
    }
  }

  const upd = await withTransaction(async client => {
    const res = await client.query(
      `UPDATE project_folders
       SET name = $1, parent_id = $2, category = $3, description = $4, shared = $5, updated_at = NOW()
       WHERE id = $6 AND project_id = $7
       RETURNING *`,
      [nextName, nextParentId, nextCat, nextDesc, nextShared, folderId, project.id]
    );
    if (applyShareToFiles && typeof shared === 'boolean') {
      await client.query(
        `WITH RECURSIVE tree AS (
           SELECT id FROM project_folders WHERE id = $1 AND project_id = $2
           UNION ALL
           SELECT f.id FROM project_folders f JOIN tree t ON f.parent_id = t.id WHERE f.project_id = $2
         )
         UPDATE project_files SET shared = $3, updated_at = NOW()
         WHERE project_id = $2 AND folder_id IN (SELECT id FROM tree)`,
        [folderId, project.id, nextShared]
      );
      await client.query(
        `WITH RECURSIVE tree AS (
           SELECT id FROM project_folders WHERE id = $1 AND project_id = $2
           UNION ALL
           SELECT f.id FROM project_folders f JOIN tree t ON f.parent_id = t.id WHERE f.project_id = $2
         )
         UPDATE project_folders SET shared = $3, updated_at = NOW()
         WHERE project_id = $2 AND id IN (SELECT id FROM tree)`,
        [folderId, project.id, nextShared]
      );
    }
    return res.rows[0];
  });
  return serializeProjectFolder(upd);
}

export async function deleteProjectFolder({ project, folderId }) {
  const curRes = await pool.query(
    'SELECT * FROM project_folders WHERE id = $1 AND project_id = $2',
    [folderId, project.id]
  );
  if (curRes.rowCount === 0) return false;
  const parentId = curRes.rows[0].parent_id ?? null;
  await withTransaction(async client => {
    await client.query(
      'UPDATE project_folders SET parent_id = $1, updated_at = NOW() WHERE parent_id = $2 AND project_id = $3',
      [parentId, folderId, project.id]
    );
    await client.query(
      'UPDATE project_files SET folder_id = $1, updated_at = NOW() WHERE folder_id = $2 AND project_id = $3',
      [parentId, folderId, project.id]
    );
    await client.query(
      'DELETE FROM project_folders WHERE id = $1 AND project_id = $2',
      [folderId, project.id]
    );
  });
  return true;
}

export function resolveUploadedFileType(buffer, originalName = '', declaredMime = '') {
  if (!buffer || buffer.length === 0) {
    throw new Error('Uploaded file is empty.');
  }
  if (buffer.length > MAX_PROJECT_FILE_BYTES) {
    throw new Error('File exceeds the 25 MB limit.');
  }

  const base = path.basename(String(originalName || 'file')).replace(/[^a-zA-Z0-9._ -]/g, '_').trim();
  const safeOriginalName = (base || 'file').slice(0, 140);
  let ext = path.extname(safeOriginalName).toLowerCase();

  if (BLOCKED_EXTENSIONS.has(ext)) {
    throw new Error(`File extension "${ext}" is blocked for security reasons.`);
  }

  const cleanDeclared = String(declaredMime || '').split(';')[0].trim().toLowerCase();

  if (!ext) {
    if (isPdfBuffer(buffer)) ext = '.pdf';
    else {
      const img = detectRasterMagic(buffer);
      if (img) ext = img.ext;
      else if (cleanDeclared === 'text/markdown') ext = '.md';
      else if (cleanDeclared === 'text/csv') ext = '.csv';
      else if (cleanDeclared === 'application/json') ext = '.json';
      else if (cleanDeclared.startsWith('text/')) ext = '.txt';
      else ext = '.bin';
    }
  }

  if (ext === '.pdf' || cleanDeclared === 'application/pdf') {
    if (!isPdfBuffer(buffer)) {
      throw new Error('Uploaded PDF file does not contain a valid %PDF header.');
    }
    return { ext: '.pdf', mime: 'application/pdf', safeOriginalName };
  }

  if (RASTER_EXTS.has(ext)) {
    const img = detectRasterMagic(buffer);
    if (!img) {
      throw new Error(`Uploaded image "${safeOriginalName}" is not a valid PNG, JPEG, WebP, or GIF.`);
    }
    return { ext: ext === '.jpeg' ? '.jpeg' : img.ext, mime: img.mime, safeOriginalName };
  }

  const mappedMime = MIME_BY_FILE_EXT[ext];
  if (mappedMime) {
    return { ext, mime: mappedMime, safeOriginalName };
  }

  if (cleanDeclared && cleanDeclared !== 'application/octet-stream') {
    return { ext, mime: cleanDeclared, safeOriginalName };
  }

  return { ext, mime: 'application/octet-stream', safeOriginalName };
}

export function parseExternalDocumentUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error('Enter a valid document URL.');
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Enter a valid http:// or https:// URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Document URL must start with http:// or https://');
  }

  const originalUrl = parsed.toString();
  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname;

  // Google Docs
  const gDoc = pathname.match(/^\/document\/d\/([a-zA-Z0-9_-]+)/);
  if (host === 'docs.google.com' && gDoc) {
    return {
      provider: 'google_docs',
      providerLabel: PROVIDER_LABELS.google_docs,
      embedUrl: `https://docs.google.com/document/d/${gDoc[1]}/preview`,
      originalUrl,
      canEmbed: true,
    };
  }

  // Google Sheets
  const gSheet = pathname.match(/^\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (host === 'docs.google.com' && gSheet) {
    return {
      provider: 'google_sheets',
      providerLabel: PROVIDER_LABELS.google_sheets,
      embedUrl: `https://docs.google.com/spreadsheets/d/${gSheet[1]}/preview`,
      originalUrl,
      canEmbed: true,
    };
  }

  // Google Slides
  const gSlide = pathname.match(/^\/presentation\/d\/([a-zA-Z0-9_-]+)/);
  if (host === 'docs.google.com' && gSlide) {
    return {
      provider: 'google_slides',
      providerLabel: PROVIDER_LABELS.google_slides,
      embedUrl: `https://docs.google.com/presentation/d/${gSlide[1]}/preview`,
      originalUrl,
      canEmbed: true,
    };
  }

  // Google Forms
  const gForm = pathname.match(/^\/forms\/d\/(e\/)?([a-zA-Z0-9_-]+)/);
  if (host === 'docs.google.com' && gForm) {
    const prefix = gForm[1] ? 'e/' : '';
    return {
      provider: 'google_forms',
      providerLabel: PROVIDER_LABELS.google_forms,
      embedUrl: `https://docs.google.com/forms/d/${prefix}${gForm[2]}/viewform?embedded=true`,
      originalUrl,
      canEmbed: true,
    };
  }

  // Google Drive
  if (host === 'drive.google.com') {
    const dFile = pathname.match(/^\/file\/d\/([a-zA-Z0-9_-]+)/);
    const idParam = parsed.searchParams.get('id');
    const driveId = dFile ? dFile[1] : idParam && /^[a-zA-Z0-9_-]+$/.test(idParam) ? idParam : null;
    if (driveId) {
      return {
        provider: 'google_drive',
        providerLabel: PROVIDER_LABELS.google_drive,
        embedUrl: `https://drive.google.com/file/d/${driveId}/preview`,
        originalUrl,
        canEmbed: true,
      };
    }
    return {
      provider: 'google_drive',
      providerLabel: PROVIDER_LABELS.google_drive,
      embedUrl: originalUrl,
      originalUrl,
      canEmbed: true,
    };
  }

  // Figma
  if ((host === 'www.figma.com' || host === 'figma.com') && /^\/(file|design|proto|board)\//.test(pathname)) {
    return {
      provider: 'figma',
      providerLabel: PROVIDER_LABELS.figma,
      embedUrl: `https://www.figma.com/embed?embed_host=hookitup&url=${encodeURIComponent(originalUrl)}`,
      originalUrl,
      canEmbed: true,
    };
  }

  // Loom
  if (host === 'www.loom.com' || host === 'loom.com') {
    const lMatch = pathname.match(/^\/(?:share|embed)\/([a-zA-Z0-9]+)/);
    return {
      provider: 'loom',
      providerLabel: PROVIDER_LABELS.loom,
      embedUrl: lMatch ? `https://www.loom.com/embed/${lMatch[1]}` : originalUrl,
      originalUrl,
      canEmbed: true,
    };
  }

  // OneDrive / SharePoint
  if (host === 'onedrive.live.com' || host === '1drv.ms' || host.endsWith('.sharepoint.com')) {
    return {
      provider: 'onedrive',
      providerLabel: PROVIDER_LABELS.onedrive,
      embedUrl: originalUrl,
      originalUrl,
      canEmbed: true,
    };
  }

  // Notion
  if (host === 'www.notion.so' || host === 'notion.so' || host.endsWith('.notion.site')) {
    return {
      provider: 'notion',
      providerLabel: PROVIDER_LABELS.notion,
      embedUrl: originalUrl,
      originalUrl,
      canEmbed: true,
    };
  }

  // Airtable
  if (host === 'airtable.com' || host.endsWith('.airtable.com')) {
    return {
      provider: 'airtable',
      providerLabel: PROVIDER_LABELS.airtable,
      embedUrl: originalUrl,
      originalUrl,
      canEmbed: true,
    };
  }

  // Direct PDF link
  if (pathname.toLowerCase().endsWith('.pdf')) {
    return {
      provider: 'external_pdf',
      providerLabel: PROVIDER_LABELS.external_pdf,
      embedUrl: originalUrl,
      originalUrl,
      canEmbed: true,
    };
  }

  return {
    provider: 'external_link',
    providerLabel: PROVIDER_LABELS.external_link,
    embedUrl: originalUrl,
    originalUrl,
    canEmbed: true,
  };
}

function sanitizeMammothHtml(rawHtml) {
  if (!rawHtml) return '';
  let html = String(rawHtml);

  // Drop dangerous container elements and their contents
  html = html.replace(/<\s*(script|style|iframe|object|embed|form|noscript|svg|math)[^>]*>[\s\S]*?<\/\s*\1\s*>/gi, '');
  // Drop self-closing or unclosed dangerous tags
  html = html.replace(/<\s*(script|style|iframe|object|embed|form|meta|link|base)[^>]*\/?>/gi, '');
  // Strip event handler attributes (on*)
  html = html.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  // Strip javascript:/vbscript:/data: (except safe raster data URIs in img src)
  html = html.replace(/\s+(href|xlink:href)\s*=\s*(["'])\s*(?:javascript|vbscript|data):[\s\S]*?\2/gi, '');
  html = html.replace(/\s+(href|xlink:href)\s*=\s*(?:javascript|vbscript|data):[^\s>]*/gi, '');
  html = html.replace(/\s+src\s*=\s*(["'])\s*(?:javascript|vbscript):[\s\S]*?\1/gi, '');
  html = html.replace(/\s+src\s*=\s*(["'])\s*data:(?!image\/(?:png|jpeg|gif|webp);base64,)[\s\S]*?\1/gi, '');

  const ALLOWED_TAGS = new Set([
    'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'sup', 'sub',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'hr',
    'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption',
    'a', 'img', 'span', 'div',
  ]);

  html = html.replace(/<\/?([a-zA-Z0-9-]+)([^>]*)>/g, (full, tagName, attrs) => {
    const tag = tagName.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) return '';
    if (full.startsWith('</')) return `</${tag}>`;

    const safeAttrs = [];
    if (tag === 'a') {
      const hrefMatch = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      const href = hrefMatch ? (hrefMatch[1] ?? hrefMatch[2] ?? '').trim() : '';
      if (/^https?:\/\//i.test(href) || /^mailto:/i.test(href) || href.startsWith('#')) {
        safeAttrs.push(`href="${href.replace(/"/g, '&quot;')}"`);
        if (!href.startsWith('#')) {
          safeAttrs.push('target="_blank"', 'rel="noopener noreferrer"');
        }
      }
    } else if (tag === 'img') {
      const srcMatch = attrs.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      const src = srcMatch ? (srcMatch[1] ?? srcMatch[2] ?? '').trim() : '';
      if (/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/i.test(src)) {
        safeAttrs.push(`src="${src}"`);
      }
      const altMatch = attrs.match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
      if (altMatch) {
        const alt = (altMatch[1] ?? altMatch[2] ?? '').replace(/"/g, '&quot;').slice(0, 200);
        safeAttrs.push(`alt="${alt}"`);
      }
    } else if (tag === 'td' || tag === 'th') {
      const colMatch = attrs.match(/\bcolspan\s*=\s*["']?(\d{1,2})["']?/i);
      const rowMatch = attrs.match(/\browspan\s*=\s*["']?(\d{1,2})["']?/i);
      if (colMatch) safeAttrs.push(`colspan="${colMatch[1]}"`);
      if (rowMatch) safeAttrs.push(`rowspan="${rowMatch[1]}"`);
    }

    const attrStr = safeAttrs.length ? ' ' + safeAttrs.join(' ') : '';
    return tag === 'br' || tag === 'hr' || tag === 'img' ? `<${tag}${attrStr} />` : `<${tag}${attrStr}>`;
  });

  return html;
}

function parseDelimitedText(text, delimiter = ',') {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  const clean = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  const nonEmpty = rows.filter(r => r.some(cell => cell.trim() !== ''));
  if (nonEmpty.length === 0) {
    return { headers: [], rows: [], totalRows: 0, truncated: false };
  }
  const headers = nonEmpty[0];
  const dataRows = nonEmpty.slice(1);
  const truncated = dataRows.length > MAX_TABLE_ROWS;
  return {
    headers,
    rows: dataRows.slice(0, MAX_TABLE_ROWS),
    totalRows: dataRows.length,
    truncated,
  };
}

export function getDiskPathForFile(filesDir, storedFilename) {
  if (!storedFilename || typeof storedFilename !== 'string') return null;
  if (storedFilename.includes('..') || path.isAbsolute(storedFilename)) return null;
  const resolvedBase = path.resolve(filesDir);
  const fullPath = path.resolve(resolvedBase, storedFilename);
  if (!fullPath.startsWith(resolvedBase + path.sep)) return null;
  return fullPath;
}

export function inferPreviewKind(row) {
  if (row.source_type === 'external') return 'embed';
  const ext = (row.file_ext || '').toLowerCase();
  if (ext === '.pdf') return 'pdf';
  if (ext === '.docx') return 'html';
  if (ext === '.csv' || ext === '.tsv') return 'table';
  if (ext === '.md' || ext === '.markdown') return 'markdown';
  if (ext === '.json') return 'code';
  if (TEXT_CODE_EXTS.has(ext)) return 'text';
  if (RASTER_EXTS.has(ext)) return 'image';
  return 'download';
}

export function serializeProjectFile(row, slug, apiPrefix = '/api/projects') {
  const base = `${apiPrefix}/${slug}/files/${row.id}`;
  let parsedExt = null;
  if (row.source_type === 'external' && row.external_url) {
    try {
      parsedExt = parseExternalDocumentUrl(row.external_url);
    } catch {
      parsedExt = {
        provider: row.provider || 'external_link',
        providerLabel: PROVIDER_LABELS[row.provider] || 'Web Document',
        embedUrl: row.external_url,
      };
    }
  }

  const provider = row.provider || parsedExt?.provider || '';
  return {
    id: row.id,
    folderId: row.folder_id ?? null,
    sourceType: row.source_type,
    shared: row.shared,
    title: row.title,
    description: row.description,
    category: row.category,
    filename: row.filename || '',
    originalName: row.original_name,
    mimeType: row.mime_type,
    fileExt: row.file_ext,
    sizeBytes: row.size_bytes,
    externalUrl: row.external_url,
    provider,
    providerLabel: PROVIDER_LABELS[provider] || (row.source_type === 'external' ? 'Web Document' : ''),
    embedUrl: parsedExt?.embedUrl || '',
    previewKind: inferPreviewKind(row),
    role: row.role,
    author: row.author,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    contentUrl: row.source_type === 'upload' ? `${base}/content` : row.external_url,
    downloadUrl: row.source_type === 'upload' ? `${base}/content?download=1` : row.external_url,
    previewUrl: `${base}/preview`,
  };
}

export async function buildFilePreview(row, filesDir, slug, baseApiPath = '/api/projects') {
  if (row.source_type === 'external') {
    const parsed = parseExternalDocumentUrl(row.external_url);
    return {
      kind: 'embed',
      provider: row.provider || parsed.provider,
      providerLabel: PROVIDER_LABELS[row.provider || parsed.provider] || parsed.providerLabel,
      embedUrl: parsed.embedUrl,
      originalUrl: parsed.originalUrl,
      canEmbed: parsed.canEmbed,
    };
  }

  const ext = (row.file_ext || '').toLowerCase();
  const contentUrl = `${baseApiPath}/${slug}/files/${row.id}/content`;

  if (ext === '.pdf') {
    return { kind: 'pdf', contentUrl };
  }

  if (RASTER_EXTS.has(ext)) {
    return { kind: 'image', contentUrl };
  }

  const fullPath = getDiskPathForFile(filesDir, row.filename);
  if (!row.object_key && (!fullPath || !existsSync(fullPath))) {
    throw new Error('Stored file could not be found on disk.');
  }

  const readBytes = async () => {
    if (!row.object_key) return readFileSync(fullPath);
    const project = (await pool.query('SELECT company_id FROM projects WHERE id=$1',[row.project_id])).rows[0];
    return readObject(project.company_id,row.object_key);
  };
  if (ext === '.docx') {
    const buffer = await readBytes();
    const result = await mammoth.convertToHtml({ buffer });
    return {
      kind: 'html',
      html: sanitizeMammothHtml(result.value || ''),
      warnings: (result.messages || []).map(m => m.message).slice(0, 10),
    };
  }

  if (ext === '.csv' || ext === '.tsv') {
    const rawBuf = await readBytes();
    const text = rawBuf.subarray(0, MAX_TEXT_PREVIEW_BYTES).toString('utf8');
    const table = parseDelimitedText(text, ext === '.tsv' ? '\t' : ',');
    return {
      kind: 'table',
      ...table,
      truncated: table.truncated || rawBuf.length > MAX_TEXT_PREVIEW_BYTES,
    };
  }

  if (ext === '.md' || ext === '.markdown') {
    const rawBuf = await readBytes();
    const truncated = rawBuf.length > MAX_TEXT_PREVIEW_BYTES;
    return {
      kind: 'markdown',
      text: rawBuf.subarray(0, MAX_TEXT_PREVIEW_BYTES).toString('utf8'),
      truncated,
    };
  }

  if (ext === '.json') {
    const rawBuf = await readBytes();
    const truncated = rawBuf.length > MAX_TEXT_PREVIEW_BYTES;
    let text = rawBuf.subarray(0, MAX_TEXT_PREVIEW_BYTES).toString('utf8');
    if (!truncated) {
      try {
        text = JSON.stringify(JSON.parse(text), null, 2);
      } catch {}
    }
    return { kind: 'code', language: 'json', text, truncated };
  }

  if (TEXT_CODE_EXTS.has(ext)) {
    const rawBuf = await readBytes();
    const truncated = rawBuf.length > MAX_TEXT_PREVIEW_BYTES;
    return {
      kind: 'text',
      language: ext.slice(1) || 'txt',
      text: rawBuf.subarray(0, MAX_TEXT_PREVIEW_BYTES).toString('utf8'),
      truncated,
    };
  }

  return {
    kind: 'download',
    message: 'Browser preview is not available for this binary format. Download the file to view it locally.',
  };
}

export async function createUploadedProjectFile({
  filesDir,
  project,
  buffer,
  originalName,
  mimeType = '',
  title = '',
  description = '',
  category = 'General',
  folderId = null,
  shared = undefined,
  contributorId = null,
  role = 'owner',
  author = '',
  logActivity = true,
  apiPrefix = '/api/projects',
}) {
  const { ext, mime, safeOriginalName } = resolveUploadedFileType(buffer, originalName, mimeType);
  const cleanTitle = (typeof title === 'string' && title.trim() ? title.trim() : safeOriginalName).slice(0, 160);
  const cleanDesc = typeof description === 'string' ? description.trim().slice(0, 1000) : '';
  const cleanCat = sanitizeFileCategory(category);
  const cleanAuthor = typeof author === 'string' ? author.trim().slice(0, 60) : '';
  const validFolderId = await submissionFolder(project.id, folderId, contributorId, role);
  const isShared = contributorId == null && (role === 'client' || Boolean(shared));

  const relDir = project.slug;
  const diskDir = path.join(filesDir, relDir);
  mkdirSync(diskDir, { recursive: true });

  const diskName = `${Date.now()}-${randomBytes(6).toString('hex')}${ext}`;
  const storedFilename = `${relDir}/${diskName}`;
  const fullPath = path.join(filesDir, storedFilename);
  const key=await storeUpload(project,buffer,mime);
  if (!key) writeFileSync(fullPath, buffer);

  let row;
  try {
    row = await withTransaction(async client => {
      const ins = await client.query(
        `INSERT INTO project_files(
           project_id, folder_id, source_type, title, description, category,
           filename, original_name, mime_type, file_ext, size_bytes,
           external_url, provider, role, author, object_key, shared, contributor_id
         ) VALUES($1, $2, 'upload', $3, $4, $5, $6, $7, $8, $9, $10, '', '', $11, $12, $13, $14, $15)
         RETURNING *`,
        [
          project.id,
          validFolderId,
          cleanTitle,
          cleanDesc,
          cleanCat,
          storedFilename,
          safeOriginalName,
          mime,
          ext,
          buffer.length,
          role,
          cleanAuthor,
          key,
          isShared,
          contributorId,
        ]
      );
      if (logActivity) {
        await client.query(
          `INSERT INTO project_activity(project_id, task_id, role, author, kind, body)
           VALUES($1, NULL, $2, $3, 'file', $4)`,
          [project.id, role, cleanAuthor, `Uploaded file “${cleanTitle}” (${cleanCat}).`]
        );
      }
      return ins.rows[0];
    });
  } catch (err) {
    try {
      if (key) await removeObject(project.company_id,key);
      else if (existsSync(fullPath)) unlinkSync(fullPath);
    } catch {}
    throw err;
  }

  return serializeProjectFile(row, project.slug, apiPrefix);
}

export async function createExternalProjectFile({
  project,
  url,
  title = '',
  description = '',
  category = 'General',
  folderId = null,
  shared = undefined,
  contributorId = null,
  role = 'owner',
  author = '',
  logActivity = true,
  apiPrefix = '/api/projects',
}) {
  const parsed = parseExternalDocumentUrl(url);
  const fallbackTitle = `${parsed.providerLabel} (${new URL(parsed.originalUrl).hostname.replace(/^www\./, '')})`;
  const cleanTitle = (typeof title === 'string' && title.trim() ? title.trim() : fallbackTitle).slice(0, 160);
  const cleanDesc = typeof description === 'string' ? description.trim().slice(0, 1000) : '';
  const cleanCat = sanitizeFileCategory(category);
  const cleanAuthor = typeof author === 'string' ? author.trim().slice(0, 60) : '';
  const validFolderId = await submissionFolder(project.id, folderId, contributorId, role);
  const isShared = contributorId == null && (role === 'client' || Boolean(shared));

  const row = await withTransaction(async client => {
    const ins = await client.query(
      `INSERT INTO project_files(
         project_id, folder_id, source_type, title, description, category,
         filename, original_name, mime_type, file_ext, size_bytes,
         external_url, provider, role, author, shared, contributor_id
       ) VALUES($1, $2, 'external', $3, $4, $5, NULL, '', '', '', 0, $6, $7, $8, $9, $10, $11)
       RETURNING *`,
      [
        project.id,
        validFolderId,
        cleanTitle,
        cleanDesc,
        cleanCat,
        parsed.originalUrl,
        parsed.provider,
        role,
        cleanAuthor,
        isShared,
        contributorId,
      ]
    );
    if (logActivity) {
      await client.query(
        `INSERT INTO project_activity(project_id, task_id, role, author, kind, body)
         VALUES($1, NULL, $2, $3, 'file', $4)`,
        [project.id, role, cleanAuthor, `Linked ${parsed.providerLabel} “${cleanTitle}” (${cleanCat}).`]
      );
    }
    return ins.rows[0];
  });

  return serializeProjectFile(row, project.slug, apiPrefix);
}

export function deleteProjectFilesDirectory(filesDir, projectSlug) {
  if (!projectSlug || !/^[a-z0-9-]+$/.test(projectSlug)) return;
  const target = path.join(filesDir, projectSlug);
  if (existsSync(target)) {
    try {
      rmSync(target, { recursive: true, force: true });
    } catch {}
  }
}

// Bounded, resumable migration. Keep the original bytes for rollback.
export async function migrateFiles(company,filesDir) {
  const files=await pool.query(`SELECT f.* FROM project_files f JOIN projects p ON f.project_id=p.id
    WHERE p.company_id=$1 AND f.source_type='upload' AND f.object_key IS NULL ORDER BY f.id LIMIT 10`,[company]);
  const migrated=[];
  const failed=[];
  for (const row of files.rows) {
    try {
      const fullPath=getDiskPathForFile(filesDir,row.filename);
      const bytes=readFileSync(fullPath);
      if (bytes.length!==row.size_bytes) throw new Error('File size mismatch');
      const key=await storeUpload({company_id:company,id:row.project_id},bytes,row.mime_type,true);
      const result=await pool.query(`UPDATE project_files SET object_key=$1 WHERE id=$2 AND filename=$3
        AND object_key IS NULL AND source_type='upload' AND project_id=$4`,[key,row.id,row.filename,row.project_id]);
      if (!result.rowCount) await removeObject(company,key);
      else migrated.push(row.id);
    } catch { failed.push(row.id); }
  }
  return {migrated,failed};
}
