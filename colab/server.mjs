import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, unlinkSync, existsSync, mkdirSync } from 'node:fs';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const base = new URL('./', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('plan.json', base), 'utf8'));
const taskIds = new Set(plan.sections.flatMap(s => s.tasks.map(t => t.id)));

const accountDefs = [
  { username: 'owner', env: 'OWNER_PASSWORD', role: 'owner', name: '' },
  { username: 'client', env: 'CLIENT_PASSWORD', role: 'client', name: '' },
  { username: 'mike', env: 'MIKE_PASSWORD', role: 'owner', name: 'Mike' },
  { username: 'editor', env: 'EDITOR_PASSWORD', role: 'owner', name: 'Editor' },
  { username: 'nicky', env: 'NICKY_PASSWORD', role: 'owner', name: 'Nicky' },
];

const accounts = new Map();
const seenPasswords = new Set();
for (const def of accountDefs) {
  const password = process.env[def.env];
  if (!password || password.length < 12) {
    throw Error(`Set ${def.env} (at least 12 characters).`);
  }
  if (seenPasswords.has(password)) {
    throw Error('All user passwords in .env must be distinct.');
  }
  seenPasswords.add(password);
  accounts.set(def.username, { ...def, password });
}

const SESSION_COOKIE = 'cr_session';
const LOGOUT_COOKIE = 'cr_logged_out';
const SESSION_MAX_AGE = 30 * 24 * 60 * 60; // 30 days
const sessionSecret = createHash('sha256')
  .update('cr-session-v1:' + [...accounts.values()].map(a => `${a.username}:${a.password}`).join('|'))
  .digest();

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

function signSessionToken(username) {
  const payload = Buffer.from(
    JSON.stringify({ u: username, exp: Date.now() + SESSION_MAX_AGE * 1000 })
  ).toString('base64url');
  const sig = createHmac('sha256', sessionSecret).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = createHmac('sha256', sessionSecret).update(payload).digest('base64url');
  if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    return null;
  }
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data || typeof data.u !== 'string' || typeof data.exp !== 'number' || data.exp < Date.now()) {
      return null;
    }
    return accounts.get(data.u) || null;
  } catch {
    return null;
  }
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

function authenticateRequest(req) {
  const cookies = parseCookies(req.headers.cookie);
  const fromSession = verifySessionToken(cookies[SESSION_COOKIE]);
  if (fromSession) return fromSession;

  if (cookies[LOGOUT_COOKIE] === '1') return null;

  const rawAuth = req.headers.authorization || '';
  if (!/^Basic /i.test(rawAuth)) return null;
  const decoded = Buffer.from(rawAuth.replace(/^Basic /i, ''), 'base64').toString();
  const sep = decoded.indexOf(':');
  if (sep < 0) return null;
  const username = decoded.slice(0, sep).trim().toLowerCase();
  const account = accounts.get(username);
  if (!account) return null;
  if (!timingSafeEqual(digest(decoded.slice(sep + 1)), digest(account.password))) return null;
  return account;
}

const dataDir = process.env.DATA_DIR || fileURLToPath(new URL('data/', base));
const uploadsDir = process.env.UPLOADS_DIR || fileURLToPath(new URL('uploads/', base));
mkdirSync(dataDir, { recursive: true });
mkdirSync(uploadsDir, { recursive: true });

const db = new DatabaseSync(path.join(dataDir, 'status.sqlite'));
db.exec(`
  PRAGMA journal_mode=WAL;
  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    status TEXT
  );
  CREATE TABLE IF NOT EXISTS activity (
    id INTEGER PRIMARY KEY,
    task TEXT,
    role TEXT,
    body TEXT,
    date TEXT
  );
  CREATE TABLE IF NOT EXISTS subtasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task TEXT NOT NULL,
    title TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0,
    role TEXT NOT NULL,
    author TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS collab_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    role TEXT NOT NULL,
    author TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    link_url TEXT NOT NULL DEFAULT '',
    link_title TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS collab_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    url TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'General',
    note TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL,
    author TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS collab_screenshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    filename TEXT NOT NULL UNIQUE,
    original_name TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    caption TEXT NOT NULL DEFAULT '',
    message_id INTEGER,
    role TEXT NOT NULL,
    author TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
`);

