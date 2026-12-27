import { canReadSubmission, filterWorkstreams, hasAssignment, mutateWorkstream, taskAccess } from './workstream-access.mjs';
import { signedDownload, removeObject } from './storage.mjs';
import http from 'node:http';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { pool, withTransaction } from './db.mjs';
import {
  decryptInvitePayload,
  encryptInvitePayload,
  generateReadablePassword,
  hashPassword,
  sha256Hex,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from './crypto.mjs';
import { runMigration } from './migrate.mjs';
import {
  isSmtpConfigured,
  sendCredentialInviteEmail,
  sendProjectAccessGrantedEmail,
} from './mailer.mjs';
import {
  getClientProjects,
  linkClientToMatchingProjects,
  listProjectClients,
  unlinkEndClientFromProject,
  getClientProjectMembership,
} from './client-members.mjs';
import {
  generateProjectStructure,
  getConfiguredModel,
  isAiConfigured,
  prepareDocumentPart,
} from './ai.mjs';
import { handleApiV1 } from './api-v1.mjs';
import {
  buildFilePreview,
  createExternalProjectFile,
  createProjectFolder,
  createUploadedProjectFile,
  deleteProjectFilesDirectory,
  deleteProjectFolder,
  filterVisibleFoldersForClient,
  getDiskPathForFile,
  MAX_PROJECT_FILE_BYTES,
  parseFolderId,
  SAFE_INLINE_MIMES,
  sanitizeFileCategory,
  serializeProjectFile,
  serializeProjectFolder,
  updateProjectFolder,
} from './files.mjs';
import {
  dispatchMentionEmails,
  getProjectParticipants,
  notifyMilestoneCompleted,
  resolveChatMentionsAndRefs,
} from './notifications.mjs';

const rootDir = fileURLToPath(new URL('../', import.meta.url));
const uploadsDir = process.env.UPLOADS_DIR || path.join(rootDir, 'uploads');
const filesDir = process.env.FILES_DIR || path.join(rootDir, 'project-files');
const clientsDir = path.join(rootDir, 'clients');
const distDir = path.join(rootDir, 'dist');
const publicDir = path.join(rootDir, 'public');

mkdirSync(uploadsDir, { recursive: true });
mkdirSync(filesDir, { recursive: true });
mkdirSync(clientsDir, { recursive: true });

const SESSION_COOKIE = 'hc_session';
const SESSION_MAX_AGE = 30 * 24 * 60 * 60;
const MAX_JSON_BYTES = 256 * 1024;
const MAX_AI_JSON_BYTES = 24 * 1024 * 1024;
const MAX_DOC_BYTES = 16 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;
const MAX_LOGO_BYTES = 6 * 1024 * 1024;
const ALLOWED_CATEGORIES = new Set([
  'General',
  'Preview',
  'Design',
  'Docs',
  'Staging',
  'Reference',
]);

const MIME_BY_EXT = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

const IMAGE_MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

function detectImageType(buf) {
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

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

function isSecureRequest(req) {
  return (
    Boolean(req.socket?.encrypted) ||
    String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https'
  );
}

function makeCookie(name, value, maxAge, secure) {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

function sanitizeAuthor(v) {
  if (typeof v !== 'string') return '';
  return v.trim().replace(/\s+/g, ' ').slice(0, 60);
}

function sanitizeUrl(v) {
  if (typeof v !== 'string') return '';
  const trimmed = v.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function slugify(str) {
  return String(str || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

function safeDecodeHeader(val) {
  if (!val || typeof val !== 'string') return '';
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

async function readBodyBuffer(req, maxBytes) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody(req, maxBytes = MAX_JSON_BYTES) {
  if (!(req.headers['content-type'] || '').startsWith('application/json')) {
    return { error: 'Expected application/json content type', code: 403 };
  }
  const buf = await readBodyBuffer(req, maxBytes);
  if (!buf) return { error: 'Request payload too large', code: 413 };
  try {
    const data = JSON.parse(buf.toString('utf8'));
    if (!data || typeof data !== 'object') return { error: 'Invalid JSON body', code: 400 };
    return { data };
  } catch {
    return { error: 'Invalid JSON payload', code: 400 };
  }
}

async function getAuthenticatedUser(req) {
  const cookies = parseCookies(req.headers.cookie);
  const payload = verifySessionToken(cookies[SESSION_COOKIE]);
  if (!payload) return null;
  const res = await pool.query(
    `SELECT u.company_id, u.id, u.username, u.display_name, u.email, u.account_type, u.project_id, u.role, u.collaborator, u.avatar, u.session_version
     FROM users u
     WHERE u.id = $1 AND u.active = TRUE`,
    [payload.uid]
  );
  if (res.rowCount === 0) return null;
  const row = res.rows[0];
  if ((payload.v ?? 0) !== row.session_version) return null;
  if (row.account_type === 'developer' && !(process.env.COLAB_ADMINS || 'owner').split(',').includes(row.username)) {
    return null;
  }
  const projects =
    row.account_type === 'client' ? await getClientProjects(row.id, row.company_id) : [];
  const primaryProject = projects[0] || null;
  return {
    id: row.id,
    companyId: row.company_id,
    username: row.username,
    displayName: row.display_name || row.username,
    email: row.email || '',
    collaborator: row.collaborator, avatar: row.avatar,
    accountType: row.account_type,
    role: row.account_type === 'developer' ? 'owner' : 'client',
    projectId: primaryProject ? primaryProject.id : null,
    projectSlug: primaryProject ? primaryProject.slug : null,
    projectName: primaryProject ? primaryProject.name : null,
    projects,
  };
}

async function resolveProjectAccess(user, slug) {
  if (!user || !slug) return null;
  const res = await pool.query('SELECT * FROM projects WHERE slug = $1 AND company_id=$2', [slug, user.companyId]);
  if (res.rowCount === 0) return null;
  const project = res.rows[0];
  if (user.accountType === 'developer') return { project, user };
  const membership = await getClientProjectMembership(user.id, project.id, user.companyId);
  return membership ? { project, user: { ...user, collaborator: membership.collaborator } } : null;
}

async function buildProjectState(project, user, filesApiPrefix = '/api/projects') {
  const [secRes, taskRes, subRes, actRes, msgRes, linkRes, shotRes, fileRes, folderRes, participants] =
    await Promise.all([
      pool.query(
        'SELECT id, name, group_name, intro, sort_order, access FROM project_sections WHERE project_id = $1 ORDER BY sort_order ASC, id ASC',
        [project.id]
      ),
      pool.query(
        'SELECT id, section_id, legacy_key, title, detail, status, sort_order, access FROM project_tasks WHERE project_id = $1 ORDER BY sort_order ASC, id ASC',
        [project.id]
      ),
      pool.query(
        'SELECT id, task_id, title, done, role, author, created_at, updated_at FROM task_subtasks WHERE project_id = $1 ORDER BY id ASC',
        [project.id]
      ),
      pool.query(
        'SELECT id, task_id, role, author, kind, body, created_at FROM project_activity WHERE project_id = $1 ORDER BY id DESC LIMIT 400',
        [project.id]
      ),
      pool.query(
        'SELECT id, role, author, body, link_url, link_title, mentions_json, references_json, created_at FROM collab_messages WHERE project_id = $1 ORDER BY id ASC LIMIT 500',
        [project.id]
      ),
      pool.query(
        'SELECT id, title, url, category, note, role, author, created_at FROM collab_links WHERE project_id = $1 ORDER BY id DESC',
        [project.id]
      ),
      pool.query(
        'SELECT id, filename, original_name, mime_type, size_bytes, caption, message_id, role, author, created_at FROM collab_screenshots WHERE project_id = $1 ORDER BY id DESC',
        [project.id]
      ),
      pool.query(
        'SELECT * FROM project_files WHERE project_id = $1 ORDER BY id DESC',
        [project.id]
      ),
      pool.query(
        'SELECT * FROM project_folders WHERE project_id = $1 ORDER BY name ASC, id ASC',
        [project.id]
      ),
      getProjectParticipants(project.id, project.company_id, { includeEmails: false }),
    ]);

  const tasksBySection = new Map();
  for (const t of taskRes.rows) {
    if (!tasksBySection.has(t.section_id)) tasksBySection.set(t.section_id, []);
    tasksBySection.get(t.section_id).push({
      id: t.id,
      sectionId: t.section_id,
      legacyKey: t.legacy_key,
      title: t.title,
      detail: t.detail,
      status: t.status,
      sortOrder: t.sort_order,
      access: t.access,
    });
  }

  const allSections = secRes.rows.map(s => ({
    id: s.id,
    name: s.name,
    group: s.group_name,
    intro: s.intro,
    sortOrder: s.sort_order,
    access: s.access,
    tasks: tasksBySection.get(s.id) || [],
  }));

  const sections = filterWorkstreams(allSections, user, project.collab_teams);
  const visibleTaskIds = new Set(sections.flatMap(s => s.tasks.map(t => t.id)));
  const screenshots = (user.collaborator ? [] : shotRes.rows).map(s => ({
    id: s.id,
    filename: s.filename,
    originalName: s.original_name,
    mimeType: s.mime_type,
    sizeBytes: s.size_bytes,
    caption: s.caption,
    messageId: s.message_id,
    role: s.role,
    author: s.author,
    createdAt: s.created_at,
    url: `/uploads/${s.filename}`,
  }));

  const shotsByMessage = new Map();
  for (const s of screenshots) {
    if (s.messageId != null) {
      if (!shotsByMessage.has(s.messageId)) shotsByMessage.set(s.messageId, []);
      shotsByMessage.get(s.messageId).push(s);
    }
  }

  const assigned = !user.collaborator || sections.length > 0;
  const visibleFiles = fileRes.rows
    .filter(f => assigned && canReadSubmission(f, user))
    .map(f => serializeProjectFile(f, project.slug, filesApiPrefix));
  const visibleFileIdSet = new Set(visibleFiles.map(f => f.id));
  const allFolders = folderRes.rows
    .filter(folder => !user.collaborator || (assigned && canReadSubmission(folder, user)))
    .map(serializeProjectFolder);
  const visibleFolders = user.collaborator ? allFolders :
    user.role === 'owner'
      ? allFolders
      : filterVisibleFoldersForClient(allFolders, visibleFiles);

  const messages = (user.collaborator ? [] : msgRes.rows).map(m => {
    const rawRefs = Array.isArray(m.references_json) ? m.references_json : [];
    const safeRefs =
      user.role === 'owner'
        ? rawRefs
        : rawRefs.filter(r => r?.kind !== 'file' || visibleFileIdSet.has(Number(r?.id)));
    return {
      id: m.id,
      role: m.role,
      author: m.author,
      body: m.body,
      linkUrl: m.link_url,
      linkTitle: m.link_title,
      mentions: Array.isArray(m.mentions_json) ? m.mentions_json : [],
      references: safeRefs,
      createdAt: m.created_at,
      screenshots: (shotsByMessage.get(m.id) || []).slice().reverse(),
    };
  });

  return {
    project: {
      id: project.id,
      slug: project.slug,
      name: project.name,
      businessName: project.business_name,
      contactEmail: user.collaborator ? '' : project.contact_email,
      intro: user.collaborator ? '' : project.intro,
      ownerName: project.owner_name || 'Project owner',
      logoPath: project.logo_path,
      accentColor: project.accent_color,
      references: !user.collaborator && Array.isArray(project.references_json) ? project.references_json : [],
      status: project.status,
      workxCustomerId: user.collaborator ? null : (project.workx_customer_id ?? null),
      clientUpload: project.client_upload && assigned,
      clientComment: project.client_comment,
    },
    user,
    role: user.role,
    participants: user.collaborator ? [] : participants,
    sections,
    subtasks: subRes.rows.filter(st => visibleTaskIds.has(st.task_id)).map(st => ({
      id: st.id,
      taskId: st.task_id,
      title: st.title,
      done: st.done,
      role: st.role,
      author: st.author,
      createdAt: st.created_at,
      updatedAt: st.updated_at,
    })),
    activity: actRes.rows.filter(a=>user.role==='owner'||(a.kind!=='file' && (a.task_id != null ? visibleTaskIds.has(a.task_id) : !user.collaborator))).map(a => ({
      id: a.id,
      taskId: a.task_id,
      role: a.role,
      author: a.author,
      kind: a.kind,
      body: a.body,
      date: a.created_at,
    })),
    collab: {
      messages,
      links: (user.collaborator ? [] : linkRes.rows).map(l => ({
        id: l.id,
        title: l.title,
        url: l.url,
        category: l.category,
        note: l.note,
        role: l.role,
        author: l.author,
        createdAt: l.created_at,
      })),
      screenshots,
    },
    folders: visibleFolders,
    files: visibleFiles,
  };
}

function getBaseUrl(req) {
  const configured = (process.env.APP_BASE_URL || '').trim().replace(/\/+$/, '');
  if (configured && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(configured)) {
    return configured;
  }
  const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
  const host = forwardedHost || req.headers.host || '';
  if (host && !/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host)) {
    const proto = isSecureRequest(req) ? 'https' : 'http';
    return `${proto}://${host}`;
  }
  return configured || 'https://colab.example.com';
}

function sendFile(res, filePath, mime, cacheControl = 'no-store') {
  res.writeHead(200, {
    'Content-Type': mime,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(readFileSync(filePath));
}

await runMigration();

export const server = http.createServer(async (req, res) => {
  function send(code, value, type = 'application/json', extraHeaders = {}) {
    res.writeHead(code, {
      'Content-Type': type,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    });
    res.end(type === 'application/json' ? JSON.stringify(value) : value);
  }

  const urlObj = new URL(req.url, 'http://localhost');
  const pathname = urlObj.pathname;
  const secure = isSecureRequest(req);

  try {
    // 1. Client logo assets: /client-assets/:slug/:file
    if (req.method === 'GET' && pathname.startsWith('/client-assets/')) {
      const rest = pathname.slice('/client-assets/'.length).split('/');
      if (rest.length !== 2) return send(404, { error: 'Not found' });
      const [slug, file] = rest;
      if (!/^[a-z0-9-]+$/.test(slug) || !/^[a-zA-Z0-9._-]+$/.test(file)) {
        return send(400, { error: 'Invalid asset path' });
      }
      const ext = path.extname(file).toLowerCase();
      const mime = IMAGE_MIME_BY_EXT[ext];
      if (!mime) return send(404, { error: 'Not found' });
      const fullPath = path.join(clientsDir, slug, file);
      if (!existsSync(fullPath)) return send(404, { error: 'Logo not found' });
      return sendFile(res, fullPath, mime, 'public, max-age=3600');
    }

    // 2. Authenticated project screenshot uploads: /uploads/:filename
    if (req.method === 'GET' && pathname.startsWith('/uploads/')) {
      const user = await getAuthenticatedUser(req);
      if (!user) return send(401, { error: 'Sign in required' });
      if (user.collaborator) return send(403, { error: 'Access denied' });
      const fname = pathname.slice('/uploads/'.length);
      if (!/^[a-zA-Z0-9._-]+$/.test(fname)) return send(400, { error: 'Invalid filename' });
      const ext = path.extname(fname).toLowerCase();
      const mime = IMAGE_MIME_BY_EXT[ext];
      if (!mime) return send(404, { error: 'Not found' });

      const shotRes = await pool.query(
        'SELECT project_id FROM collab_screenshots s JOIN projects p ON p.id=s.project_id WHERE filename=$1 AND p.company_id=$2',
        [fname,user.companyId]
      );
      if (shotRes.rowCount === 0) return send(404, { error: 'Screenshot not found' });
      if (user.accountType !== 'developer') {
        const membership = await getClientProjectMembership(user.id, shotRes.rows[0].project_id, user.companyId);
        if (!membership || membership.collaborator) return send(403, { error: 'Access denied' });
      }
      const fullPath = path.join(uploadsDir, fname);
      if (!existsSync(fullPath)) return send(404, { error: 'Screenshot file missing' });
      return sendFile(res, fullPath, mime, 'private, max-age=3600');
    }

    // 3. External Integration REST API (/api/v1/*)
    if (pathname.startsWith('/api/v1/')) {
      return await handleApiV1(req, res, urlObj, {
        uploadsDir,
        filesDir,
        clientsDir,
        getBaseUrl,
        buildProjectState,
        sanitizeAuthor,
        sanitizeUrl,
        slugify,
        detectImageType,
        ALLOWED_CATEGORIES,
        readBodyBuffer,
        readJsonBody,
      });
    }

    // 4. Internal App API Routes
    if (pathname.startsWith('/api/')) {
      // Session info
      if (req.method === 'GET' && pathname === '/api/me') {
        const user = await getAuthenticatedUser(req);
        return send(200, {
          authenticated: Boolean(user),
          user,
          smtpConfigured: await isSmtpConfigured(user?.companyId),
        });
      }

      // One-time invite metadata (non-consuming)
      const inviteMetaMatch = pathname.match(/^\/api\/invites\/([a-zA-Z0-9_-]{20,120})\/meta$/);
      if (req.method === 'GET' && inviteMetaMatch) {
        const tokenHash = sha256Hex(inviteMetaMatch[1]);
        const r = await pool.query(
          `SELECT ci.id, ci.recipient_email, ci.viewed_at, ci.expires_at, p.name AS project_name, p.business_name, p.logo_path, p.slug
           FROM credential_invites ci
           JOIN projects p ON p.id = ci.project_id
           WHERE ci.token_hash = $1`,
          [tokenHash]
        );
        if (r.rowCount === 0) return send(200, { valid: false, reason: 'not_found' });
        const row = r.rows[0];
        if (row.viewed_at) {
          return send(200, {
            valid: false,
            reason: 'used',
            viewedAt: row.viewed_at,
            projectName: row.project_name,
            logoPath: row.logo_path,
          });
        }
        if (new Date(row.expires_at).getTime() < Date.now()) {
          return send(200, {
            valid: false,
            reason: 'expired',
            projectName: row.project_name,
            logoPath: row.logo_path,
          });
        }
        return send(200, {
          valid: true,
          projectName: row.project_name,
          businessName: row.business_name,
          projectSlug: row.slug,
          logoPath: row.logo_path,
          recipientEmail: row.recipient_email,
          expiresAt: row.expires_at,
        });
      }

      // One-time invite credential reveal (atomic single-use!)
      const inviteRevealMatch = pathname.match(/^\/api\/invites\/([a-zA-Z0-9_-]{20,120})\/reveal$/);
      if (req.method === 'POST' && inviteRevealMatch) {
        if (req.headers['x-project-action'] !== '1') {
          return send(403, { error: 'Invalid request header' });
        }
        const tokenHash = sha256Hex(inviteRevealMatch[1]);
        const result = await withTransaction(async client => {
          const r = await client.query(
            `SELECT ci.*, p.name AS project_name, p.business_name, p.logo_path, p.slug
             FROM credential_invites ci
             JOIN projects p ON p.id = ci.project_id
             WHERE ci.token_hash = $1
             FOR UPDATE`,
            [tokenHash]
          );
          if (r.rowCount === 0) return { code: 404, error: 'This invite link is invalid.' };
          const row = r.rows[0];
          if (row.viewed_at || !row.encrypted_payload) {
            return {
              code: 410,
              error: 'These credentials have already been viewed once and can no longer be displayed.',
            };
          }
          if (new Date(row.expires_at).getTime() < Date.now()) {
            return { code: 410, error: 'This invite link has expired.' };
          }
          const decoded = decryptInvitePayload(row.encrypted_payload);
          if (!decoded) {
            return { code: 500, error: 'Unable to decrypt credential payload.' };
          }
          // Permanently mark viewed and wipe encrypted secrets
          await client.query(
            "UPDATE credential_invites SET viewed_at = NOW(), encrypted_payload = '' WHERE id = $1",
            [row.id]
          );
          return {
            code: 200,
            payload: {
              projectName: row.project_name,
              businessName: row.business_name,
              projectSlug: row.slug,
              logoPath: row.logo_path,
              recipientEmail: row.recipient_email,
              credentials: decoded.credentials || [],
            },
          };
        });
        if (result.code !== 200) return send(result.code, { error: result.error });
        return send(200, result.payload);
      }

      // Login
      if (req.method === 'POST' && pathname === '/api/auth/login') {
        if (req.headers['x-project-action'] !== '1') {
          return send(403, { error: 'Invalid request header' });
        }
        const parsed = await readJsonBody(req, 4096);
        if (parsed.error) return send(parsed.code, { error: parsed.error });
        const { username, password, portal } = parsed.data;
        const uname = typeof username === 'string' ? username.trim().toLowerCase() : '';
        const pw = typeof password === 'string' ? password : '';
        if (!uname || !pw) return send(400, { error: 'Enter your username and password.' });

        let resUser = await pool.query(
          `SELECT u.*
           FROM users u
           WHERE LOWER(u.username) = $1 AND u.active = TRUE`,
          [uname]
        );
        if (resUser.rowCount === 0 && uname.includes('@')) {
          const byEmail = await pool.query(
            `SELECT u.*
             FROM users u
             WHERE LOWER(TRIM(u.email)) = $1 AND u.active = TRUE AND u.account_type = 'client'`,
            [uname]
          );
          if (byEmail.rowCount === 1) {
            resUser = byEmail;
          }
        }
        if (resUser.rowCount === 0 || !verifyPassword(pw, resUser.rows[0].password_hash)) {
          return send(401, { error: 'Invalid username or password.' });
        }
        const row = resUser.rows[0];
        if (row.account_type !== 'client') {
          return send(403, {
            error: 'This portal is for client accounts only. Team and admin workspaces are managed in Cash-Track.',
          });
        }

        const projects = await getClientProjects(row.id, row.company_id);
        const primaryProject = projects[0] || null;
        const token = signSessionToken(row.id, row.username, row.account_type, SESSION_MAX_AGE, row.session_version);
        const userObj = {
          id: row.id,
          username: row.username,
          displayName: row.display_name || row.username,
          email: row.email || '',
          collaborator: row.collaborator, avatar: row.avatar,
          accountType: row.account_type,
          role: row.account_type === 'developer' ? 'owner' : 'client',
          projectId: primaryProject ? primaryProject.id : null,
          projectSlug: primaryProject ? primaryProject.slug : null,
          projectName: primaryProject ? primaryProject.name : null,
          projects,
        };
        return send(
          200,
          { ok: true, user: userObj },
          'application/json',
          {
            'Set-Cookie': [
              makeCookie(SESSION_COOKIE, token, SESSION_MAX_AGE, secure),
              makeCookie('cr_session', '', 0, secure),
              makeCookie('cr_logged_out', '', 0, secure),
            ],
          }
        );
      }

      // Logout
      if (req.method === 'POST' && pathname === '/api/auth/logout') {
        if (req.headers['x-project-action'] !== '1') {
          return send(403, { error: 'Invalid request header' });
        }
        return send(
          200,
          { ok: true },
          'application/json',
          {
            'Set-Cookie': [
              makeCookie(SESSION_COOKIE, '', 0, secure),
              makeCookie('cr_session', '', 0, secure),
              makeCookie('cr_logged_out', '1', 86400, secure),
            ],
          }
        );
      }

      // All remaining API routes require authenticated user
      const user = await getAuthenticatedUser(req);
      if (!user) return send(401, { error: 'Please sign in to continue.' });

      if (['POST', 'PATCH', 'DELETE', 'PUT'].includes(req.method)) {
        if (req.headers['x-project-action'] !== '1') {
          return send(403, { error: 'Invalid request header' });
        }
      }

      // Client assigned projects list (for standalone project selector)
      if (req.method === 'GET' && pathname === '/api/client/projects') {
        if (user.accountType !== 'client') {
          return send(403, { error: 'Client account required.' });
        }
        const projects = await getClientProjects(user.id, user.companyId);
        return send(200, { projects });
      }

      // Personal portal credentials are independent of Workx billing access.
      if (pathname === '/api/profile' && req.method === 'PATCH') {
        const parsed = await readJsonBody(req, 400 * 1024);
        if (parsed.error) return send(parsed.code, { error: parsed.error });
        const { displayName, avatar } = parsed.data;
        if (typeof displayName !== 'string' || !displayName.trim() || displayName.trim().length > 80 ||
            typeof avatar !== 'string' || avatar.length > 350000) return send(400,{error:'Invalid profile.'});
        if (avatar) {
          const m = avatar.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
          const detected = m && detectImageType(Buffer.from(m[2],'base64'));
          if (!detected || detected.mime !== m[1]) return send(400,{error:'Choose a PNG, JPEG, WebP or GIF image under 250 KB.'});
        }
        await pool.query('UPDATE users SET display_name=$1,avatar=$2 WHERE id=$3 AND active',[displayName.trim(),avatar,user.id]);
        return send(200,{user:{...user,displayName:displayName.trim(),avatar}});
      }
      if (pathname === '/api/profile/password' && req.method === 'POST') {
        const parsed=await readJsonBody(req,4096);
        if(parsed.error) return send(parsed.code,{error:parsed.error});
        const {currentPassword,newPassword}=parsed.data;
        if(typeof currentPassword!=='string'||currentPassword.length>1024||typeof newPassword!=='string'||newPassword.length<12||newPassword.length>128)
          return send(400,{error:'Use a password of 12–128 characters.'});
        const changed=await withTransaction(async db=>{
          const row=(await db.query('SELECT password_hash FROM users WHERE id=$1 AND active FOR UPDATE',[user.id])).rows[0];
          if(!row||!verifyPassword(currentPassword,row.password_hash)) return false;
          await db.query('UPDATE users SET password_hash=$1,session_version=session_version+1 WHERE id=$2',[hashPassword(newPassword),user.id]);
          return true;
        });
        if(!changed) return send(403,{error:'Current password is incorrect.'});
        return send(200,{saved:true},'application/json',{'Set-Cookie':makeCookie(SESSION_COOKIE,'',0,secure)});
      }
      // ============================================================
      // DEVELOPER ADMIN ROUTES (/api/admin/...)
      // ============================================================
      if (pathname.startsWith('/api/admin/')) {
        if (user.accountType !== 'developer') {
          return send(403, { error: 'Developer access required.' });
        }

        // List all projects with live metrics
        if (req.method === 'GET' && pathname === '/api/admin/projects') {
          const r = await pool.query(`
            SELECT p.*,
              (SELECT count(*)::int FROM project_tasks t WHERE t.project_id = p.id) AS total_tasks,
              (SELECT count(*)::int FROM project_tasks t WHERE t.project_id = p.id AND t.status = 'done') AS done_tasks,
              (SELECT count(*)::int FROM project_tasks t WHERE t.project_id = p.id AND t.status = 'active') AS active_tasks,
              (SELECT count(DISTINCT m.user_id)::int
               FROM project_client_members m
               JOIN users u ON u.id = m.user_id
               WHERE m.project_id = p.id AND u.account_type = 'client' AND u.active = TRUE) AS client_count,
              (SELECT count(*)::int FROM collab_screenshots s WHERE s.project_id = p.id) AS screenshot_count,
              (SELECT count(*)::int FROM collab_messages m WHERE m.project_id = p.id) AS message_count,
              (SELECT count(*)::int FROM project_files f WHERE f.project_id = p.id) AS file_count
            FROM projects p WHERE p.company_id=$1
            ORDER BY p.created_at DESC
          `,[user.companyId]);
          return send(200, {
            smtpConfigured: await isSmtpConfigured(user?.companyId),
            aiConfigured: await isAiConfigured(user.companyId),
            aiModel: getConfiguredModel(),
            projects: r.rows.map(p => ({
              id: p.id,
              slug: p.slug,
              name: p.name,
              businessName: p.business_name,
              contactEmail: p.contact_email,
              intro: p.intro,
              logoPath: p.logo_path,
              accentColor: p.accent_color,
              references: Array.isArray(p.references_json) ? p.references_json : [],
              status: p.status,
              createdAt: p.created_at,
              updatedAt: p.updated_at,
              stats: {
                totalTasks: p.total_tasks,
                doneTasks: p.done_tasks,
                activeTasks: p.active_tasks,
                clientCount: p.client_count,
                screenshotCount: p.screenshot_count,
                messageCount: p.message_count,
                fileCount: p.file_count,
              },
            })),
          });
        }

        // API Keys management (Developer only)
        if (req.method === 'GET' && pathname === '/api/admin/api-keys') {
          const r = await pool.query(
            `SELECT k.id, k.name, k.key_prefix, k.scopes, k.project_id, k.created_by, k.last_used_at, k.expires_at, k.revoked, k.created_at,
                    p.slug AS project_slug, p.name AS project_name
             FROM api_keys k
             LEFT JOIN projects p ON p.id = k.project_id
             WHERE k.company_id=$1 ORDER BY k.id DESC`,[user.companyId]
          );
          return send(200, {
            baseUrl: getBaseUrl(req),
            apiKeys: r.rows.map(k => ({
              id: k.id,
              name: k.name,
              keyPrefix: k.key_prefix,
              scopes: Array.isArray(k.scopes) ? k.scopes : [],
              projectId: k.project_id,
              projectSlug: k.project_slug || null,
              projectName: k.project_name || null,
              createdBy: k.created_by,
              lastUsedAt: k.last_used_at,
              expiresAt: k.expires_at,
              revoked: k.revoked,
              createdAt: k.created_at,
            })),
          });
        }

        if (req.method === 'POST' && pathname === '/api/admin/api-keys') {
          const parsed = await readJsonBody(req);
          if (parsed.error) return send(parsed.code, { error: parsed.error });
          const name = typeof parsed.data.name === 'string' ? parsed.data.name.trim().slice(0, 80) : '';
          if (!name) return send(400, { error: 'Enter an API key name.' });

          const allowedScopes = new Set(['read', 'write', 'admin','storage','integrations']);
          const rawScopes = Array.isArray(parsed.data.scopes)
            ? [...new Set(parsed.data.scopes.filter(s => allowedScopes.has(s)))]
            : ['read'];

          let projectId = null;
          let projectSlug = null;
          let projectName = null;
          const reqSlug = typeof parsed.data.projectSlug === 'string' ? parsed.data.projectSlug.trim() : '';
          if (reqSlug) {
            const pRes = await pool.query('SELECT id, slug, name FROM projects WHERE slug = $1 AND company_id=$2', [reqSlug,user.companyId]);
            if (pRes.rowCount === 0) return send(404, { error: 'Target project not found.' });
            projectId = pRes.rows[0].id;
            projectSlug = pRes.rows[0].slug;
            projectName = pRes.rows[0].name;
          }

          const finalScopes = projectId
            ? rawScopes.filter(s => s === 'read' || s === 'write')
            : rawScopes;
          if (finalScopes.length === 0) {
            return send(400, { error: 'Select at least one valid scope (read, write, or admin).' });
          }

          const days = Number(parsed.data.expiresInDays);
          const expiresAt =
            Number.isFinite(days) && days > 0
              ? new Date(Date.now() + Math.min(days, 3650) * 24 * 60 * 60 * 1000).toISOString()
              : null;

          const rawKey = 'hc_live_' + randomBytes(24).toString('base64url');
          const keyPrefix = rawKey.slice(0, 14);
          const keyHash = sha256Hex(rawKey);

          const ins = await pool.query(
            `INSERT INTO api_keys(name, key_prefix, key_hash, scopes, project_id, created_by, expires_at,company_id)
             VALUES($1, $2, $3, $4, $5, $6, $7,$8)
             RETURNING id, name, key_prefix, scopes, project_id, created_by, last_used_at, expires_at, revoked, created_at`,
            [name, keyPrefix, keyHash, finalScopes, projectId, user.displayName || user.username, expiresAt,user.companyId]
          );
          const row = ins.rows[0];
          return send(200, {
            saved: true,
            rawKey,
            apiKey: {
              id: row.id,
              name: row.name,
              keyPrefix: row.key_prefix,
              scopes: row.scopes,
              projectId: row.project_id,
              projectSlug,
              projectName,
              createdBy: row.created_by,
              lastUsedAt: row.last_used_at,
              expiresAt: row.expires_at,
              revoked: row.revoked,
              createdAt: row.created_at,
            },
          });
        }

        const apiKeyDelMatch = pathname.match(/^\/api\/admin\/api-keys\/(\d+)$/);
        if (req.method === 'DELETE' && apiKeyDelMatch) {
          const kid = Number(apiKeyDelMatch[1]);
          const del = await pool.query('DELETE FROM api_keys WHERE id=$1 AND company_id=$2', [kid,user.companyId]);
          if (del.rowCount === 0) return send(404, { error: 'API key not found.' });
          return send(200, { deleted: true });
        }

        // AI Project & Milestone Generator (Developer only)
        if (req.method === 'POST' && pathname === '/api/admin/ai/generate') {
          if (!await isAiConfigured(user.companyId)) {
            return send(400, { error: 'Configure Gemini in Settings.' });
          }
          const parsed = await readJsonBody(req, MAX_AI_JSON_BYTES);
          if (parsed.error) return send(parsed.code, { error: parsed.error });
          const { mode = 'create', projectSlug = '', promptText = '', document = null } = parsed.data;

          const cleanPrompt = typeof promptText === 'string' ? promptText.trim() : '';
          const hasDoc = Boolean(document && typeof document.base64 === 'string' && document.base64.trim());
          if (!cleanPrompt && !hasDoc) {
            return send(400, {
              error: 'Provide plain-text project notes/instructions or import a document.',
            });
          }
          if (cleanPrompt.length > 150000) {
            return send(400, { error: 'Text input exceeds 150,000 characters.' });
          }

          let documentInfo = null;
          if (hasDoc) {
            const docBuf = Buffer.from(document.base64, 'base64');
            if (docBuf.length > MAX_DOC_BYTES) {
              return send(413, { error: 'Imported document exceeds the 16 MB limit.' });
            }
            try {
              documentInfo = await prepareDocumentPart({
                buffer: docBuf,
                filename: typeof document.filename === 'string' ? document.filename : 'document',
                mimeType: typeof document.mimeType === 'string' ? document.mimeType : '',
              });
            } catch (docErr) {
              return send(400, { error: docErr.message });
            }
          }

          let existingProject = null;
          let existingSections = [];
          if (mode === 'edit' && projectSlug) {
            const pRes = await pool.query('SELECT * FROM projects WHERE slug = $1 AND company_id=$2', [projectSlug,user.companyId]);
            if (pRes.rowCount === 0) return send(404, { error: 'Target project not found.' });
            const p = pRes.rows[0];
            const [sRes, tRes] = await Promise.all([
              pool.query(
                'SELECT id, name, group_name FROM project_sections WHERE project_id = $1 ORDER BY sort_order ASC, id ASC',
                [p.id]
              ),
              pool.query(
                'SELECT section_id, title FROM project_tasks WHERE project_id = $1 ORDER BY sort_order ASC, id ASC',
                [p.id]
              ),
            ]);
            const tasksBySec = new Map();
            for (const t of tRes.rows) {
              if (!tasksBySec.has(t.section_id)) tasksBySec.set(t.section_id, []);
              tasksBySec.get(t.section_id).push(t.title);
            }
            existingSections = sRes.rows.map(s => ({
              id: s.id,
              name: s.name,
              group: s.group_name,
              tasks: tasksBySec.get(s.id) || [],
            }));
            existingProject = {
              name: p.name,
              businessName: p.business_name,
              intro: p.intro,
              sections: existingSections,
            };
          }

          try {
            const generated = await generateProjectStructure({company:user.companyId,
              mode: mode === 'edit' ? 'edit' : 'create',
              promptText: cleanPrompt,
              documentInfo,
              existingProject,
            });

            const existingByLower = new Map(
              existingSections.map(s => [s.name.trim().toLowerCase(), s])
            );
            const annotatedSections = generated.sections.map(s => {
              const matched = existingByLower.get(s.name.trim().toLowerCase());
              return {
                ...s,
                matchedSectionId: matched ? matched.id : null,
                matchedSectionName: matched ? matched.name : null,
              };
            });

            return send(200, {
              ok: true,
              result: {
                ...generated,
                sections: annotatedSections,
                existingSections: existingSections.map(({ id, name, group }) => ({ id, name, group })),
              },
            });
          } catch (aiErr) {
            return send(502, { error: aiErr.message || 'AI generation failed.' });
          }
        }

        // Create a new project environment
        if (req.method === 'POST' && pathname === '/api/admin/projects') {
          const parsed = await readJsonBody(req);
          if (parsed.error) return send(parsed.code, { error: parsed.error });
          const { name, businessName, contactEmail, intro, accentColor, references, sections } =
            parsed.data;
          const cleanName = typeof name === 'string' ? name.trim().slice(0, 120) : '';
          if (!cleanName) return send(400, { error: 'Project name is required.' });

          let baseSlug = slugify(parsed.data.slug || cleanName);
          if (!baseSlug) baseSlug = 'project-' + randomBytes(3).toString('hex');
          let slug = baseSlug;
          let suffix = 2;
          while ((await pool.query('SELECT 1 FROM projects WHERE slug = $1', [slug])).rowCount > 0) {
            slug = `${baseSlug}-${suffix++}`;
          }

          const cleanRefs = Array.isArray(references)
            ? references
                .filter(pair => Array.isArray(pair) && pair.length >= 2)
                .map(([label, url]) => [String(label || '').trim().slice(0, 120), sanitizeUrl(url)])
                .filter(([label, url]) => label && url)
            : [];

          const project = await withTransaction(async client => {
            const pRes = await client.query(
              `INSERT INTO projects(slug, name, business_name, contact_email, intro, accent_color, references_json,company_id)
               VALUES($1, $2, $3, $4, $5, $6, $7, $8)
               RETURNING *`,
              [
                slug,
                cleanName,
                typeof businessName === 'string' ? businessName.trim().slice(0, 140) : '',
                typeof contactEmail === 'string' ? contactEmail.trim().slice(0, 160) : '',
                typeof intro === 'string' ? intro.trim().slice(0, 1000) : '',
                typeof accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(accentColor)
                  ? accentColor
                  : '#4F46E5',
                JSON.stringify(cleanRefs), user.companyId,
              ]
            );
            const p = pRes.rows[0];

            const secList = Array.isArray(sections) && sections.length > 0
              ? sections
              : [
                  {
                    name: 'Project kickoff',
                    group: 'Planning',
                    intro: '',
                    tasks: [
                      {
                        title: 'Confirm project scope and deliverables',
                        detail: 'Review milestones and sign off on initial implementation checklist.',
                        status: 'open',
                      },
                    ],
                  },
                ];

            let sOrder = 0;
            for (const s of secList) {
              const sName = typeof s?.name === 'string' ? s.name.trim().slice(0, 120) : '';
              if (!sName) continue;
              const sRes = await client.query(
                `INSERT INTO project_sections(project_id, name, group_name, intro, sort_order)
                 VALUES($1, $2, $3, $4, $5)
                 RETURNING id`,
                [
                  p.id,
                  sName,
                  typeof s.group === 'string' && s.group.trim() ? s.group.trim().slice(0, 80) : 'General',
                  typeof s.intro === 'string' ? s.intro.trim().slice(0, 600) : '',
                  sOrder++,
                ]
              );
              const sid = sRes.rows[0].id;
              let tOrder = 0;
              for (const t of Array.isArray(s.tasks) ? s.tasks : []) {
                const tTitle = typeof t?.title === 'string' ? t.title.trim().slice(0, 200) : '';
                if (!tTitle) continue;
                const st = ['open', 'active', 'done'].includes(t.status) ? t.status : 'open';
                await client.query(
                  `INSERT INTO project_tasks(project_id, section_id, title, detail, status, sort_order)
                   VALUES($1, $2, $3, $4, $5, $6)`,
                  [
                    p.id,
                    sid,
                    tTitle,
                    typeof t.detail === 'string' ? t.detail.trim().slice(0, 2000) : '',
                    st,
                    tOrder++,
                  ]
                );
              }
            }
            return p;
          });

          mkdirSync(path.join(clientsDir, slug), { recursive: true });
          return send(200, { saved: true, project: { id: project.id, slug: project.slug, name: project.name } });
        }

        // Project-specific admin routes: /api/admin/projects/:slug...
        const adminProjMatch = pathname.match(/^\/api\/admin\/projects\/([a-z0-9-]+)(\/.*)?$/);
        if (adminProjMatch) {
          const slug = adminProjMatch[1];
          const subPath = adminProjMatch[2] || '';
          const projRes = await pool.query('SELECT * FROM projects WHERE slug = $1 AND company_id=$2', [slug,user.companyId]);
          if (projRes.rowCount === 0) return send(404, { error: 'Project not found.' });
          const project = projRes.rows[0];

          // Update project metadata
          if (req.method === 'PATCH' && subPath === '') {
            const parsed = await readJsonBody(req);
            if (parsed.error) return send(parsed.code, { error: parsed.error });
            const d = parsed.data;
            const name =
              typeof d.name === 'string' && d.name.trim() ? d.name.trim().slice(0, 120) : project.name;
            const businessName =
              typeof d.businessName === 'string' ? d.businessName.trim().slice(0, 140) : project.business_name;
            const contactEmail =
              typeof d.contactEmail === 'string' ? d.contactEmail.trim().slice(0, 160) : project.contact_email;
            const intro =
              typeof d.intro === 'string' ? d.intro.trim().slice(0, 1000) : project.intro;
            const accentColor =
              typeof d.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(d.accentColor)
                ? d.accentColor
                : project.accent_color;
            const status = ['active', 'archived'].includes(d.status) ? d.status : project.status;
            const refs = Array.isArray(d.references)
              ? d.references
                  .filter(pair => Array.isArray(pair) && pair.length >= 2)
                  .map(([label, url]) => [String(label || '').trim().slice(0, 120), sanitizeUrl(url)])
                  .filter(([label, url]) => label && url)
              : project.references_json;

            await pool.query(
              `UPDATE projects
               SET name = $1, business_name = $2, contact_email = $3, intro = $4, accent_color = $5, references_json = $6, status = $7, updated_at = NOW()
               WHERE id = $8`,
              [name, businessName, contactEmail, intro, accentColor, JSON.stringify(refs), status, project.id]
            );
            return send(200, { saved: true });
          }

          // Delete project
          if (req.method === 'DELETE' && subPath === '') {
            const shots = await pool.query(
              'SELECT filename FROM collab_screenshots WHERE project_id = $1',
              [project.id]
            );
            await pool.query('DELETE FROM projects WHERE id = $1', [project.id]);
            for (const s of shots.rows) {
              const p = path.join(uploadsDir, s.filename);
              if (existsSync(p)) {
                try { unlinkSync(p); } catch {}
              }
            }
            deleteProjectFilesDirectory(filesDir, project.slug);
            return send(200, { deleted: true });
          }

          // Upload client logo for project
          if (req.method === 'POST' && subPath === '/logo') {
            const buf = await readBodyBuffer(req, MAX_LOGO_BYTES);
            if (!buf) return send(413, { error: 'Logo exceeds 6 MB limit.' });
            const detected = detectImageType(buf);
            if (!detected) {
              return send(400, { error: 'Logo must be a PNG, JPEG, WebP, or GIF image.' });
            }
            const dir = path.join(clientsDir, project.slug);
            mkdirSync(dir, { recursive: true });
            const fileName = `logo${detected.ext}`;
            writeFileSync(path.join(dir, fileName), buf);
            const logoPath = `/client-assets/${project.slug}/${fileName}?v=${Date.now()}`;
            await pool.query('UPDATE projects SET logo_path = $1, updated_at = NOW() WHERE id = $2', [
              logoPath,
              project.id,
            ]);
            return send(200, { saved: true, logoPath });
          }

          // Sections CRUD
          if (req.method === 'POST' && subPath === '/sections') {
            const parsed = await readJsonBody(req);
            if (parsed.error) return send(parsed.code, { error: parsed.error });
            const name = typeof parsed.data.name === 'string' ? parsed.data.name.trim().slice(0, 120) : '';
            if (!name) return send(400, { error: 'Section name is required.' });
            const group =
              typeof parsed.data.group === 'string' && parsed.data.group.trim()
                ? parsed.data.group.trim().slice(0, 80)
                : 'General';
            const intro = typeof parsed.data.intro === 'string' ? parsed.data.intro.trim().slice(0, 600) : '';
            const maxRes = await pool.query(
              'SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM project_sections WHERE project_id = $1',
              [project.id]
            );
            const ins = await pool.query(
              `INSERT INTO project_sections(project_id, name, group_name, intro, sort_order)
               VALUES($1, $2, $3, $4, $5) RETURNING id`,
              [project.id, name, group, intro, maxRes.rows[0].next_order]
            );
            return send(200, { saved: true, id: ins.rows[0].id });
          }

          const secMatch = subPath.match(/^\/sections\/(\d+)$/);
          if (secMatch) {
            const secId = Number(secMatch[1]);
            if (req.method === 'PATCH') {
              const parsed = await readJsonBody(req);
              if (parsed.error) return send(parsed.code, { error: parsed.error });
              const cur = await pool.query(
                'SELECT * FROM project_sections WHERE id = $1 AND project_id = $2',
                [secId, project.id]
              );
              if (cur.rowCount === 0) return send(404, { error: 'Section not found.' });
              const row = cur.rows[0];
              const name =
                typeof parsed.data.name === 'string' && parsed.data.name.trim()
                  ? parsed.data.name.trim().slice(0, 120)
                  : row.name;
              const group =
                typeof parsed.data.group === 'string' && parsed.data.group.trim()
                  ? parsed.data.group.trim().slice(0, 80)
                  : row.group_name;
              const intro =
                typeof parsed.data.intro === 'string' ? parsed.data.intro.trim().slice(0, 600) : row.intro;
              await pool.query(
                'UPDATE project_sections SET name = $1, group_name = $2, intro = $3 WHERE id = $4',
                [name, group, intro, secId]
              );
              return send(200, { saved: true });
            }
            if (req.method === 'DELETE') {
              await pool.query('DELETE FROM project_sections WHERE id = $1 AND project_id = $2', [
                secId,
                project.id,
              ]);
              return send(200, { deleted: true });
            }
          }

          // Tasks CRUD
          if (req.method === 'POST' && subPath === '/tasks') {
            const parsed = await readJsonBody(req);
            if (parsed.error) return send(parsed.code, { error: parsed.error });
            const sectionId = Number(parsed.data.sectionId);
            const title = typeof parsed.data.title === 'string' ? parsed.data.title.trim().slice(0, 200) : '';
            if (!sectionId || !title) {
              return send(400, { error: 'Section and task title are required.' });
            }
            const secCheck = await pool.query(
              'SELECT id FROM project_sections WHERE id = $1 AND project_id = $2',
              [sectionId, project.id]
            );
            if (secCheck.rowCount === 0) return send(404, { error: 'Section not found.' });
            const detail = typeof parsed.data.detail === 'string' ? parsed.data.detail.trim().slice(0, 2000) : '';
            const status = ['open', 'active', 'done'].includes(parsed.data.status)
              ? parsed.data.status
              : 'open';
            const maxRes = await pool.query(
              'SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM project_tasks WHERE section_id = $1',
              [sectionId]
            );
            const ins = await pool.query(
              `INSERT INTO project_tasks(project_id, section_id, title, detail, status, sort_order)
               VALUES($1, $2, $3, $4, $5, $6) RETURNING id`,
              [project.id, sectionId, title, detail, status, maxRes.rows[0].next_order]
            );
            return send(200, { saved: true, id: ins.rows[0].id });
          }

          const taskMatch = subPath.match(/^\/tasks\/(\d+)$/);
          if (taskMatch) {
            const taskId = Number(taskMatch[1]);
            if (req.method === 'PATCH') {
              const parsed = await readJsonBody(req);
              if (parsed.error) return send(parsed.code, { error: parsed.error });
              const cur = await pool.query(
                'SELECT * FROM project_tasks WHERE id = $1 AND project_id = $2',
                [taskId, project.id]
              );
              if (cur.rowCount === 0) return send(404, { error: 'Checklist item not found.' });
              const row = cur.rows[0];
              const title =
                typeof parsed.data.title === 'string' && parsed.data.title.trim()
                  ? parsed.data.title.trim().slice(0, 200)
                  : row.title;
              const detail =
                typeof parsed.data.detail === 'string'
                  ? parsed.data.detail.trim().slice(0, 2000)
                  : row.detail;
              const status = ['open', 'active', 'done'].includes(parsed.data.status)
                ? parsed.data.status
                : row.status;
              await pool.query(
                'UPDATE project_tasks SET title = $1, detail = $2, status = $3, updated_at = NOW() WHERE id = $4',
                [title, detail, status, taskId]
              );
              return send(200, { saved: true });
            }
            if (req.method === 'DELETE') {
              await pool.query('DELETE FROM project_tasks WHERE id = $1 AND project_id = $2', [
                taskId,
                project.id,
              ]);
              return send(200, { deleted: true });
            }
          }

          // Batch-import AI-generated milestone sections & checklist items into an existing project
          if (req.method === 'POST' && subPath === '/batch-import') {
            const parsed = await readJsonBody(req);
            if (parsed.error) return send(parsed.code, { error: parsed.error });
            const rawSections = Array.isArray(parsed.data.sections) ? parsed.data.sections : [];
            if (rawSections.length === 0) {
              return send(400, { error: 'Select at least one section with checklist items to import.' });
            }

            const stats = await withTransaction(async client => {
              const secRes = await client.query(
                'SELECT id, name FROM project_sections WHERE project_id = $1',
                [project.id]
              );
              const existingIds = new Set(secRes.rows.map(r => r.id));
              const existingByLower = new Map(
                secRes.rows.map(r => [r.name.trim().toLowerCase(), r.id])
              );

              const maxSecRes = await client.query(
                'SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM project_sections WHERE project_id = $1',
                [project.id]
              );
              let nextSecOrder = maxSecRes.rows[0].next_order;

              let sectionsCreated = 0;
              let sectionsUpdated = 0;
              let tasksAdded = 0;

              for (const sec of rawSections) {
                const sName = typeof sec?.name === 'string' ? sec.name.trim().slice(0, 120) : '';
                const sGroup =
                  typeof sec?.group === 'string' && sec.group.trim()
                    ? sec.group.trim().slice(0, 80)
                    : 'Delivery';
                const sIntro = typeof sec?.intro === 'string' ? sec.intro.trim().slice(0, 600) : '';
                const validTasks = (Array.isArray(sec?.tasks) ? sec.tasks : [])
                  .map(t => ({
                    title: typeof t?.title === 'string' ? t.title.trim().slice(0, 200) : '',
                    detail: typeof t?.detail === 'string' ? t.detail.trim().slice(0, 2000) : '',
                    status: ['open', 'active', 'done'].includes(t?.status) ? t.status : 'open',
                  }))
                  .filter(t => t.title);

                if (validTasks.length === 0) continue;

                let targetSecId = null;
                if (Number.isInteger(sec.targetSectionId) && existingIds.has(sec.targetSectionId)) {
                  targetSecId = sec.targetSectionId;
                } else if (sec.targetSectionId !== 'new' && sName && existingByLower.has(sName.toLowerCase())) {
                  targetSecId = existingByLower.get(sName.toLowerCase());
                }

                if (targetSecId) {
                  sectionsUpdated += 1;
                } else {
                  if (!sName) continue;
                  const insSec = await client.query(
                    `INSERT INTO project_sections(project_id, name, group_name, intro, sort_order)
                     VALUES($1, $2, $3, $4, $5)
                     RETURNING id`,
                    [project.id, sName, sGroup, sIntro, nextSecOrder++]
                  );
                  targetSecId = insSec.rows[0].id;
                  existingIds.add(targetSecId);
                  existingByLower.set(sName.toLowerCase(), targetSecId);
                  sectionsCreated += 1;
                }

                const maxTaskRes = await client.query(
                  'SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM project_tasks WHERE section_id = $1',
                  [targetSecId]
                );
                let nextTaskOrder = maxTaskRes.rows[0].next_order;

                for (const t of validTasks) {
                  await client.query(
                    `INSERT INTO project_tasks(project_id, section_id, title, detail, status, sort_order)
                     VALUES($1, $2, $3, $4, $5, $6)`,
                    [project.id, targetSecId, t.title, t.detail, t.status, nextTaskOrder++]
                  );
                  tasksAdded += 1;
                }
              }

              if (typeof parsed.data.updateIntro === 'string' && parsed.data.updateIntro.trim()) {
                await client.query(
                  'UPDATE projects SET intro = $1, updated_at = NOW() WHERE id = $2',
                  [parsed.data.updateIntro.trim().slice(0, 1000), project.id]
                );
              }

              if (Array.isArray(parsed.data.appendReferences) && parsed.data.appendReferences.length > 0) {
                const currentRefs = Array.isArray(project.references_json) ? project.references_json : [];
                const seenUrls = new Set(currentRefs.map(([, u]) => u));
                const merged = [...currentRefs];
                for (const pair of parsed.data.appendReferences) {
                  if (!Array.isArray(pair) || pair.length < 2) continue;
                  const l = String(pair[0] || '').trim().slice(0, 120);
                  const u = sanitizeUrl(pair[1]);
                  if (l && u && !seenUrls.has(u)) {
                    seenUrls.add(u);
                    merged.push([l, u]);
                  }
                }
                await client.query(
                  'UPDATE projects SET references_json = $1, updated_at = NOW() WHERE id = $2',
                  [JSON.stringify(merged), project.id]
                );
              }

              if (tasksAdded > 0) {
                const summaryParts = [];
                if (sectionsCreated > 0) {
                  summaryParts.push(`${sectionsCreated} new section${sectionsCreated === 1 ? '' : 's'}`);
                }
                if (sectionsUpdated > 0) {
                  summaryParts.push(`updated ${sectionsUpdated} existing section${sectionsUpdated === 1 ? '' : 's'}`);
                }
                summaryParts.push(`${tasksAdded} checklist item${tasksAdded === 1 ? '' : 's'}`);
                await client.query(
                  `INSERT INTO project_activity(project_id, task_id, role, author, kind, body)
                   VALUES($1, NULL, 'owner', $2, 'status', $3)`,
                  [
                    project.id,
                    user.displayName || user.username,
                    `AI Builder added ${summaryParts.join(', ')}.`,
                  ]
                );
              }

              return { sectionsCreated, sectionsUpdated, tasksAdded };
            });

            if (stats.tasksAdded === 0) {
              return send(400, { error: 'No valid checklist items were provided to import.' });
            }
            return send(200, { saved: true, ...stats });
          }

          // List client users & invite history for project
          if (req.method === 'GET' && subPath === '/users') {
            const [users, invitesRes] = await Promise.all([
              listProjectClients(project.id, user.companyId),
              pool.query(
                `SELECT id, recipient_email, created_by, viewed_at, expires_at, email_sent, email_error, created_at
                 FROM credential_invites
                 WHERE project_id = $1
                 ORDER BY id DESC
                 LIMIT 30`,
                [project.id]
              ),
            ]);
            return send(200, {
              smtpConfigured: await isSmtpConfigured(user?.companyId),
              users,
              invites: invitesRes.rows.map(i => ({
                id: i.id,
                recipientEmail: i.recipient_email,
                createdBy: i.created_by,
                viewedAt: i.viewed_at,
                expiresAt: i.expires_at,
                emailSent: i.email_sent,
                emailError: i.email_error,
                createdAt: i.created_at,
              })),
            });
          }

          // Unlink client user from project
          const userDelMatch = subPath.match(/^\/users\/(\d+)$/);
          if (req.method === 'DELETE' && userDelMatch) {
            const uid = Number(userDelMatch[1]);
            if (!(await unlinkEndClientFromProject(project.id, uid, user.companyId))) {
              return send(403, { error: 'Use Project teams to revoke a collaborator.' });
            }
            return send(200, { deleted: true, unlinked: true });
          }

          // Generate 1 or multiple client logins under one email & send one-time tokenized link
          if (req.method === 'POST' && subPath === '/invites') {
            const parsed = await readJsonBody(req);
            if (parsed.error) return send(parsed.code, { error: parsed.error });
            const recipientEmail =
              typeof parsed.data.recipientEmail === 'string'
                ? parsed.data.recipientEmail.trim().slice(0, 180)
                : '';
            if (!recipientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
              return send(400, { error: 'Enter a valid recipient email address.' });
            }

            const rawUsers = Array.isArray(parsed.data.users) ? parsed.data.users : [];
            if (rawUsers.length === 0 || rawUsers.length > 20) {
              return send(400, { error: 'Add between 1 and 20 client user logins.' });
            }

            const cleaned = [];
            const seenNames = new Set();
            for (const entry of rawUsers) {
              const rawU = typeof entry?.username === 'string' ? entry.username.trim() : '';
              if (!rawU) return send(400, { error: 'Every user needs a username or email.' });
              const uname = rawU.toLowerCase();
              if (!/^[a-z0-9._@+-]{2,120}$/.test(uname)) {
                return send(400, {
                  error: `Invalid username "${rawU}". Use letters, numbers, dots, hyphens, underscores, or an email address.`,
                });
              }
              if (seenNames.has(uname)) {
                return send(400, { error: `Duplicate username "${rawU}" in request.` });
              }
              seenNames.add(uname);
              const displayName =
                typeof entry?.displayName === 'string' && entry.displayName.trim()
                  ? entry.displayName.trim().slice(0, 80)
                  : rawU;
              cleaned.push({ username: uname, displayName });
            }

            const sendEmail = parsed.data.sendEmail !== false;
            const resetExistingPassword = parsed.data.resetExistingPassword === true;
            const linkMatchingProjects = parsed.data.linkMatchingProjects !== false;
            const rawToken = randomBytes(32).toString('base64url');
            const tokenHash = sha256Hex(rawToken);
            const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
            const generatedCredentials = [];
            const reusedUsers = [];
            const linkedOtherMap = new Map();

            try {
              await withTransaction(async client => {
                for (const item of cleaned) {
                  const existing = await client.query(
                    'SELECT id, username, display_name, email, account_type, project_id, company_id, workx_customer_id, collaborator FROM users WHERE LOWER(username) = $1',
                    [item.username]
                  );

                  let userRow = null;
                  if (existing.rowCount > 0) {
                    const row = existing.rows[0];
                    if (row.account_type !== 'client' || Number(row.company_id) !== Number(project.company_id) || row.collaborator) {
                      const err = new Error(
                        `Username "${item.username}" is already in use by another company or developer account.`
                      );
                      err.statusCode = 409;
                      throw err;
                    }
                    if (resetExistingPassword) {
                      const plainPassword = generateReadablePassword(16);
                      const pwHash = hashPassword(plainPassword);
                      const upd = await client.query(
                        'UPDATE users SET display_name = $1, email = $2, password_hash = $3, active = TRUE, session_version=session_version+1 WHERE id = $4 RETURNING *',
                        [item.displayName, recipientEmail, pwHash, row.id]
                      );
                      userRow = upd.rows[0];
                      generatedCredentials.push({
                        username: item.username,
                        displayName: item.displayName,
                        password: plainPassword,
                      });
                    } else {
                      const upd = await client.query(
                        'UPDATE users SET display_name = $1, email = CASE WHEN TRIM(email) = \'\' THEN $2 ELSE email END, active = TRUE WHERE id = $3 RETURNING *',
                        [item.displayName, recipientEmail, row.id]
                      );
                      userRow = upd.rows[0];
                      reusedUsers.push({
                        id: userRow.id,
                        username: userRow.username,
                        displayName: userRow.display_name || userRow.username,
                        email: userRow.email || recipientEmail,
                      });
                    }
                    await client.query(
                      `INSERT INTO project_client_members(project_id, user_id)
                       VALUES($1, $2) ON CONFLICT (project_id, user_id) DO NOTHING`,
                      [project.id, row.id]
                    );
                  } else {
                    const plainPassword = generateReadablePassword(16);
                    const pwHash = hashPassword(plainPassword);
                    const ins = await client.query(
                      `INSERT INTO users(username, display_name, email, password_hash, account_type, project_id, role, company_id, workx_customer_id)
                       VALUES($1, $2, $3, $4, 'client', $5, 'client', $6, $7)
                       RETURNING *`,
                      [
                        item.username,
                        item.displayName,
                        recipientEmail,
                        pwHash,
                        project.id,
                        project.company_id,
                        project.workx_customer_id ?? null,
                      ]
                    );
                    userRow = ins.rows[0];
                    await client.query(
                      `INSERT INTO project_client_members(project_id, user_id)
                       VALUES($1, $2) ON CONFLICT (project_id, user_id) DO NOTHING`,
                      [project.id, userRow.id]
                    );
                    generatedCredentials.push({
                      username: item.username,
                      displayName: item.displayName,
                      password: plainPassword,
                    });
                  }

                  if (linkMatchingProjects && userRow) {
                    const matchedProjects = await linkClientToMatchingProjects({
                      user: userRow,
                      companyId: project.company_id,
                      db: client,
                    });
                    for (const mp of matchedProjects) {
                      if (mp.id !== project.id) linkedOtherMap.set(mp.id, mp);
                    }
                  }
                }

                if (generatedCredentials.length > 0) {
                  const encryptedPayload = encryptInvitePayload({
                    projectName: project.name,
                    projectSlug: project.slug,
                    credentials: generatedCredentials,
                  });

                  await client.query(
                    `INSERT INTO credential_invites(token_hash, project_id, recipient_email, encrypted_payload, created_by, expires_at)
                     VALUES($1, $2, $3, $4, $5, $6)`,
                    [
                      tokenHash,
                      project.id,
                      recipientEmail,
                      encryptedPayload,
                      user.displayName || user.username,
                      expiresAt,
                    ]
                  );
                }
              });
            } catch (err) {
              if (err.statusCode === 409) return send(409, { error: err.message });
              throw err;
            }

            const baseUrl = getBaseUrl(req);
            const portalUrl = `${baseUrl}/`;
            const inviteUrl = generatedCredentials.length > 0 ? `${baseUrl}/invite/${rawToken}` : null;
            let emailResult = { sent: false, configured: await isSmtpConfigured(user?.companyId), error: '' };
            if (sendEmail) {
              if (generatedCredentials.length > 0) {
                emailResult = await sendCredentialInviteEmail({
                  company: project.company_id,
                  to: recipientEmail,
                  projectName: project.name,
                  businessName: project.business_name,
                  inviteUrl,
                  usernames: generatedCredentials.map(({ username, displayName }) => ({
                    username,
                    displayName,
                  })),
                });
                await pool.query(
                  'UPDATE credential_invites SET email_sent = $1, email_error = $2 WHERE token_hash = $3',
                  [emailResult.sent, emailResult.error || '', tokenHash]
                );
              } else if (reusedUsers.length > 0) {
                emailResult = await sendProjectAccessGrantedEmail({
                  company: project.company_id,
                  to: recipientEmail,
                  projectName: project.name,
                  businessName: project.business_name,
                  portalUrl,
                  usernames: reusedUsers.map(({ username, displayName }) => ({ username, displayName })),
                });
              }
            }

            return send(200, {
              saved: true,
              inviteUrl,
              portalUrl,
              linkedExistingOnly: generatedCredentials.length === 0 && reusedUsers.length > 0,
              reusedUsers,
              linkedOtherProjects: [...linkedOtherMap.values()],
              recipientEmail,
              userCount: generatedCredentials.length + reusedUsers.length,
              usernames: [
                ...generatedCredentials.map(c => c.username),
                ...reusedUsers.map(u => u.username),
              ],
              emailSent: emailResult.sent,
              emailError: emailResult.error,
              smtpConfigured: emailResult.configured,
              expiresAt: generatedCredentials.length > 0 ? expiresAt : null,
            });
          }
        }

        return send(404, { error: 'Unknown admin route' });
      }

      // ============================================================
      // PROJECT WORKSPACE ROUTES (/api/projects/:slug/...)
      // ============================================================
      const projMatch = pathname.match(/^\/api\/projects\/([a-z0-9-]+)(\/.*)?$/);
      if (projMatch) {
        const slug = projMatch[1];
        const subPath = projMatch[2] || '';
        const access = await resolveProjectAccess(user, slug);
        if (!access) return send(403, { error: 'Project not found or access denied.' });
        const { project, user: workspaceUser } = access;

        const upload = req.method === 'POST' && ['/files/upload', '/files/external', '/folders'].includes(subPath);
        const readSubmission = req.method === 'GET' && /^\/files\/\d+\/(content|preview)$/.test(subPath);
        const addChecklist = req.method === 'POST' && ['/milestones', '/subtasks'].includes(subPath);
        const scoped = workspaceUser.collaborator;
        const contributorId = scoped ? workspaceUser.id : null;
        if (scoped && (upload || readSubmission) && !await hasAssignment(pool, project, workspaceUser)) {
          return send(403, { error: 'Workstream assignment required.' });
        }
        const readState = req.method === 'GET' && subPath === '/state';
        const scopedMutation = scoped && !readState && !upload && !readSubmission;
        if (scopedMutation || (workspaceUser.role === 'client' && addChecklist)) {
          if (!['POST','PATCH','DELETE'].includes(req.method)) return send(403,{error:'Workstream permission required.'});
          const parsed = req.method==='DELETE' ? {data:{}} : await readJsonBody(req);
          if (parsed.error) return send(parsed.code,{error:parsed.error});
          const result = await withTransaction(db=>mutateWorkstream(db,project,workspaceUser,req.method,subPath,parsed.data));
          if(result.milestone) await notifyMilestoneCompleted({project,taskId:result.milestone.id,taskTitle:result.milestone.title,completedBy:user.displayName,portalUrl:getBaseUrl(req)+'/p/'+project.slug}).catch(err=>console.error('Milestone notification failed',err.message));
          return send(result.code,result.error?{error:result.error}:{saved:true});
        }
        const role = user.role;
        if (role==='client' && req.method!=='GET') {
          const allowUpload = project.client_upload && (upload || subPath === '/collab/upload');
          const comment=['/comments','/collab/messages','/collab/links'].includes(subPath);
          if (req.method!=='POST' || !(allowUpload || comment && project.client_comment)) {
            return send(403,{error:'Project permission required'});
          }
        }

        if (req.method === 'GET' && subPath === '/state') {
          const payload = await buildProjectState(project, workspaceUser);
          return send(200, payload);
        }

        // Screenshot binary upload
        if (req.method === 'POST' && subPath === '/collab/upload') {
          const buf = await readBodyBuffer(req, MAX_UPLOAD_BYTES);
          if (!buf) return send(413, { error: 'Screenshot exceeds 12 MB limit.' });
          if (buf.length === 0) return send(400, { error: 'Empty file upload.' });
          const detected = detectImageType(buf);
          if (!detected) {
            return send(400, { error: 'Only PNG, JPEG, WebP, or GIF images are supported.' });
          }

          const rawName =
            safeDecodeHeader(req.headers['x-filename'] || 'screenshot' + detected.ext)
              .replace(/[^a-zA-Z0-9._ -]/g, '_')
              .slice(0, 120) || 'screenshot' + detected.ext;
          const caption = safeDecodeHeader(req.headers['x-caption'] || '').trim().slice(0, 300);
          const author = sanitizeAuthor(safeDecodeHeader(req.headers['x-author'] || '')) || user.displayName;
          const silent = req.headers['x-silent'] === '1';

          const filename = `${Date.now()}-${randomBytes(6).toString('hex')}${detected.ext}`;
          const fullPath = path.join(uploadsDir, filename);
          writeFileSync(fullPath, buf);

          let inserted;
          try {
            inserted = await withTransaction(async client => {
              const sRes = await client.query(
                `INSERT INTO collab_screenshots(project_id, filename, original_name, mime_type, size_bytes, caption, role, author)
                 VALUES($1, $2, $3, $4, $5, $6, $7, $8)
                 RETURNING *`,
                [project.id, filename, rawName, detected.mime, buf.length, caption, role, author]
              );
              if (!silent) {
                await client.query(
                  `INSERT INTO project_activity(project_id, task_id, role, author, kind, body)
                   VALUES($1, NULL, $2, $3, 'collab', $4)`,
                  [
                    project.id,
                    role,
                    author,
                    caption
                      ? `Uploaded screenshot “${caption}” to gallery.`
                      : `Uploaded screenshot (${rawName}) to gallery.`,
                  ]
                );
              }
              return sRes.rows[0];
            });
          } catch (err) {
            try { unlinkSync(fullPath); } catch {}
            throw err;
          }

          return send(200, {
            saved: true,
            screenshot: {
              id: inserted.id,
              filename: inserted.filename,
              originalName: inserted.original_name,
              mimeType: inserted.mime_type,
              sizeBytes: inserted.size_bytes,
              caption: inserted.caption,
              role: inserted.role,
              author: inserted.author,
              createdAt: inserted.created_at,
              url: `/uploads/${inserted.filename}`,
            },
          });
        }

        // Delete checklist comment
        const delCommentMatch = subPath.match(/^\/comments\/(\d+)$/);
        if (req.method === 'DELETE' && delCommentMatch) {
          const cid = Number(delCommentMatch[1]);
          const r = await pool.query(
            'SELECT * FROM project_activity WHERE id = $1 AND project_id = $2',
            [cid, project.id]
          );
          if (r.rowCount === 0) return send(404, { error: 'Comment not found.' });
          const row = r.rows[0];
          if (row.kind !== 'comment' || row.task_id == null) {
            return send(400, { error: 'Only checklist comments can be deleted.' });
          }
          if (role !== 'owner' && row.role !== role) {
            return send(403, { error: 'You can only delete comments you posted.' });
          }
          await pool.query('DELETE FROM project_activity WHERE id = $1', [cid]);
          return send(200, { deleted: true });
        }

        // Delete subtask (developers only)
        const subtaskMatch = subPath.match(/^\/subtasks\/(\d+)$/);
        if (req.method === 'DELETE' && subtaskMatch) {
          if (user.accountType !== 'developer') {
            return send(403, { error: 'Only developers can modify checklist progress.' });
          }
          const id = Number(subtaskMatch[1]);
          const r = await pool.query(
            'SELECT * FROM task_subtasks WHERE id = $1 AND project_id = $2',
            [id, project.id]
          );
          if (r.rowCount === 0) return send(404, { error: 'Checklist item not found.' });
          await pool.query('DELETE FROM task_subtasks WHERE id = $1', [id]);
          return send(200, { deleted: true });
        }

        // Delete link
        const linkMatch = subPath.match(/^\/collab\/links\/(\d+)$/);
        if (req.method === 'DELETE' && linkMatch) {
          const id = Number(linkMatch[1]);
          const r = await pool.query(
            'SELECT * FROM collab_links WHERE id = $1 AND project_id = $2',
            [id, project.id]
          );
          if (r.rowCount === 0) return send(404, { error: 'Link not found.' });
          if (role !== 'owner' && r.rows[0].role !== role) {
            return send(403, { error: 'You can only remove links you added.' });
          }
          await pool.query('DELETE FROM collab_links WHERE id = $1', [id]);
          return send(200, { deleted: true });
        }

        // Delete chat message
        const msgMatch = subPath.match(/^\/collab\/messages\/(\d+)$/);
        if (req.method === 'DELETE' && msgMatch) {
          const id = Number(msgMatch[1]);
          const r = await pool.query(
            'SELECT * FROM collab_messages WHERE id = $1 AND project_id = $2',
            [id, project.id]
          );
          if (r.rowCount === 0) return send(404, { error: 'Message not found.' });
          if (role !== 'owner' && r.rows[0].role !== role) {
            return send(403, { error: 'You can only delete messages you sent.' });
          }
          await pool.query('DELETE FROM collab_messages WHERE id = $1', [id]);
          return send(200, { deleted: true });
        }

        // Delete screenshot
        const shotMatch = subPath.match(/^\/collab\/screenshots\/(\d+)$/);
        if (req.method === 'DELETE' && shotMatch) {
          const id = Number(shotMatch[1]);
          const r = await pool.query(
            'SELECT * FROM collab_screenshots WHERE id = $1 AND project_id = $2',
            [id, project.id]
          );
          if (r.rowCount === 0) return send(404, { error: 'Screenshot not found.' });
          if (role !== 'owner' && r.rows[0].role !== role) {
            return send(403, { error: 'You can only delete screenshots you uploaded.' });
          }
          await pool.query('DELETE FROM collab_screenshots WHERE id = $1', [id]);
          const fullPath = path.join(uploadsDir, r.rows[0].filename);
          if (existsSync(fullPath)) {
            try { unlinkSync(fullPath); } catch {}
          }
          return send(200, { deleted: true });
        }

        // ============================================================
        // PROJECT FILES & INTEGRATED DOCUMENT BROWSER ROUTES
        // ============================================================
        if (req.method === 'GET' && subPath === '/files') {
          const r = await pool.query(
            'SELECT * FROM project_files WHERE project_id = $1 ORDER BY id DESC',
            [project.id]
          );
          return send(200, {
            files: r.rows.filter(f=>role==='owner'||f.shared).map(row => serializeProjectFile(row, project.slug, '/api/projects')),
          });
        }

        // Project Folders CRUD
        if (req.method === 'POST' && subPath === '/folders') {
          const parsed = await readJsonBody(req);
          if (parsed.error) return send(parsed.code, { error: parsed.error });
          const d = parsed.data;
          const author = role === 'owner' ? sanitizeAuthor(d.author) || user.displayName : user.displayName;
          try {
            const folder = await createProjectFolder({
              project,
              contributorId,
              parentId: d.parentId ?? null,
              name: d.name,
              category: d.category || 'General',
              description: d.description || '',
              shared: role === 'client' ? true : Boolean(d.shared),
              role,
              author,
            });
            return send(200, { saved: true, folder });
          } catch (err) {
            return send(400, { error: err.message || 'Unable to create folder.' });
          }
        }

        const folderItemMatch = subPath.match(/^\/folders\/(\d+)$/);
        if (folderItemMatch) {
          const folderId = Number(folderItemMatch[1]);
          if (req.method === 'PATCH') {
            const existingRes = await pool.query(
              'SELECT id, role FROM project_folders WHERE id = $1 AND project_id = $2',
              [folderId, project.id]
            );
            if (existingRes.rowCount === 0) return send(404, { error: 'Folder not found.' });
            if (role !== 'owner' && existingRes.rows[0].role !== role) {
              return send(403, { error: 'You can only rename folders you created.' });
            }
            const parsed = await readJsonBody(req);
            if (parsed.error) return send(parsed.code, { error: parsed.error });
            const d = parsed.data;
            const folder = await updateProjectFolder({
              project,
              folderId,
              name: d.name,
              parentId: d.parentId,
              category: d.category,
              description: d.description,
              shared: role === 'owner' && typeof d.shared === 'boolean' ? d.shared : undefined,
              applyShareToFiles: role === 'owner' && d.applyShareToFiles === true,
            });
            if (!folder) return send(404, { error: 'Folder not found.' });
            return send(200, { saved: true, folder });
          }
          if (req.method === 'DELETE') {
            if (role !== 'owner') return send(403, { error: 'Only developers can delete folders.' });
            const ok = await deleteProjectFolder({ project, folderId });
            if (!ok) return send(404, { error: 'Folder not found.' });
            return send(200, { deleted: true });
          }
        }

        if (req.method === 'POST' && subPath === '/files/upload') {
          const buf = await readBodyBuffer(req, MAX_PROJECT_FILE_BYTES);
          if (!buf) return send(413, { error: 'File exceeds 25 MB limit.' });
          const rawName = safeDecodeHeader(req.headers['x-filename'] || 'file');
          const title = safeDecodeHeader(req.headers['x-title'] || '');
          const category = safeDecodeHeader(req.headers['x-category'] || 'General');
          const description = safeDecodeHeader(req.headers['x-description'] || '');
          const folderId = parseFolderId(req.headers['x-folder-id']);
          const shared = req.headers['x-shared'] === '1' || req.headers['x-shared'] === 'true';
          const author = role === 'owner' ? sanitizeAuthor(safeDecodeHeader(req.headers['x-author'] || '')) || user.displayName : user.displayName;
          try {
            const file = await createUploadedProjectFile({
              filesDir,
              project,
              contributorId,
              buffer: buf,
              originalName: rawName,
              mimeType: String(req.headers['content-type'] || ''),
              title,
              description,
              category,
              folderId,
              shared,
              role,
              author,
              apiPrefix: '/api/projects',
            });
            return send(200, { saved: true, file });
          } catch (err) {
            return send(400, { error: 'Unable to upload file.' });
          }
        }

        if (req.method === 'POST' && subPath === '/files/external') {
          const parsed = await readJsonBody(req);
          if (parsed.error) return send(parsed.code, { error: parsed.error });
          const d = parsed.data;
          const author = role === 'owner' ? sanitizeAuthor(d.author) || user.displayName : user.displayName;
          try {
            const file = await createExternalProjectFile({
              project,
              contributorId,
              url: d.url,
              title: d.title || '',
              description: d.description || '',
              category: d.category || 'General',
              folderId: d.folderId ?? null,
              shared: d.shared === true,
              role,
              author,
              apiPrefix: '/api/projects',
            });
            return send(200, { saved: true, file });
          } catch (err) {
            return send(400, { error: err.message || 'Invalid document URL.' });
          }
        }

        const fileItemMatch = subPath.match(/^\/files\/(\d+)(\/content|\/preview)?$/);
        if (fileItemMatch) {
          const fileId = Number(fileItemMatch[1]);
          const fileAction = fileItemMatch[2] || '';
          const fRes = await pool.query(
            'SELECT * FROM project_files WHERE id = $1 AND project_id = $2',
            [fileId, project.id]
          );
          if (fRes.rowCount === 0) return send(404, { error: 'File not found.' });
          const row = fRes.rows[0];
          if (!canReadSubmission(row, workspaceUser)) return send(403,{error:'Private file'});

          if (req.method === 'GET' && fileAction === '/content') {
            if (row.source_type !== 'upload') {
              return send(400, { error: 'External links do not have downloadable binary content.' });
            }
            const fullPath = getDiskPathForFile(filesDir, row.filename);
            if (!row.object_key && (!fullPath || !existsSync(fullPath))) {
              return send(404, { error: 'File missing on disk.' });
            }
            const forceDownload = urlObj.searchParams.get('download') === '1';
            const baseMime = String(row.mime_type || 'application/octet-stream')
              .split(';')[0]
              .trim()
              .toLowerCase();
            const canInline = !forceDownload && SAFE_INLINE_MIMES.has(baseMime);
            const safeDispName = String(row.original_name || 'download').replace(/["\r\n\\]/g, '_');

            if (row.object_key) {
              const url=await signedDownload(project.company_id,row,`${canInline?'inline':'attachment'}; filename="${safeDispName}"`);
              res.writeHead(302,{'Location':url,'Cache-Control':'private, no-store'});
              return res.end();
            }
            res.writeHead(200, {
              'Content-Type': row.mime_type || 'application/octet-stream',
              'Content-Disposition': `${canInline ? 'inline' : 'attachment'}; filename="${safeDispName}"`,
              'Cache-Control': 'private, max-age=300',
              'X-Content-Type-Options': 'nosniff',
              'X-Frame-Options': 'SAMEORIGIN',
            });
            res.end(readFileSync(fullPath));
            return;
          }

          if (req.method === 'GET' && fileAction === '/preview') {
            try {
              const preview = await buildFilePreview(row, filesDir, project.slug, '/api/projects');
              return send(200, {
                file: serializeProjectFile(row, project.slug, '/api/projects'),
                preview,
              });
            } catch (err) {
              return send(404, { error: 'Preview unavailable' });
            }
          }

          if (req.method === 'PATCH' && fileAction === '') {
            if (role !== 'owner' && row.role !== role) {
              return send(403, { error: 'You can only edit files you uploaded.' });
            }
            const parsed = await readJsonBody(req);
            if (parsed.error) return send(parsed.code, { error: parsed.error });
            const title =
              typeof parsed.data.title === 'string' && parsed.data.title.trim()
                ? parsed.data.title.trim().slice(0, 160)
                : row.title;
            const description =
              typeof parsed.data.description === 'string'
                ? parsed.data.description.trim().slice(0, 1000)
                : row.description;
            const category =
              parsed.data.category !== undefined
                ? sanitizeFileCategory(parsed.data.category)
                : row.category;
            let nextFolderId = row.folder_id;
            if ('folderId' in parsed.data) {
              const pf = parseFolderId(parsed.data.folderId);
              if (pf === null) nextFolderId = null;
              else {
                const fc = await pool.query(
                  'SELECT id FROM project_folders WHERE id = $1 AND project_id = $2',
                  [pf, project.id]
                );
                if (fc.rowCount > 0) nextFolderId = pf;
              }
            }
            let nextOriginalName = row.original_name;
            if (row.source_type === 'upload' && title !== row.title) {
              const safeBase = title.replace(/[\\/\u0000-\u001f\u007f]+/g, '_').trim().slice(0, 180);
              const ext = String(row.file_ext || '').trim();
              if (safeBase) {
                nextOriginalName =
                  ext && !safeBase.toLowerCase().endsWith(ext.toLowerCase())
                    ? `${safeBase}${ext}`
                    : safeBase;
              }
            }
            const nextShared =
              role === 'owner' && typeof parsed.data.shared === 'boolean'
                ? parsed.data.shared
                : null;
            const upd = await pool.query(
              'UPDATE project_files SET title = $1, description = $2, category = $3, folder_id = $4, shared = coalesce($6, shared), original_name = $7, updated_at = NOW() WHERE id = $5 RETURNING *',
              [title, description, category, nextFolderId, fileId, nextShared, nextOriginalName]
            );
            return send(200, {
              saved: true,
              file: serializeProjectFile(upd.rows[0], project.slug, '/api/projects'),
            });
          }

          if (req.method === 'DELETE' && fileAction === '') {
            if (role !== 'owner' && row.role !== role) {
              return send(403, { error: 'You can only delete files you uploaded.' });
            }
            if (row.object_key) await removeObject(project.company_id,row.object_key);
            await pool.query('DELETE FROM project_files WHERE id = $1', [fileId]);
            if (row.source_type === 'upload' && row.filename) {
              const fullPath = getDiskPathForFile(filesDir, row.filename);
              if (fullPath && existsSync(fullPath)) {
                try { unlinkSync(fullPath); } catch {}
              }
            }
            return send(200, { deleted: true });
          }
        }

        // JSON mutation routes below
        const parsed = await readJsonBody(req);
        if (parsed.error) return send(parsed.code, { error: parsed.error });
        const v = parsed.data;
        const author = user.displayName;

        // Update task status (developers only: Owner & Editor)
        if (req.method === 'POST' && subPath === '/status') {
          if (user.accountType !== 'developer') {
            return send(403, { error: 'Only developers can update progress status.' });
          }
          const taskId = Number(v.taskId);
          if (!taskId || !['open', 'active', 'done'].includes(v.status)) {
            return send(400, { error: 'Invalid task or status value.' });
          }
          const tRes = await pool.query(
            'SELECT id, title, status FROM project_tasks WHERE id = $1 AND project_id = $2',
            [taskId, project.id]
          );
          if (tRes.rowCount === 0) return send(404, { error: 'Checklist item not found.' });
          const prevTask = tRes.rows[0];
          const label = { open: 'not started', active: 'in progress', done: 'completed' }[v.status];
          await withTransaction(async client => {
            await client.query(
              'UPDATE project_tasks SET status = $1, updated_at = NOW() WHERE id = $2',
              [v.status, taskId]
            );
            await client.query(
              `INSERT INTO project_activity(project_id, task_id, role, author, kind, body)
               VALUES($1, $2, $3, $4, 'status', $5)`,
              [project.id, taskId, role, author, `Marked item as ${label}.`]
            );
          });
          let milestoneNotification = null;
          if (v.status === 'done' && prevTask.status !== 'done') {
            milestoneNotification = await notifyMilestoneCompleted({
              project,
              taskId,
              taskTitle: prevTask.title,
              completedBy: author,
              portalUrl: `${getBaseUrl(req)}/p/${project.slug}`,
            }).catch(() => null);
          }
          return send(200, { saved: true, milestoneNotification });
        }

        // Post checklist comment
        if (req.method === 'POST' && subPath === '/comments') {
          const taskId = Number(v.taskId);
          const body = typeof v.body === 'string' ? v.body.trim() : '';
          if (!taskId || !body || body.length > 2000) {
            return send(400, { error: 'Enter a comment between 1 and 2,000 characters.' });
          }
          const tRes = await pool.query(
            'SELECT id FROM project_tasks WHERE id = $1 AND project_id = $2',
            [taskId, project.id]
          );
          if (tRes.rowCount === 0 || !(await taskAccess(pool,project,user,taskId))) return send(404, { error: 'Checklist item not found.' });
          await pool.query(
            `INSERT INTO project_activity(project_id, task_id, role, author, kind, body)
             VALUES($1, $2, $3, $4, 'comment', $5)`,
            [project.id, taskId, role, author, body]
          );
          return send(200, { saved: true });
        }

        // Add subtask (developers only)
        if (req.method === 'POST' && subPath === '/subtasks') {
          if (user.accountType !== 'developer') {
            return send(403, { error: 'Only developers can modify checklist progress.' });
          }
          const taskId = Number(v.taskId);
          const title = typeof v.title === 'string' ? v.title.trim() : '';
          if (!taskId || !title || title.length > 240) {
            return send(400, { error: 'Checklist item must be 1–240 characters.' });
          }
          const tRes = await pool.query(
            'SELECT id FROM project_tasks WHERE id = $1 AND project_id = $2',
            [taskId, project.id]
          );
          if (tRes.rowCount === 0) return send(404, { error: 'Checklist item not found.' });
          await withTransaction(async client => {
            await client.query(
              `INSERT INTO task_subtasks(project_id, task_id, title, done, role, author)
               VALUES($1, $2, $3, FALSE, $4, $5)`,
              [project.id, taskId, title, role, author]
            );
            await client.query(
              `INSERT INTO project_activity(project_id, task_id, role, author, kind, body)
               VALUES($1, $2, $3, $4, 'subtask', $5)`,
              [project.id, taskId, role, author, `Added checklist item: “${title}”.`]
            );
          });
          return send(200, { saved: true });
        }

        // Toggle subtask (developers only)
        if (req.method === 'PATCH' && subtaskMatch) {
          if (user.accountType !== 'developer') {
            return send(403, { error: 'Only developers can modify checklist progress.' });
          }
          const id = Number(subtaskMatch[1]);
          const r = await pool.query(
            'SELECT * FROM task_subtasks WHERE id = $1 AND project_id = $2',
            [id, project.id]
          );
          if (r.rowCount === 0) return send(404, { error: 'Checklist item not found.' });
          const done = Boolean(v.done);
          await withTransaction(async client => {
            await client.query(
              'UPDATE task_subtasks SET done = $1, updated_at = NOW() WHERE id = $2',
              [done, id]
            );
            await client.query(
              `INSERT INTO project_activity(project_id, task_id, role, author, kind, body)
               VALUES($1, $2, $3, $4, 'subtask', $5)`,
              [
                project.id,
                r.rows[0].task_id,
                role,
                author,
                `${done ? 'Checked off' : 'Reopened'} checklist item: “${r.rows[0].title}”.`,
              ]
            );
          });
          return send(200, { saved: true });
        }

        // Update screenshot caption
        if (req.method === 'PATCH' && shotMatch) {
          const id = Number(shotMatch[1]);
          const caption = typeof v.caption === 'string' ? v.caption.trim().slice(0, 300) : '';
          await pool.query(
            'UPDATE collab_screenshots SET caption = $1 WHERE id = $2 AND project_id = $3',
            [caption, id, project.id]
          );
          return send(200, { saved: true });
        }

        // Post chat message
        if (req.method === 'POST' && subPath === '/collab/messages') {
          const body = typeof v.body === 'string' ? v.body.trim() : '';
          if (body.length > 4000) return send(400, { error: 'Message cannot exceed 4,000 characters.' });
          let linkUrl = '';
          if (v.linkUrl && String(v.linkUrl).trim()) {
            const clean = sanitizeUrl(String(v.linkUrl));
            if (!clean) return send(400, { error: 'Link URL must start with http:// or https://' });
            linkUrl = clean;
          }
          const linkTitle = typeof v.linkTitle === 'string' ? v.linkTitle.trim().slice(0, 140) : '';
          const screenshotIds = Array.isArray(v.screenshotIds)
            ? v.screenshotIds.filter(n => Number.isInteger(n) && n > 0).slice(0, 10)
            : [];
          const { storedMentions, storedReferences, recipientTargets } =
            await resolveChatMentionsAndRefs({
              project,
              role,
              body,
              rawMentions: v.mentions,
              rawReferences: v.references,
            });
          if (!body && !linkUrl && screenshotIds.length === 0 && storedReferences.length === 0) {
            return send(400, { error: 'Enter a message, attach a screenshot, reference a file, or include a link.' });
          }

          await withTransaction(async client => {
            const mRes = await client.query(
              `INSERT INTO collab_messages(project_id, role, author, body, link_url, link_title, mentions_json, references_json)
               VALUES($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
              [
                project.id,
                role,
                author,
                body,
                linkUrl,
                linkTitle,
                JSON.stringify(storedMentions),
                JSON.stringify(storedReferences),
              ]
            );
            const mid = mRes.rows[0].id;
            for (const sid of screenshotIds) {
              await client.query(
                `UPDATE collab_screenshots
                 SET message_id = $1, caption = CASE WHEN caption = '' THEN $2 ELSE caption END
                 WHERE id = $3 AND project_id = $4 AND message_id IS NULL`,
                [mid, body.slice(0, 180), sid, project.id]
              );
            }
            if (v.saveToLinks && linkUrl) {
              const title = linkTitle || new URL(linkUrl).hostname;
              await client.query(
                `INSERT INTO collab_links(project_id, title, url, category, note, role, author)
                 VALUES($1, $2, $3, 'General', $4, $5, $6)`,
                [project.id, title, linkUrl, body.slice(0, 300), role, author]
              );
            }
            const parts = [];
            if (body) parts.push(body.length > 140 ? body.slice(0, 137) + '…' : body);
            if (screenshotIds.length) {
              parts.push(`attached ${screenshotIds.length} screenshot${screenshotIds.length > 1 ? 's' : ''}`);
            }
            if (storedReferences.length) {
              parts.push(`referenced ${storedReferences.length} item${storedReferences.length > 1 ? 's' : ''}`);
            }
            if (linkUrl) parts.push(`shared link ${linkTitle || linkUrl}`);
            await client.query(
              `INSERT INTO project_activity(project_id, task_id, role, author, kind, body)
               VALUES($1, NULL, $2, $3, 'collab', $4)`,
              [project.id, role, author, `Collab chat: ${parts.join(' · ')}`]
            );
          });
          const mentionNotification = await dispatchMentionEmails({
            project,
            senderName: author,
            messageBody: body,
            portalUrl: `${getBaseUrl(req)}/p/${project.slug}`,
            recipientTargets,
            references: storedReferences,
          }).catch(() => null);
          return send(200, { saved: true, mentionNotification });
        }

        // Add shared link
        if (req.method === 'POST' && subPath === '/collab/links') {
          const cleanUrl = sanitizeUrl(v.url);
          if (!cleanUrl) return send(400, { error: 'Enter a valid http:// or https:// URL.' });
          const title =
            typeof v.title === 'string' && v.title.trim()
              ? v.title.trim().slice(0, 140)
              : new URL(cleanUrl).hostname;
          const category = ALLOWED_CATEGORIES.has(v.category) ? v.category : 'General';
          const note = typeof v.note === 'string' ? v.note.trim().slice(0, 400) : '';

          await withTransaction(async client => {
            await client.query(
              `INSERT INTO collab_links(project_id, title, url, category, note, role, author)
               VALUES($1, $2, $3, $4, $5, $6, $7)`,
              [project.id, title, cleanUrl, category, note, role, author]
            );
            if (v.shareInChat) {
              await client.query(
                `INSERT INTO collab_messages(project_id, role, author, body, link_url, link_title)
                 VALUES($1, $2, $3, $4, $5, $6)`,
                [project.id, role, author, note || `Shared a ${category.toLowerCase()} link.`, cleanUrl, title]
              );
            }
            await client.query(
              `INSERT INTO project_activity(project_id, task_id, role, author, kind, body)
               VALUES($1, NULL, $2, $3, 'collab', $4)`,
              [project.id, role, author, `Added shared link “${title}” (${category}).`]
            );
          });
          return send(200, { saved: true });
        }
      }

      return send(404, { error: 'Unknown API route' });
    }

    // 4. Static React build files (dist/ or public/ fallback)
    if (req.method === 'GET' || req.method === 'HEAD') {
      const safeRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      if (!safeRel.includes('..')) {
        for (const baseDir of [distDir, publicDir]) {
          const candidate = path.join(baseDir, safeRel);
          if (existsSync(candidate) && statSync(candidate).isFile()) {
            const ext = path.extname(candidate).toLowerCase();
            const mime = MIME_BY_EXT[ext] || 'application/octet-stream';
            const cache = safeRel.startsWith('assets/') || safeRel.startsWith('fonts/')
              ? 'public, max-age=31536000, immutable'
              : 'no-store';
            return sendFile(res, candidate, mime, cache);
          }
        }
      }

      // SPA fallback to dist/index.html
      const indexFile = path.join(distDir, 'index.html');
      if (existsSync(indexFile)) {
        return sendFile(res, indexFile, 'text/html; charset=utf-8', 'no-store');
      }
      return send(503, { error: 'Frontend build not found. Run npm run build.' });
    }

    return send(404, { error: 'Not found' });
  } catch (err) {
    console.error('Server error:', err.name);
    return send(500, { error: 'Internal server error' });
  }
});

const port = Number(process.env.PORT || 3080);
const host = process.env.HOST || '127.0.0.1';
server.listen(port, host, () => {
  console.log(`Hookitup Colab listening on http://${host}:${port}`);
});