// Safe incremental migrations for existing activity table
const activityCols = new Set(db.prepare('PRAGMA table_info(activity)').all().map(c => c.name));
if (!activityCols.has('kind')) {
  db.exec("ALTER TABLE activity ADD COLUMN kind TEXT NOT NULL DEFAULT 'comment'");
}
if (!activityCols.has('author')) {
  db.exec("ALTER TABLE activity ADD COLUMN author TEXT NOT NULL DEFAULT ''");
}

function digest(s) {
  return createHash('sha256').update(s).digest();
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

function detectImageType(buf) {
  if (buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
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
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', ext: '.jpg' };
  }
  // GIF: GIF87a or GIF89a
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
  // WebP: RIFF....WEBP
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

const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

const publicAssets = new Map([
  ['/style.css', ['static/style.css', 'text/css; charset=utf-8']],
  ['/logo.png', ['static/logo.png', 'image/png']],
  ['/fonts/plus-jakarta-sans-latin.woff2', ['static/fonts/plus-jakarta-sans-latin.woff2', 'font/woff2']],
  ['/fonts/plus-jakarta-sans-latin-ext.woff2', ['static/fonts/plus-jakarta-sans-latin-ext.woff2', 'font/woff2']],
]);

const staticAssets = new Map([
  ['/', ['static/index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['static/app.js', 'text/javascript; charset=utf-8']],
  ...publicAssets,
]);

const MAX_JSON_BYTES = 32 * 1024;
const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;
const ALLOWED_CATEGORIES = new Set(['General', 'Preview', 'Design', 'Docs', 'Staging', 'Reference']);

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

function getState(account) {
  const statusRows = db.prepare('SELECT id, status FROM tasks').all();
  const status = Object.fromEntries(statusRows.map(r => [r.id, r.status]));
  const activity = db.prepare('SELECT id, task, role, author, kind, body, date FROM activity ORDER BY id DESC LIMIT 300').all();
  const subtasks = db.prepare('SELECT id, task, title, done, role, author, created_at, updated_at FROM subtasks ORDER BY id ASC').all();
  const screenshots = db
    .prepare(
      'SELECT id, filename, original_name, mime_type, size_bytes, caption, message_id, role, author, created_at FROM collab_screenshots ORDER BY id DESC'
    )
    .all()
    .map(s => ({ ...s, url: '/uploads/' + s.filename }));

  const shotsByMessage = new Map();
  for (const s of screenshots) {
    if (s.message_id != null) {
      if (!shotsByMessage.has(s.message_id)) shotsByMessage.set(s.message_id, []);
      shotsByMessage.get(s.message_id).push(s);
    }
  }

  const messages = db
    .prepare(
      'SELECT id, role, author, body, link_url, link_title, created_at FROM collab_messages ORDER BY id ASC LIMIT 500'
    )
    .all()
    .map(m => ({
      ...m,
      screenshots: (shotsByMessage.get(m.id) || []).slice().reverse(),
    }));

  const links = db
    .prepare(
      'SELECT id, title, url, category, note, role, author, created_at FROM collab_links ORDER BY id DESC'
    )
    .all();

  return {
    plan,
    role: account.role,
    user: account.name,
    status,
    activity,
    subtasks,
    collab: { messages, links, screenshots },
  };
}

function safeDecodeHeader(val) {
  if (!val || typeof val !== 'string') return '';
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

const server = http.createServer(async (req, res) => {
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
    // Public assets needed by the Sign-In screen (no project data)
    if (req.method === 'GET' && publicAssets.has(pathname)) {
      const [relPath, mime] = publicAssets.get(pathname);
      const isFont = pathname.startsWith('/fonts/');
      return send(
        200,
        readFileSync(new URL(relPath, base)),
        mime,
        isFont ? { 'Cache-Control': 'public, max-age=86400' } : {}
      );
    }

    // Sign-in endpoint
    if (req.method === 'POST' && pathname === '/api/login') {
      if (req.headers['x-project-action'] !== '1') {
        return send(403, { error: 'Invalid request header' });
      }
      if (!(req.headers['content-type'] || '').startsWith('application/json')) {
        return send(403, { error: 'Expected application/json content type' });
      }
      const rawBuf = await readBodyBuffer(req, 4096);
      if (!rawBuf) return send(413, { error: 'Request payload too large' });
      let v;
      try {
        v = JSON.parse(rawBuf.toString('utf8'));
      } catch {
        return send(400, { error: 'Invalid JSON payload' });
      }
      const username = typeof v?.username === 'string' ? v.username.trim().toLowerCase() : '';
      const password = typeof v?.password === 'string' ? v.password : '';
      const matched = accounts.get(username);
      if (!matched || !timingSafeEqual(digest(password), digest(matched.password))) {
        return send(401, { error: 'Invalid username or password' });
      }
      const token = signSessionToken(matched.username);
      return send(
        200,
        { ok: true, role: matched.role, user: matched.name },
        'application/json',
        {
          'Set-Cookie': [
            makeCookie(SESSION_COOKIE, token, SESSION_MAX_AGE, secure),
            makeCookie(LOGOUT_COOKIE, '', 0, secure),
          ],
        }
      );
    }

    // Sign-out endpoint (clears session cookie and suppresses any cached browser Basic Auth)
    if (req.method === 'POST' && pathname === '/api/logout') {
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
            makeCookie(LOGOUT_COOKIE, '1', 86400, secure),
          ],
        }
      );
    }

    // Authenticate via signed session cookie or HTTP Basic Auth
    const account = authenticateRequest(req);
    if (!account) {
      if (req.method === 'GET' && pathname === '/') {
        return send(200, readFileSync(new URL('static/login.html', base)), 'text/html; charset=utf-8');
      }
      return send(401, { error: 'Sign in to view this project' });
    }
    const role = account.role;

    // Authenticated static assets (index.html, app.js)
    if (req.method === 'GET' && staticAssets.has(pathname)) {
      const [relPath, mime] = staticAssets.get(pathname);
      return send(200, readFileSync(new URL(relPath, base)), mime);
    }

    // Uploaded local screenshots
    if (req.method === 'GET' && pathname.startsWith('/uploads/')) {
      const fname = pathname.slice('/uploads/'.length);
      if (!/^[a-zA-Z0-9._-]+$/.test(fname)) {
        return send(400, { error: 'Invalid filename' });
      }
      const ext = path.extname(fname).toLowerCase();
      const mime = MIME_BY_EXT[ext];
      if (!mime) return send(404, { error: 'Not found' });
      const fullPath = path.join(uploadsDir, fname);
      if (!existsSync(fullPath)) return send(404, { error: 'Screenshot not found' });
      return send(200, readFileSync(fullPath), mime, {
        'Cache-Control': 'private, max-age=3600',
        'Content-Disposition': 'inline',
      });
    }

    // Fetch full workspace state
    if (req.method === 'GET' && pathname === '/api/state') {
      return send(200, getState(account));
    }

    // Mutating routes require CSRF action header
    if (!['POST', 'PATCH', 'DELETE'].includes(req.method)) {
      return send(404, { error: 'Unknown route' });
    }
    if (req.headers['x-project-action'] !== '1') {
      return send(403, { error: 'Invalid request header' });
    }

    // Raw binary screenshot upload to local ./uploads/ directory
    if (req.method === 'POST' && pathname === '/api/collab/upload') {
      const buf = await readBodyBuffer(req, MAX_UPLOAD_BYTES);
      if (!buf) return send(413, { error: 'Screenshot exceeds 12 MB limit' });
      if (buf.length === 0) return send(400, { error: 'Empty file upload' });

      const detected = detectImageType(buf);
      if (!detected) {
        return send(400, { error: 'Only PNG, JPEG, WebP, or GIF images are supported' });
      }

      const rawName = safeDecodeHeader(req.headers['x-filename'] || 'screenshot' + detected.ext)
        .replace(/[^a-zA-Z0-9._ -]/g, '_')
        .slice(0, 120) || 'screenshot' + detected.ext;
      const caption = safeDecodeHeader(req.headers['x-caption'] || '').trim().slice(0, 300);
      const author = sanitizeAuthor(safeDecodeHeader(req.headers['x-author'] || '')) || account.name;
      const rawMsgId = req.headers['x-message-id'];
      const messageId = rawMsgId && /^\d+$/.test(String(rawMsgId)) ? Number(rawMsgId) : null;
      const silent = req.headers['x-silent'] === '1';

      const filename = `${Date.now()}-${randomBytes(6).toString('hex')}${detected.ext}`;
      const fullPath = path.join(uploadsDir, filename);
      writeFileSync(fullPath, buf);

      const now = new Date().toISOString();
      let insertedId;
      db.exec('BEGIN IMMEDIATE');
      try {
        const info = db
          .prepare(
            'INSERT INTO collab_screenshots(filename, original_name, mime_type, size_bytes, caption, message_id, role, author, created_at) VALUES(?,?,?,?,?,?,?,?,?)'
          )
          .run(filename, rawName, detected.mime, buf.length, caption, messageId, role, author, now);
        insertedId = Number(info.lastInsertRowid);
        if (!silent) {
          db.prepare(
            'INSERT INTO activity(task, role, author, kind, body, date) VALUES(?,?,?,?,?,?)'
          ).run(
            'collab',
            role,
            author,
            'collab',
            caption ? `Uploaded screenshot “${caption}” to gallery.` : `Uploaded screenshot (${rawName}) to gallery.`,
            now
          );
        }
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        try { unlinkSync(fullPath); } catch {}
        throw e;
      }

      return send(200, {
        saved: true,
        screenshot: {
          id: insertedId,
          filename,
          original_name: rawName,
          mime_type: detected.mime,
          size_bytes: buf.length,
          caption,
          message_id: messageId,
          role,
          author,
          created_at: now,
          url: '/uploads/' + filename,
        },
      });
    }

    // DELETE routes (no JSON body required)
    const subtaskMatch = pathname.match(/^\/api\/subtasks\/(\d+)$/);
    if (req.method === 'DELETE' && subtaskMatch) {
      const id = Number(subtaskMatch[1]);
      const row = db.prepare('SELECT * FROM subtasks WHERE id = ?').get(id);
      if (!row) return send(404, { error: 'Checklist item not found' });
      if (role !== 'owner' && row.role !== role) {
        return send(403, { error: 'You can only remove checklist items you created' });
      }
      db.prepare('DELETE FROM subtasks WHERE id = ?').run(id);
      return send(200, { deleted: true });
    }

    const linkMatch = pathname.match(/^\/api\/collab\/links\/(\d+)$/);
    if (req.method === 'DELETE' && linkMatch) {
      const id = Number(linkMatch[1]);
      const row = db.prepare('SELECT * FROM collab_links WHERE id = ?').get(id);
      if (!row) return send(404, { error: 'Link not found' });
      if (role !== 'owner' && row.role !== role) {
        return send(403, { error: 'You can only remove links you added' });
      }
      db.prepare('DELETE FROM collab_links WHERE id = ?').run(id);
      return send(200, { deleted: true });
    }

    const msgMatch = pathname.match(/^\/api\/collab\/messages\/(\d+)$/);
    if (req.method === 'DELETE' && msgMatch) {
      const id = Number(msgMatch[1]);
      const row = db.prepare('SELECT * FROM collab_messages WHERE id = ?').get(id);
      if (!row) return send(404, { error: 'Message not found' });
      if (role !== 'owner' && row.role !== role) {
        return send(403, { error: 'You can only delete messages you sent' });
      }
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('UPDATE collab_screenshots SET message_id = NULL WHERE message_id = ?').run(id);
        db.prepare('DELETE FROM collab_messages WHERE id = ?').run(id);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      return send(200, { deleted: true });
    }

    const commentMatch = pathname.match(/^\/api\/comments\/(\d+)$/);
    if (req.method === 'DELETE' && commentMatch) {
      const id = Number(commentMatch[1]);
      const row = db.prepare('SELECT * FROM activity WHERE id = ?').get(id);
      if (!row) return send(404, { error: 'Comment not found' });
      const isComment =
        row.task &&
        row.task !== 'collab' &&
        (row.kind === 'comment' || (!row.kind && !String(row.body || '').startsWith('Set status')));
      if (!isComment) return send(400, { error: 'Only checklist comments can be deleted' });
      if (role !== 'owner' && row.role !== role) {
        return send(403, { error: 'You can only delete comments you posted' });
      }
      db.prepare('DELETE FROM activity WHERE id = ?').run(id);
      return send(200, { deleted: true });
    }

    const shotMatch = pathname.match(/^\/api\/collab\/screenshots\/(\d+)$/);
    if (req.method === 'DELETE' && shotMatch) {
      const id = Number(shotMatch[1]);
      const row = db.prepare('SELECT * FROM collab_screenshots WHERE id = ?').get(id);
      if (!row) return send(404, { error: 'Screenshot not found' });
      if (role !== 'owner' && row.role !== role) {
        return send(403, { error: 'You can only delete screenshots you uploaded' });
      }
      db.prepare('DELETE FROM collab_screenshots WHERE id = ?').run(id);
      const fullPath = path.join(uploadsDir, row.filename);
      if (existsSync(fullPath)) {
        try { unlinkSync(fullPath); } catch {}
      }
      return send(200, { deleted: true });
    }

    // All remaining routes expect application/json
    if (!(req.headers['content-type'] || '').startsWith('application/json')) {
      return send(403, { error: 'Expected application/json content type' });
    }
    const rawBuf = await readBodyBuffer(req, MAX_JSON_BYTES);
    if (!rawBuf) return send(413, { error: 'Request payload too large' });

    let v;
    try {
      v = JSON.parse(rawBuf.toString('utf8'));
    } catch {
      return send(400, { error: 'Invalid JSON payload' });
    }
    if (!v || typeof v !== 'object') return send(400, { error: 'Invalid JSON body' });

    const author = sanitizeAuthor(v.author) || account.name;
    const now = new Date().toISOString();

    // Update task status (both owner and client allowed)
    if (req.method === 'POST' && pathname === '/api/status') {
      if (!taskIds.has(v.task)) return send(400, { error: 'Unknown item' });
      if (!['open', 'active', 'done'].includes(v.status)) {
        return send(400, { error: 'Invalid status value' });
      }
      const statusLabel = { active: 'in progress', open: 'not started', done: 'completed' }[v.status];
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare(
          'INSERT INTO tasks(id, status) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status'
        ).run(v.task, v.status);
        db.prepare(
          'INSERT INTO activity(task, role, author, kind, body, date) VALUES (?, ?, ?, ?, ?, ?)'
        ).run(v.task, role, author, 'status', `Marked item as ${statusLabel}.`, now);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      return send(200, { saved: true });
    }

    // Comment on a task (both owner and client allowed)
    if (req.method === 'POST' && pathname === '/api/comment') {
      if (!taskIds.has(v.task)) return send(400, { error: 'Unknown item' });
      if (typeof v.body !== 'string' || !v.body.trim() || v.body.length > 2000) {
        return send(400, { error: 'Enter a comment between 1 and 2,000 characters' });
      }
      db.prepare(
        'INSERT INTO activity(task, role, author, kind, body, date) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(v.task, role, author, 'comment', v.body.trim(), now);
      return send(200, { saved: true });
    }

    // Add a sub-checklist item inside a task (both owner and client allowed)
    if (req.method === 'POST' && pathname === '/api/subtasks') {
      if (!taskIds.has(v.task)) return send(400, { error: 'Unknown item' });
      if (typeof v.title !== 'string' || !v.title.trim() || v.title.trim().length > 240) {
        return send(400, { error: 'Checklist item must be 1–240 characters' });
      }
      const title = v.title.trim();
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare(
          'INSERT INTO subtasks(task, title, done, role, author, created_at, updated_at) VALUES (?, ?, 0, ?, ?, ?, ?)'
        ).run(v.task, title, role, author, now, now);
        db.prepare(
          'INSERT INTO activity(task, role, author, kind, body, date) VALUES (?, ?, ?, ?, ?, ?)'
        ).run(v.task, role, author, 'subtask', `Added checklist item: “${title}”.`, now);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      return send(200, { saved: true });
    }

    // Toggle sub-checklist item (both owner and client allowed)
    if (req.method === 'PATCH' && subtaskMatch) {
      const id = Number(subtaskMatch[1]);
      const row = db.prepare('SELECT * FROM subtasks WHERE id = ?').get(id);
      if (!row) return send(404, { error: 'Checklist item not found' });
      const done = v.done ? 1 : 0;
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('UPDATE subtasks SET done = ?, updated_at = ? WHERE id = ?').run(done, now, id);
        db.prepare(
          'INSERT INTO activity(task, role, author, kind, body, date) VALUES (?, ?, ?, ?, ?, ?)'
        ).run(
          row.task,
          role,
          author,
          'subtask',
          `${done ? 'Checked off' : 'Reopened'} checklist item: “${row.title}”.`,
          now
        );
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      return send(200, { saved: true });
    }

    // Update screenshot caption
    if (req.method === 'PATCH' && shotMatch) {
      const id = Number(shotMatch[1]);
      const row = db.prepare('SELECT * FROM collab_screenshots WHERE id = ?').get(id);
      if (!row) return send(404, { error: 'Screenshot not found' });
      const caption = typeof v.caption === 'string' ? v.caption.trim().slice(0, 300) : '';
      db.prepare('UPDATE collab_screenshots SET caption = ? WHERE id = ?').run(caption, id);
      return send(200, { saved: true });
    }

    // Post a Collab Chat message (supports text + optional link + optional attached screenshot IDs)
    if (req.method === 'POST' && pathname === '/api/collab/messages') {
      const body = typeof v.body === 'string' ? v.body.trim() : '';
      if (body.length > 4000) {
        return send(400, { error: 'Message cannot exceed 4,000 characters' });
      }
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

      if (!body && !linkUrl && screenshotIds.length === 0) {
        return send(400, { error: 'Enter a message, attach a screenshot, or include a link' });
      }

      let messageId;
      db.exec('BEGIN IMMEDIATE');
      try {
        const info = db
          .prepare(
            'INSERT INTO collab_messages(role, author, body, link_url, link_title, created_at) VALUES (?, ?, ?, ?, ?, ?)'
          )
          .run(role, author, body, linkUrl, linkTitle, now);
        messageId = Number(info.lastInsertRowid);

        if (screenshotIds.length > 0) {
          const linkStmt = db.prepare(
            'UPDATE collab_screenshots SET message_id = ?, caption = CASE WHEN caption = \'\' THEN ? ELSE caption END WHERE id = ? AND message_id IS NULL'
          );
          for (const sid of screenshotIds) {
            linkStmt.run(messageId, body.slice(0, 180), sid);
          }
        }

        if (v.saveToLinks && linkUrl) {
          const title = linkTitle || new URL(linkUrl).hostname;
          db.prepare(
            'INSERT INTO collab_links(title, url, category, note, role, author, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
          ).run(title, linkUrl, 'General', body.slice(0, 300), role, author, now);
        }

        const summaryParts = [];
        if (body) summaryParts.push(body.length > 140 ? body.slice(0, 137) + '…' : body);
        if (screenshotIds.length) {
          summaryParts.push(
            `attached ${screenshotIds.length} screenshot${screenshotIds.length > 1 ? 's' : ''}`
          );
        }
        if (linkUrl) summaryParts.push(`shared link ${linkTitle || linkUrl}`);

        db.prepare(
          'INSERT INTO activity(task, role, author, kind, body, date) VALUES (?, ?, ?, ?, ?, ?)'
        ).run('collab', role, author, 'collab', `Collab chat: ${summaryParts.join(' · ')}`, now);

        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }

      return send(200, { saved: true, id: messageId });
    }

    // Add a Shared Link in Collab
    if (req.method === 'POST' && pathname === '/api/collab/links') {
      const cleanUrl = sanitizeUrl(v.url);
      if (!cleanUrl) return send(400, { error: 'Enter a valid http:// or https:// URL' });
      const title =
        typeof v.title === 'string' && v.title.trim()
          ? v.title.trim().slice(0, 140)
          : new URL(cleanUrl).hostname;
      const category = ALLOWED_CATEGORIES.has(v.category) ? v.category : 'General';
      const note = typeof v.note === 'string' ? v.note.trim().slice(0, 400) : '';

      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare(
          'INSERT INTO collab_links(title, url, category, note, role, author, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).run(title, cleanUrl, category, note, role, author, now);

        if (v.shareInChat) {
          db.prepare(
            'INSERT INTO collab_messages(role, author, body, link_url, link_title, created_at) VALUES (?, ?, ?, ?, ?, ?)'
          ).run(role, author, note || `Shared a ${category.toLowerCase()} link.`, cleanUrl, title, now);
        }

        db.prepare(
          'INSERT INTO activity(task, role, author, kind, body, date) VALUES (?, ?, ?, ?, ?, ?)'
        ).run('collab', role, author, 'collab', `Added shared link “${title}” (${category}).`, now);

        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      return send(200, { saved: true });
    }

    return send(404, { error: 'Unknown route' });
  } catch (e) {
    console.error(e);
    return send(500, { error: 'Unable to save or load project data' });
  }
});

const port = Number(process.env.PORT || 3080);
const host = process.env.HOST || '127.0.0.1';
server.listen(port, host, () => {
  console.log(`Connected Reporting workspace listening on http://${host}:${port}`);
});
