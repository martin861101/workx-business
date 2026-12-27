import { validateAccess, validateTeams } from './workstream-access.mjs';
import { configure,integration,testConnection } from './integrations.mjs';
import { migrateFiles } from './files.mjs';
import { storageStatus, saveStorage, testStorage, signedDownload, removeObject } from './storage.mjs';
import {
  generateProjectStructure,
  getConfiguredModel,
  isAiConfigured,
  prepareDocumentPart,
} from './ai.mjs';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { pool, withTransaction } from './db.mjs';
import {
  encryptInvitePayload,
  generateReadablePassword,
  hashPassword,
  sha256Hex,
} from './crypto.mjs';
import {
  isSmtpConfigured,
  sendCredentialInviteEmail,
  sendProjectAccessGrantedEmail,
} from './mailer.mjs';
import {
  autoLinkAllCompanyClients,
  linkClientsToProject,
  linkClientToMatchingProjects,
  listCompanyClients,
  listProjectClients,
  parseWorkxCustomerId,
  unlinkClientFromProject,
  unlinkEndClientFromProject,
} from './client-members.mjs';
import {
  buildFilePreview,
  createExternalProjectFile,
  createProjectFolder,
  createUploadedProjectFile,
  deleteProjectFilesDirectory,
  deleteProjectFolder,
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
  syncProjectTeamContacts,
} from './notifications.mjs';

const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;
const MAX_JSON_FILE_BYTES = 36 * 1024 * 1024;
const MAX_AI_JSON_BYTES = 24 * 1024 * 1024;
const MAX_DOC_BYTES = 16 * 1024 * 1024;
const MAX_LOGO_BYTES = 6 * 1024 * 1024;

function getCorsHeaders(req) {
  const configured = (process.env.API_CORS_ORIGINS || '').trim();
  let allowOrigin = '*';
  if (configured && configured !== '*') {
    const allowed = configured
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
    const reqOrigin = req.headers.origin;
    if (reqOrigin && allowed.includes(reqOrigin)) {
      allowOrigin = reqOrigin;
    } else if (allowed.length > 0) {
      allowOrigin = allowed[0];
    }
  }
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers':
      'Authorization, X-API-Key, Content-Type, X-Filename, X-Title, X-Category, X-Description, X-Author, X-Role, X-Caption, X-Silent',
    'Access-Control-Max-Age': '86400',
  };
}

function sendJson(res, corsHeaders, code, payload, extraHeaders = {}) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...corsHeaders,
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

function extractRawApiKey(req) {
  const auth = String(req.headers.authorization || '').trim();
  if (/^Bearer\s+/i.test(auth)) {
    return auth.replace(/^Bearer\s+/i, '').trim();
  }
  const xKey = String(req.headers['x-api-key'] || '').trim();
  if (xKey) return xKey;
  return '';
}

async function authenticateApiKey(req) {
  const raw = extractRawApiKey(req);
  if (!raw || raw.length < 16) return null;
  const keyHash = sha256Hex(raw);
  const res = await pool.query(
    `SELECT k.*, p.slug AS project_slug, p.name AS project_name
     FROM api_keys k
     LEFT JOIN projects p ON p.id = k.project_id
     WHERE k.key_hash = $1 AND k.revoked = FALSE`,
    [keyHash]
  );
  if (res.rowCount === 0) return null;
  const row = res.rows[0];
  if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) {
    return null;
  }

  pool
    .query('UPDATE api_keys SET last_used_at = NOW() WHERE id = $1', [row.id])
    .catch(() => {});

  return {
    id: row.id, companyId:row.company_id,
    name: row.name,
    keyPrefix: row.key_prefix,
    scopes: Array.isArray(row.scopes) ? row.scopes : [],
    projectId: row.project_id,
    projectSlug: row.project_slug || null,
    projectName: row.project_name || null,
    createdBy: row.created_by,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}

function hasScope(apiKey, required) {
  if (!apiKey) return false;
  return apiKey.scopes.includes(required);
}

function resolveAuthorAndRole(apiKey, rawRole, rawAuthor, sanitizeAuthor) {
  const role = rawRole === 'client' ? 'client' : 'owner';
  const cleaned = sanitizeAuthor(rawAuthor);
  const author = cleaned || `API (${apiKey.name})`;
  return { role, author };
}

function safeDecodeHeader(val) {
  if (!val || typeof val !== 'string') return '';
  try {
    return decodeURIComponent(val);
  } catch {
    return val;
  }
}

async function parseMultipart(req, maxBytes) {
  const buf = await new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', chunk => {
      total += chunk.length;
      if (total > maxBytes) {
        resolve(null);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
  if (!buf) return { error: `Request payload exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit.`, code: 413 };
  const fakeReq = new Request('http://localhost/upload', {
    method: 'POST',
    headers: { 'content-type': req.headers['content-type'] },
    body: buf,
  });
  const form = await fakeReq.formData();
  return { form };
}

function buildOpenApiSpec(baseUrl) {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Hookitup Colab Integration API',
      version: '1.0.0',
      description:
        'Versioned REST API for integrating external apps, dashboards, CRM/automations, and document pipelines with Hookitup Colab project workspaces.',
    },
    servers: [{ url: `${baseUrl}/api/v1`, description: 'Hookitup Colab API v1' }],
    security: [{ BearerAuth: [] }, { ApiKeyHeader: [] }],
    components: {
      securitySchemes: {
        BearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'hc_live_...' },
        ApiKeyHeader: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
      },
    },
    paths: {
      '/health': {
        get: { security: [], summary: 'Health check', responses: { 200: { description: 'OK' } } },
      },
      '/openapi.json': {
        get: { security: [], summary: 'OpenAPI 3.1 specification', responses: { 200: { description: 'OpenAPI JSON' } } },
      },
      '/me': {
        get: { summary: 'Inspect current API key metadata and scopes', responses: { 200: { description: 'Key details' } } },
      },
      '/ai/status': {
        get: { summary: 'Check whether Gemini AI Project Builder is configured for this company (read)', responses: { 200: { description: 'AI configuration status' } } },
      },
      '/ai/generate': {
        post: { summary: 'Generate structured project milestones, sections, and checklists with Gemini AI (admin)', responses: { 200: { description: 'Generated project structure' } } },
      },
      '/projects': {
        get: { summary: 'List accessible projects and live progress stats (read)', responses: { 200: { description: 'Projects list' } } },
        post: { summary: 'Create a project environment with optional sections, tasks, and auto-linked clients (admin, global key)', responses: { 201: { description: 'Project created' } } },
      },
      '/clients': {
        get: { summary: 'List all company client login accounts and their assigned projects (admin, global key)', responses: { 200: { description: 'Client accounts list' } } },
      },
      '/clients/auto-link': {
        post: { summary: 'Automatically link company client logins to all projects matching their Workx customer or email (admin, global key)', responses: { 200: { description: 'Auto-link summary' } } },
      },
      '/clients/{userId}': {
        patch: { summary: 'Update a client account metadata or Workx customer mapping (admin, global key)', responses: { 200: { description: 'Client updated' } } },
        delete: { summary: 'Delete a client login account across the company (admin, global key)', responses: { 200: { description: 'Client deleted' } } },
      },
      '/projects/{slug}': {
        get: { summary: 'Get full project state including sections, tasks, activity, collab, and files (read)', responses: { 200: { description: 'Full workspace state' } } },
        patch: { summary: 'Update project metadata and optionally auto-link matching clients (admin)', responses: { 200: { description: 'Updated' } } },
        delete: { summary: 'Delete project and associated files (admin, global key)', responses: { 200: { description: 'Deleted' } } },
      },
      '/projects/{slug}/clients/link': {
        post: { summary: 'Link existing client login(s) or auto-match clients to a project without resetting passwords (admin)', responses: { 200: { description: 'Linked clients' } } },
      },
      '/projects/{slug}/clients/{userId}': {
        delete: { summary: 'Unlink a client login from a project while keeping their account and other projects (admin)', responses: { 200: { description: 'Unlinked' } } },
      },
      '/projects/{slug}/batch-import': {
        post: { summary: 'Batch-import AI-generated milestone sections and checklist tasks into an existing project (admin)', responses: { 200: { description: 'Import summary' } } },
      },
      '/projects/{slug}/logo': {
        post: { summary: 'Upload project client logo via multipart/form-data or raw image body (admin)', responses: { 200: { description: 'Logo saved' } } },
      },
      '/projects/{slug}/sections': {
        get: { summary: 'List project sections (read)', responses: { 200: { description: 'Sections' } } },
        post: { summary: 'Create section (write)', responses: { 201: { description: 'Created' } } },
      },
      '/projects/{slug}/sections/{id}': {
        patch: { summary: 'Update section (write)', responses: { 200: { description: 'Updated' } } },
        delete: { summary: 'Delete section (admin)', responses: { 200: { description: 'Deleted' } } },
      },
      '/projects/{slug}/tasks': {
        get: { summary: 'List checklist tasks with optional ?status= and ?sectionId= filters (read)', responses: { 200: { description: 'Tasks' } } },
        post: { summary: 'Create checklist task (write)', responses: { 201: { description: 'Created' } } },
      },
      '/projects/{slug}/tasks/{id}': {
        patch: { summary: 'Update task title, detail, or status (write)', responses: { 200: { description: 'Updated' } } },
        delete: { summary: 'Delete task (admin)', responses: { 200: { description: 'Deleted' } } },
      },
      '/projects/{slug}/tasks/{taskId}/subtasks': {
        post: { summary: 'Add subtask to a task (write)', responses: { 201: { description: 'Created' } } },
      },
      '/projects/{slug}/subtasks/{id}': {
        patch: { summary: 'Toggle or rename subtask (write)', responses: { 200: { description: 'Updated' } } },
        delete: { summary: 'Delete subtask (write)', responses: { 200: { description: 'Deleted' } } },
      },
      '/projects/{slug}/activity': {
        get: { summary: 'List activity timeline (?kind=&taskId=&limit=) (read)', responses: { 200: { description: 'Activity items' } } },
      },
      '/projects/{slug}/tasks/{taskId}/comments': {
        post: { summary: 'Post a comment on a task (write)', responses: { 201: { description: 'Comment posted' } } },
      },
      '/projects/{slug}/comments/{id}': {
        delete: { summary: 'Delete a comment (write)', responses: { 200: { description: 'Deleted' } } },
      },
      '/projects/{slug}/messages': {
        get: { summary: 'List team chat messages (read)', responses: { 200: { description: 'Messages' } } },
        post: { summary: 'Post team chat message (write)', responses: { 201: { description: 'Posted' } } },
      },
      '/projects/{slug}/messages/{id}': {
        delete: { summary: 'Delete chat message (write)', responses: { 200: { description: 'Deleted' } } },
      },
      '/projects/{slug}/links': {
        get: { summary: 'List shared links (read)', responses: { 200: { description: 'Links' } } },
        post: { summary: 'Add shared link (write)', responses: { 201: { description: 'Added' } } },
      },
      '/projects/{slug}/links/{id}': {
        delete: { summary: 'Delete shared link (write)', responses: { 200: { description: 'Deleted' } } },
      },
      '/projects/{slug}/screenshots': {
        get: { summary: 'List screenshots (read)', responses: { 200: { description: 'Screenshots' } } },
        post: { summary: 'Upload screenshot via raw binary, multipart/form-data, or JSON base64 (write)', responses: { 201: { description: 'Uploaded' } } },
      },
      '/projects/{slug}/screenshots/{id}/content': {
        get: { summary: 'Stream screenshot image bytes (read)', responses: { 200: { description: 'Image bytes' } } },
      },
      '/projects/{slug}/screenshots/{id}': {
        delete: { summary: 'Delete screenshot (write)', responses: { 200: { description: 'Deleted' } } },
      },
      '/projects/{slug}/files': {
        get: { summary: 'List project files & linked cloud docs (?category=&source=&role=) (read)', responses: { 200: { description: 'Files list' } } },
        post: { summary: 'Upload file (multipart/form-data, JSON base64, raw binary) or link Google Doc/URL (JSON source=external) (write)', responses: { 201: { description: 'File created' } } },
      },
      '/projects/{slug}/files/{id}': {
        get: { summary: 'Get file metadata (read)', responses: { 200: { description: 'File metadata' } } },
        patch: { summary: 'Update file title, description, or category (write)', responses: { 200: { description: 'Updated' } } },
        delete: { summary: 'Delete file (write)', responses: { 200: { description: 'Deleted' } } },
      },
      '/projects/{slug}/files/{id}/content': {
        get: { summary: 'Download or stream uploaded file bytes (read)', responses: { 200: { description: 'File content' } } },
      },
      '/projects/{slug}/files/{id}/preview': {
        get: { summary: 'Get structured preview payload (PDF, DOCX HTML, Google embed, CSV table, Markdown, code) (read)', responses: { 200: { description: 'Preview JSON' } } },
      },
      '/projects/{slug}/clients': {
        get: { summary: 'List client logins and invite history (admin)', responses: { 200: { description: 'Clients and invites' } } },
      },
      '/projects/{slug}/invites': {
        post: { summary: 'Generate client user credentials & one-time reveal invite link (admin)', responses: { 201: { description: 'Invite generated' } } },
      },
    },
  };
}

export async function handleApiV1(req, res, urlObj, ctx) {
  const corsHeaders = getCorsHeaders(req);
  const pathname = urlObj.pathname;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders);
    res.end();
    return;
  }

  const send = (code, payload, extraHeaders = {}) =>
    sendJson(res, corsHeaders, code, payload, extraHeaders);

  if (req.method === 'GET' && pathname === '/api/v1/health') {
    return send(200, {
      ok: true,
      service: 'hookitup-colab',
      version: '1.0',
      timestamp: new Date().toISOString(),
    });
  }

  if (req.method === 'GET' && pathname === '/api/v1/openapi.json') {
    return send(200, buildOpenApiSpec(ctx.getBaseUrl(req)));
  }

  const apiKey = await authenticateApiKey(req);
  if (!apiKey) {
    return send(401, {
      error: 'Valid API key required via Authorization: Bearer <key> or X-API-Key header.',
      code: 'UNAUTHORIZED',
    });
  }

  const company=apiKey.companyId;
  const actor=req.headers['x-cashtrack-user'] || 'key-'+apiKey.id;
  const actorName=ctx.sanitizeAuthor(safeDecodeHeader(req.headers['x-cashtrack-name'])) || apiKey.name;
  const membership=req.headers['x-project-membership'];
  if (req.headers['x-cashtrack-company'] && Number(req.headers['x-cashtrack-company'])!==company) return send(403,{error:'Wrong company'});
  if (membership && !/^[1-9][0-9]*$/.test(membership)) return send(403,{error:'Invalid project membership'});
  if (pathname==='/api/v1/integrations') {
    if (!hasScope(apiKey,'integrations') || apiKey.projectId || membership) return send(403,{error:'Integration permission required'});
    try {
      if (req.method==='PUT' || req.method==='POST') {
        const parsed=await ctx.readJsonBody(req);
        if (parsed.error) return send(400,{error:'Invalid settings'});
        if (req.method==='PUT') await configure(company,actor,parsed.data);
        else await testConnection(company,parsed.data.service);
      } else if (req.method!=='GET') return send(405,{error:'Unknown operation'});
      const {host,port,from,username,password,gemini,updated_at}=await integration(company);
      return send(200,{host,port,from,username,hasPassword:!!password,hasGemini:!!gemini,updated_at});
    } catch { return send(422,{error:'Check Colab credentials and server settings.'}); }
  }
  if (pathname.startsWith('/api/v1/storage')) {
    if (!hasScope(apiKey,'storage') || apiKey.projectId || membership) return send(403,{error:'Storage permission required'});
    try {
      if (pathname==='/api/v1/storage' && req.method==='PUT') {
        const parsed=await ctx.readJsonBody(req);
        if (parsed.error) return send(400,{error:'Invalid storage settings'});
        await saveStorage(company,parsed.data,actor);
      } else if (pathname==='/api/v1/storage/test' && req.method==='POST') {
        await testStorage(company);
      } else if (pathname==='/api/v1/storage/migrate' && req.method==='POST') {
        return send(200,await migrateFiles(company,ctx.filesDir));
      } else if (pathname!=='/api/v1/storage' || req.method!=='GET') return send(404,{error:'Unknown operation'});
      return send(200,await storageStatus(company));
    } catch { return send(422,{error:'Storage unavailable. Check bucket, key pair and existing objects.'}); }
  }
  if (req.method === 'GET' && pathname === '/api/v1/me') {
    return send(200, { apiKey });
  }

  if (req.method === 'GET' && pathname === '/api/v1/ai/status') {
    if (!hasScope(apiKey, 'read') || membership) {
      return send(403, { error: 'AI status requires "read" scope.', code: 'FORBIDDEN' });
    }
    return send(200, {
      configured: await isAiConfigured(company),
      model: getConfiguredModel(),
    });
  }

  if (req.method === 'POST' && pathname === '/api/v1/ai/generate') {
    if (!hasScope(apiKey, 'admin') || membership) {
      return send(403, { error: 'AI Project Builder requires "admin" scope.', code: 'FORBIDDEN' });
    }
    if (!(await isAiConfigured(company))) {
      return send(400, { error: 'Configure Gemini in Settings → Colab mail and Gemini.' });
    }
    const parsed = await ctx.readJsonBody(req, MAX_AI_JSON_BYTES);
    if (parsed.error) return send(parsed.code, { error: parsed.error, code: 'BAD_REQUEST' });
    const { mode = 'create', projectSlug = '', promptText = '', document = null } = parsed.data;

    if (mode !== 'edit' && apiKey.projectId != null) {
      return send(403, {
        error: 'Creating new projects with AI requires a global API key.',
        code: 'FORBIDDEN',
      });
    }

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
      const pRes = await pool.query('SELECT * FROM projects WHERE slug = $1 AND company_id = $2', [
        projectSlug,
        company,
      ]);
      if (pRes.rowCount === 0) return send(404, { error: 'Target project not found.' });
      const p = pRes.rows[0];
      if (apiKey.projectId != null && apiKey.projectId !== p.id) {
        return send(403, { error: 'API key is not authorized for this project.', code: 'FORBIDDEN' });
      }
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
      const generated = await generateProjectStructure({
        company,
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

  // /api/v1/projects
  if (pathname === '/api/v1/projects') {
    if (req.method === 'GET') {
      if (!hasScope(apiKey, 'read')) {
        return send(403, { error: 'API key lacks "read" scope.', code: 'FORBIDDEN' });
      }
      const whereClause=`WHERE p.company_id=$1 AND ($2::int IS NULL OR p.id=$2)
        AND ($3::bigint IS NULL OR EXISTS(SELECT 1 FROM project_staff s WHERE s.project_id=p.id AND s.membership_id=$3))`;
      const params=[company,apiKey.projectId,membership || null];
      const r = await pool.query(
        `SELECT p.*,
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
         FROM projects p
         ${whereClause}
         ORDER BY p.created_at DESC`,
        params
      );
      return send(200, {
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
          workxCustomerId: p.workx_customer_id ?? null,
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

    if (req.method === 'POST') {
      if (!hasScope(apiKey, 'admin') || apiKey.projectId != null) {
        return send(403, {
          error: 'Creating projects requires a global API key with "admin" scope.',
          code: 'FORBIDDEN',
        });
      }
      const parsed = await ctx.readJsonBody(req);
      if (parsed.error) return send(parsed.code, { error: parsed.error, code: 'BAD_REQUEST' });
      const {
        name,
        businessName,
        contactEmail,
        intro,
        accentColor,
        references,
        sections,
        workxCustomerId,
        clientUserIds,
        autoLinkClients = true,
        notifyLinkedClients = false,
      } = parsed.data;
      const cleanName = typeof name === 'string' ? name.trim().slice(0, 120) : '';
      if (!cleanName) return send(400, { error: 'Project name is required.', code: 'BAD_REQUEST' });
      const cleanWorkxCustomerId = parseWorkxCustomerId(workxCustomerId);

      let baseSlug = ctx.slugify(parsed.data.slug || cleanName);
      if (!baseSlug) baseSlug = 'project-' + randomBytes(3).toString('hex');
      let slug = baseSlug;
      let suffix = 2;
      while ((await pool.query('SELECT 1 FROM projects WHERE slug = $1', [slug])).rowCount > 0) {
        slug = `${baseSlug}-${suffix++}`;
      }

      const cleanRefs = Array.isArray(references)
        ? references
            .filter(pair => Array.isArray(pair) && pair.length >= 2)
            .map(([label, url]) => [String(label || '').trim().slice(0, 120), ctx.sanitizeUrl(url)])
            .filter(([label, url]) => label && url)
        : [];

      const { project, newlyLinkedUsers } = await withTransaction(async client => {
        const pRes = await client.query(
          `INSERT INTO projects(slug, name, business_name, contact_email, intro, accent_color, references_json, company_id, workx_customer_id)
           VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9)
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
            JSON.stringify(cleanRefs),
            apiKey.companyId,
            cleanWorkxCustomerId,
          ]
        );
        const p = pRes.rows[0];
        const secList = Array.isArray(sections) ? sections : [];
        let sOrder = 0;
        for (const s of secList) {
          const sName = typeof s?.name === 'string' ? s.name.trim().slice(0, 120) : '';
          if (!sName) continue;
          const sRes = await client.query(
            `INSERT INTO project_sections(project_id, name, group_name, intro, sort_order)
             VALUES($1, $2, $3, $4, $5) RETURNING id`,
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

        const linkResult = await linkClientsToProject({
          project: p,
          clientUserIds: Array.isArray(clientUserIds) ? clientUserIds : [],
          autoMatch: autoLinkClients !== false,
          workxCustomerId: cleanWorkxCustomerId,
          contactEmail: p.contact_email,
          db: client,
        });

        return { project: p, newlyLinkedUsers: linkResult.newlyLinkedUsers };
      });

      if (notifyLinkedClients === true && newlyLinkedUsers.length > 0) {
        const portalUrl = `${ctx.getBaseUrl(req)}/`;
        const byEmail = new Map();
        for (const u of newlyLinkedUsers) {
          const em = (u.email || '').trim().toLowerCase();
          if (!em || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) continue;
          if (!byEmail.has(em)) byEmail.set(em, []);
          byEmail.get(em).push({ username: u.username, displayName: u.displayName });
        }
        for (const [to, usernames] of byEmail.entries()) {
          await sendProjectAccessGrantedEmail({
            company,
            to,
            projectName: project.name,
            businessName: project.business_name,
            portalUrl,
            usernames,
          }).catch(() => {});
        }
      }

      mkdirSync(path.join(ctx.clientsDir, slug), { recursive: true });
      return send(201, {
        project: {
          id: project.id,
          slug: project.slug,
          name: project.name,
          businessName: project.business_name,
          contactEmail: project.contact_email,
          intro: project.intro,
          accentColor: project.accent_color,
          status: project.status,
          workxCustomerId: project.workx_customer_id ?? null,
          createdAt: project.created_at,
        },
        autoLinkedClients: newlyLinkedUsers,
      });
    }
  }

  // Company-level Client Directory & Auto-Linking (/api/v1/clients...)
  if (req.method === 'GET' && pathname === '/api/v1/clients') {
    if (!hasScope(apiKey, 'admin') || membership || apiKey.projectId != null) {
      return send(403, { error: 'Listing company clients requires a global API key with "admin" scope.', code: 'FORBIDDEN' });
    }
    const [clients, smtpConfigured] = await Promise.all([
      listCompanyClients(company),
      isSmtpConfigured(company),
    ]);
    return send(200, { clients, smtpConfigured });
  }

  if (req.method === 'POST' && pathname === '/api/v1/clients/auto-link') {
    if (!hasScope(apiKey, 'admin') || membership || apiKey.projectId != null) {
      return send(403, { error: 'Auto-linking clients requires a global API key with "admin" scope.', code: 'FORBIDDEN' });
    }
    const parsed = req.headers['content-type']?.startsWith('application/json')
      ? await ctx.readJsonBody(req)
      : { data: {} };
    if (parsed.error) return send(parsed.code, { error: parsed.error, code: 'BAD_REQUEST' });
    const notifyClients = parsed.data?.notifyClients === true;

    const result = await autoLinkAllCompanyClients(company);
    const notifiedEmails = [];
    if (notifyClients && result.links.length > 0) {
      const portalUrl = `${ctx.getBaseUrl(req)}/`;
      const grouped = new Map();
      for (const link of result.links) {
        const em = (link.email || '').trim().toLowerCase();
        if (!em || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) continue;
        const key = `${link.projectId}:${em}`;
        if (!grouped.has(key)) {
          grouped.set(key, {
            to: em,
            projectName: link.projectName,
            usernames: [],
          });
        }
        grouped.get(key).usernames.push({ username: link.username, displayName: link.displayName });
      }
      for (const item of grouped.values()) {
        const resMail = await sendProjectAccessGrantedEmail({
          company,
          to: item.to,
          projectName: item.projectName,
          businessName: '',
          portalUrl,
          usernames: item.usernames,
        });
        if (resMail.sent) notifiedEmails.push(item.to);
      }
    }
    return send(200, { ...result, notifiedEmails });
  }

  const clientItemMatch = pathname.match(/^\/api\/v1\/clients\/(\d+)$/);
  if (clientItemMatch) {
    if (!hasScope(apiKey, 'admin') || membership || apiKey.projectId != null) {
      return send(403, { error: 'Managing company clients requires a global API key with "admin" scope.', code: 'FORBIDDEN' });
    }
    const clientUserId = Number(clientItemMatch[1]);
    if (req.method === 'PATCH') {
      const parsed = await ctx.readJsonBody(req);
      if (parsed.error) return send(parsed.code, { error: parsed.error, code: 'BAD_REQUEST' });
      const curRes = await pool.query(
        "SELECT * FROM users WHERE id = $1 AND company_id = $2 AND account_type = 'client' AND NOT collaborator",
        [clientUserId, company]
      );
      if (curRes.rowCount === 0) return send(404, { error: 'Client account not found.', code: 'NOT_FOUND' });
      const cur = curRes.rows[0];
      const d = parsed.data;
      const displayName =
        typeof d.displayName === 'string' && d.displayName.trim()
          ? d.displayName.trim().slice(0, 80)
          : cur.display_name;
      const email =
        typeof d.email === 'string' ? d.email.trim().slice(0, 180) : cur.email;
      const active = typeof d.active === 'boolean' ? d.active : cur.active;
      const workxCustomerId =
        'workxCustomerId' in d ? parseWorkxCustomerId(d.workxCustomerId) : cur.workx_customer_id;

      const updRes = await pool.query(
        `UPDATE users
         SET display_name = $1, email = $2, active = $3, workx_customer_id = $4
         WHERE id = $5 AND company_id = $6 AND account_type = 'client' AND NOT collaborator
         RETURNING *`,
        [displayName, email, active, workxCustomerId, clientUserId, company]
      );
      const updatedUser = updRes.rows[0];
      let newlyLinkedProjects = [];
      if (d.autoLinkProjects === true && updatedUser.active) {
        newlyLinkedProjects = await linkClientToMatchingProjects({
          user: updatedUser,
          companyId: company,
        });
      }
      const allClients = await listCompanyClients(company);
      const refreshed = allClients.find(c => c.id === clientUserId) || null;
      return send(200, { client: refreshed, newlyLinkedProjects });
    }
    if (req.method === 'DELETE') {
      const del = await pool.query(
        "DELETE FROM users WHERE id = $1 AND company_id = $2 AND account_type = 'client' AND NOT collaborator",
        [clientUserId, company]
      );
      if (del.rowCount === 0) return send(404, { error: 'Client account not found.', code: 'NOT_FOUND' });
      return send(200, { deleted: true });
    }
  }

  // Project-scoped routes: /api/v1/projects/:slug...
  const projMatch = pathname.match(/^\/api\/v1\/projects\/([a-z0-9-]+)(\/.*)?$/);
  if (!projMatch) {
    return send(404, { error: 'Unknown API v1 route', code: 'NOT_FOUND' });
  }

  const slug = projMatch[1];
  const subPath = projMatch[2] || '';
  const projRes = await pool.query('SELECT * FROM projects WHERE slug = $1 AND company_id=$2', [slug,apiKey.companyId]);
  if (projRes.rowCount === 0) {
    return send(404, { error: 'Project not found.', code: 'NOT_FOUND' });
  }
  const project = projRes.rows[0];
  if (apiKey.projectId != null && apiKey.projectId !== project.id) {
    return send(403, { error: 'API key is not authorized for this project.', code: 'FORBIDDEN' });
  }

  if (membership) {
    const grant=await pool.query('SELECT 1 FROM project_staff WHERE project_id=$1 AND membership_id=$2',[project.id,membership]);
    if (!grant.rowCount) return send(403,{error:'Project assignment required'});
    apiKey.scopes=apiKey.scopes.filter(s=>s==='read'||s==='write');
  }
  if (subPath==='/access') {
    if (!hasScope(apiKey,'admin') || apiKey.projectId || membership) return send(403,{error:'Admin required'});
    if (req.method==='PUT') {
      const parsed=await ctx.readJsonBody(req);
      if (parsed.error) return send(400,{error:'Invalid access settings'});
      const {members,upload,comment}=parsed.data;
      if (!Array.isArray(members) || !members.every(Number.isSafeInteger)) return send(400,{error:'Invalid members'});
      await withTransaction(async db=>{
        await db.query('UPDATE projects SET client_upload=$1,client_comment=$2 WHERE id=$3',[upload===true,comment===true,project.id]);
        await db.query('DELETE FROM project_staff WHERE project_id=$1',[project.id]);
        await db.query('INSERT INTO project_staff SELECT $1,unnest($2::bigint[])',[project.id,members]);
        await db.query('INSERT INTO project_audit(company_id,actor,action) VALUES($1,$2,$3)',
          [company,actor,JSON.stringify({project:project.id,members,upload,comment})]);
      });
      return send(200,{saved:true});
    }
    if (req.method==='GET') {
      const staff=await pool.query('SELECT membership_id FROM project_staff WHERE project_id=$1',[project.id]);
      return send(200,{members:staff.rows.map(s=>Number(s.membership_id)),upload:project.client_upload,comment:project.client_comment});
    }
  }

  // Sync Workx team contacts for @mentions
  if (req.method === 'PUT' && subPath === '/team-contacts') {
    if (!hasScope(apiKey, 'read')) return send(403, { error: 'Read scope required.', code: 'FORBIDDEN' });
    const parsed = await ctx.readJsonBody(req);
    if (parsed.error) return send(parsed.code, { error: parsed.error, code: 'BAD_REQUEST' });
    await syncProjectTeamContacts(project.id, parsed.data.contacts || []);
    const participants = await getProjectParticipants(project.id, company);
    return send(200, { saved: true, participants });
  }

  // Owner-only permission management; project staff / project-bound API keys
  // cannot grant themselves or other people additional workspace access.
  if (subPath === '/collaboration') {
    if (!hasScope(apiKey,'admin') || apiKey.projectId || membership) return send(403,{error:'Project owner access required.'});
    if (req.method === 'GET') {
      const users = await pool.query(`SELECT u.id,u.username,u.display_name AS "displayName",u.email,u.active,(u.collaborator OR m.collaborator) AS collaborator,u.avatar FROM project_client_members m JOIN users u ON u.id=m.user_id WHERE m.project_id=$1 AND u.company_id=$2 AND u.account_type='client' ORDER BY u.display_name,u.id`,[project.id,company]);
      return send(200,{teams:project.collab_teams,ownerName:project.owner_name || actorName,users:users.rows});
    }
    if (req.method !== 'PUT') return send(405,{error:'Unknown operation.'});
    const parsed = await ctx.readJsonBody(req);
    if (parsed.error) return send(parsed.code,{error:parsed.error});
    const v=parsed.data;
    try {
      await withTransaction(async db=>{
        const live=(await db.query('SELECT * FROM projects WHERE id=$1 AND company_id=$2 FOR UPDATE',[project.id,company])).rows[0];
        if(!live) throw new Error('Project not found.');
        const users=(await db.query("SELECT u.id,u.active,(u.collaborator OR m.collaborator) AS collaborator FROM project_client_members m JOIN users u ON u.id=m.user_id WHERE m.project_id=$1 AND u.company_id=$2 AND u.account_type='client'",[project.id,company])).rows;
        let convertedClientUserIds = [];
        if (v.convertClientUserIds !== undefined) {
          const ids = v.convertClientUserIds;
          if (!Array.isArray(ids) || !ids.length || ids.length > 100 ||
              ids.some(id => !Number.isSafeInteger(id) || id === v.revokeUserId || !users.some(u => u.id === id && u.active))) {
            throw new Error('Select active clients linked to this project.');
          }
          const selected = users.filter(u => ids.includes(u.id) && !u.collaborator);
          if (selected.length) {
            convertedClientUserIds = selected.map(u => u.id);
            const result = await db.query(
              `UPDATE project_client_members m SET collaborator=TRUE
               FROM users u WHERE m.project_id=$1 AND m.user_id=u.id AND u.id=ANY($2::int[])
                 AND u.company_id=$3 AND u.account_type='client' AND u.active`,
              [project.id, convertedClientUserIds, company]
            );
            if (result.rowCount !== selected.length) throw new Error('A selected client is no longer linked or active.');
            for (const u of selected) u.collaborator = true;
          }
        }
        let teams=live.collab_teams;
        if(v.teams!==undefined) {
          teams=validateTeams(v.teams,users);
          // A deleted team's grants must not resurrect if the ID is reused.
          const valid=teams.map(t=>t.id);
          for(const table of ['project_sections','project_tasks']) await db.query(`UPDATE ${table} SET access=jsonb_set(access,'{teamIds}',COALESCE((SELECT jsonb_agg(x) FROM jsonb_array_elements_text(access->'teamIds') x WHERE x=ANY($2::text[])),'[]'::jsonb)) WHERE project_id=$1 AND access IS NOT NULL`,[project.id,valid]);
        }
        if(v.revokeUserId!==undefined) {
          if(!users.some(u=>u.id===v.revokeUserId && u.collaborator)) throw new Error('Collaborator not found.');
          await unlinkClientFromProject(project.id,v.revokeUserId,company,db);
          teams=teams.map(t=>({...t,memberIds:t.memberIds.filter(id=>id!==v.revokeUserId)}));
          for(const table of ['project_sections','project_tasks']) await db.query(`UPDATE ${table} SET access=jsonb_set(access,'{memberIds}',COALESCE((SELECT jsonb_agg(x) FROM jsonb_array_elements(access->'memberIds') x WHERE x<>to_jsonb($2::int)),'[]'::jsonb)) WHERE project_id=$1 AND access IS NOT NULL`,[project.id,v.revokeUserId]);
          users.find(u=>u.id===v.revokeUserId).active=false;
        }
        if(v.assignment!==undefined) {
          const a=v.assignment;
          if(!a||!['section','task'].includes(a.type)||!Number.isSafeInteger(a.id)) throw new Error('Invalid assignment.');
          const access=a.type==='task' && a.access===null ? null : validateAccess(a.access,users,teams);
          const table=a.type==='section'?'project_sections':'project_tasks';
          const result=await db.query(`UPDATE ${table} SET access=$1::jsonb WHERE id=$2 AND project_id=$3`,[access===null?null:JSON.stringify(access),a.id,project.id]);
          if(!result.rowCount) throw new Error('Workstream or milestone not found.');
        }
        const ownerName=v.ownerName===undefined?(live.owner_name||actorName):ctx.sanitizeAuthor(v.ownerName);
        if(!ownerName) throw new Error('Enter the project owner name.');
        await db.query('UPDATE projects SET collab_teams=$1::jsonb,owner_name=$2 WHERE id=$3',[JSON.stringify(teams),ownerName,project.id]);
        await db.query('INSERT INTO project_audit(company_id,actor,action) VALUES($1,$2,$3)',[company,actorName,JSON.stringify({project:project.id,action:'collaboration.updated',assignment:v.assignment,revoked:v.revokeUserId,convertedClientUserIds,teamsChanged:v.teams!==undefined})]);
      });
      return send(200,{saved:true});
    } catch(err) {
      if(err.code) throw err;
      return send(400,{error:err.message});
    }
  }

  const syntheticUser = {
    id: 0,
    username: `api-key-${apiKey.id}`,
    displayName: actorName,
    email: '',
    accountType: 'developer',
    role: 'owner',
    projectId: project.id,
    projectSlug: project.slug,
    projectName: project.name,
  };

  // GET / PATCH / DELETE /api/v1/projects/:slug
  if (subPath === '') {
    if (req.method === 'GET') {
      if (!hasScope(apiKey, 'read')) {
        return send(403, { error: 'API key lacks "read" scope.', code: 'FORBIDDEN' });
      }
      if (!project.owner_name && !membership && !apiKey.projectId && hasScope(apiKey,'admin') && req.headers['x-cashtrack-name']) {
        const owner=(await pool.query("UPDATE projects SET owner_name=$1 WHERE id=$2 AND owner_name='' RETURNING owner_name",[actorName,project.id])).rows[0];
        project.owner_name=owner?.owner_name || (await pool.query('SELECT owner_name FROM projects WHERE id=$1',[project.id])).rows[0]?.owner_name;
      }
      const state = await ctx.buildProjectState(project, syntheticUser, '/api/v1/projects');
      const allTasks = state.sections.flatMap(s => s.tasks || []);
      const doneTasks = allTasks.filter(t => t.status === 'done').length;
      const activeTasks = allTasks.filter(t => t.status === 'active').length;
      const openTasks = allTasks.length - doneTasks - activeTasks;
      const percentComplete = allTasks.length ? Math.round((doneTasks / allTasks.length) * 100) : 0;
      return send(200, {
        ...state,
        progress: {
          totalTasks: allTasks.length,
          doneTasks,
          activeTasks,
          openTasks,
          percentComplete,
        },
      });
    }

    if (req.method === 'PATCH') {
      if (!hasScope(apiKey, 'admin')) {
        return send(403, { error: 'Updating project metadata requires "admin" scope.', code: 'FORBIDDEN' });
      }
      const parsed = await ctx.readJsonBody(req);
      if (parsed.error) return send(parsed.code, { error: parsed.error, code: 'BAD_REQUEST' });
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
            .map(([label, url]) => [String(label || '').trim().slice(0, 120), ctx.sanitizeUrl(url)])
            .filter(([label, url]) => label && url)
        : project.references_json;
      const workxCustomerId =
        'workxCustomerId' in d ? parseWorkxCustomerId(d.workxCustomerId) : project.workx_customer_id;

      const updated = await pool.query(
        `UPDATE projects
         SET name = $1, business_name = $2, contact_email = $3, intro = $4, accent_color = $5, references_json = $6, status = $7, workx_customer_id = $8, updated_at = NOW()
         WHERE id = $9 RETURNING *`,
        [name, businessName, contactEmail, intro, accentColor, JSON.stringify(refs), status, workxCustomerId, project.id]
      );
      const p = updated.rows[0];
      let autoLinkedClients = [];
      const shouldAutoLink =
        d.autoLinkClients === true ||
        (d.autoLinkClients !== false && (Boolean(workxCustomerId) || Boolean(contactEmail)));
      if (shouldAutoLink) {
        const linkRes = await linkClientsToProject({
          project: p,
          clientUserIds: Array.isArray(d.clientUserIds) ? d.clientUserIds : [],
          autoMatch: true,
          workxCustomerId,
          contactEmail,
        });
        autoLinkedClients = linkRes.newlyLinkedUsers;
        if (d.notifyLinkedClients === true && autoLinkedClients.length > 0) {
          const portalUrl = `${ctx.getBaseUrl(req)}/`;
          const byEmail = new Map();
          for (const u of autoLinkedClients) {
            const em = (u.email || '').trim().toLowerCase();
            if (!em || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) continue;
            if (!byEmail.has(em)) byEmail.set(em, []);
            byEmail.get(em).push({ username: u.username, displayName: u.displayName });
          }
          for (const [to, usernames] of byEmail.entries()) {
            await sendProjectAccessGrantedEmail({
              company,
              to,
              projectName: p.name,
              businessName: p.business_name,
              portalUrl,
              usernames,
            }).catch(() => {});
          }
        }
      }
      return send(200, {
        project: {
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
          workxCustomerId: p.workx_customer_id ?? null,
          updatedAt: p.updated_at,
        },
        autoLinkedClients,
      });
    }

    if (req.method === 'DELETE') {
      if (!hasScope(apiKey, 'admin') || apiKey.projectId != null) {
        return send(403, {
          error: 'Deleting projects requires a global API key with "admin" scope.',
          code: 'FORBIDDEN',
        });
      }
      const shots = await pool.query(
        'SELECT filename FROM collab_screenshots WHERE project_id = $1',
        [project.id]
      );
      await pool.query('DELETE FROM projects WHERE id = $1', [project.id]);
      for (const s of shots.rows) {
        const p = path.join(ctx.uploadsDir, s.filename);
        if (existsSync(p)) {
          try { unlinkSync(p); } catch {}
        }
      }
      deleteProjectFilesDirectory(ctx.filesDir, project.slug);
      return send(200, { deleted: true });
    }
  }

  // Sections
  if (subPath === '/sections') {
    if (req.method === 'GET') {
      if (!hasScope(apiKey, 'read')) return send(403, { error: 'Read scope required.', code: 'FORBIDDEN' });
      const r = await pool.query(
        'SELECT id, name, group_name, intro, sort_order, created_at FROM project_sections WHERE project_id = $1 ORDER BY sort_order ASC, id ASC',
        [project.id]
      );
      return send(200, {
        sections: r.rows.map(s => ({
          id: s.id,
          name: s.name,
          group: s.group_name,
          intro: s.intro,
          sortOrder: s.sort_order,
          createdAt: s.created_at,
        })),
      });
    }
    if (req.method === 'POST') {
      if (!hasScope(apiKey, 'write')) return send(403, { error: 'Write scope required.', code: 'FORBIDDEN' });
      const parsed = await ctx.readJsonBody(req);
      if (parsed.error) return send(parsed.code, { error: parsed.error, code: 'BAD_REQUEST' });
      const name = typeof parsed.data.name === 'string' ? parsed.data.name.trim().slice(0, 120) : '';
      if (!name) return send(400, { error: 'Section name is required.', code: 'BAD_REQUEST' });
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
         VALUES($1, $2, $3, $4, $5) RETURNING *`,
        [project.id, name, group, intro, maxRes.rows[0].next_order]
      );
      const s = ins.rows[0];
      return send(201, {
        section: { id: s.id, name: s.name, group: s.group_name, intro: s.intro, sortOrder: s.sort_order },
      });
    }
  }

  const secMatch = subPath.match(/^\/sections\/(\d+)$/);
  if (secMatch) {
    const secId = Number(secMatch[1]);
    if (req.method === 'PATCH') {
      if (!hasScope(apiKey, 'write')) return send(403, { error: 'Write scope required.', code: 'FORBIDDEN' });
      const parsed = await ctx.readJsonBody(req);
      if (parsed.error) return send(parsed.code, { error: parsed.error, code: 'BAD_REQUEST' });
      const cur = await pool.query('SELECT * FROM project_sections WHERE id = $1 AND project_id = $2', [
        secId,
        project.id,
      ]);
      if (cur.rowCount === 0) return send(404, { error: 'Section not found.', code: 'NOT_FOUND' });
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
      const upd = await pool.query(
        'UPDATE project_sections SET name = $1, group_name = $2, intro = $3 WHERE id = $4 RETURNING *',
        [name, group, intro, secId]
      );
      const s = upd.rows[0];
      return send(200, {
        section: { id: s.id, name: s.name, group: s.group_name, intro: s.intro, sortOrder: s.sort_order },
      });
    }
    if (req.method === 'DELETE') {
      if (!hasScope(apiKey, 'admin')) return send(403, { error: 'Admin scope required.', code: 'FORBIDDEN' });
      const del = await pool.query('DELETE FROM project_sections WHERE id = $1 AND project_id = $2', [
        secId,
        project.id,
      ]);
      if (del.rowCount === 0) return send(404, { error: 'Section not found.', code: 'NOT_FOUND' });
      return send(200, { deleted: true });
    }
  }

  // Tasks
  if (subPath === '/tasks') {
    if (req.method === 'GET') {
      if (!hasScope(apiKey, 'read')) return send(403, { error: 'Read scope required.', code: 'FORBIDDEN' });
      const status = urlObj.searchParams.get('status');
      const sectionId = urlObj.searchParams.get('sectionId');
      const conds = ['project_id = $1'];
      const params = [project.id];
      if (status && ['open', 'active', 'done'].includes(status)) {
        params.push(status);
        conds.push(`status = $${params.length}`);
      }
      if (sectionId && /^\d+$/.test(sectionId)) {
        params.push(Number(sectionId));
        conds.push(`section_id = $${params.length}`);
      }
      const r = await pool.query(
        `SELECT id, section_id, title, detail, status, sort_order, created_at, updated_at
         FROM project_tasks WHERE ${conds.join(' AND ')} ORDER BY sort_order ASC, id ASC`,
        params
      );
      return send(200, {
        tasks: r.rows.map(t => ({
          id: t.id,
          sectionId: t.section_id,
          title: t.title,
          detail: t.detail,
          status: t.status,
          sortOrder: t.sort_order,
          createdAt: t.created_at,
          updatedAt: t.updated_at,
        })),
      });
    }
    if (req.method === 'POST') {
      if (!hasScope(apiKey, 'write')) return send(403, { error: 'Write scope required.', code: 'FORBIDDEN' });
      const parsed = await ctx.readJsonBody(req);
      if (parsed.error) return send(parsed.code, { error: parsed.error, code: 'BAD_REQUEST' });
      const sectionId = Number(parsed.data.sectionId);
      const title = typeof parsed.data.title === 'string' ? parsed.data.title.trim().slice(0, 200) : '';
      if (!sectionId || !title) {
        return send(400, { error: 'sectionId and title are required.', code: 'BAD_REQUEST' });
      }
      const secCheck = await pool.query(
        'SELECT id FROM project_sections WHERE id = $1 AND project_id = $2',
        [sectionId, project.id]
      );
      if (secCheck.rowCount === 0) return send(404, { error: 'Section not found.', code: 'NOT_FOUND' });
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
         VALUES($1, $2, $3, $4, $5, $6) RETURNING *`,
        [project.id, sectionId, title, detail, status, maxRes.rows[0].next_order]
      );
      const t = ins.rows[0];
      return send(201, {
        task: {
          id: t.id,
          sectionId: t.section_id,
          title: t.title,
          detail: t.detail,
          status: t.status,
          sortOrder: t.sort_order,
        },
      });
    }
  }

  const taskMatch = subPath.match(/^\/tasks\/(\d+)$/);
  if (taskMatch) {
    const taskId = Number(taskMatch[1]);
    if (req.method === 'PATCH') {
      if (!hasScope(apiKey, 'write')) return send(403, { error: 'Write scope required.', code: 'FORBIDDEN' });
      const parsed = await ctx.readJsonBody(req);
      if (parsed.error) return send(parsed.code, { error: parsed.error, code: 'BAD_REQUEST' });
      const cur = await pool.query('SELECT * FROM project_tasks WHERE id = $1 AND project_id = $2', [
        taskId,
        project.id,
      ]);
      if (cur.rowCount === 0) return send(404, { error: 'Task not found.', code: 'NOT_FOUND' });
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
      const { role, author } = resolveAuthorAndRole(
        apiKey,
        parsed.data.role,
        parsed.data.author,
        ctx.sanitizeAuthor
      );

      const updated = await withTransaction(async client => {
        const uRes = await client.query(
          'UPDATE project_tasks SET title = $1, detail = $2, status = $3, updated_at = NOW() WHERE id = $4 RETURNING *',
          [title, detail, status, taskId]
        );
        if (status !== row.status) {
          const label = { open: 'not started', active: 'in progress', done: 'completed' }[status];
          await client.query(
            `INSERT INTO project_activity(project_id, task_id, role, author, kind, body)
             VALUES($1, $2, $3, $4, 'status', $5)`,
            [project.id, taskId, role, author, `Marked item as ${label}.`]
          );
        }
        return uRes.rows[0];
      });
      let milestoneNotification = null;
      if (status === 'done' && row.status !== 'done' && parsed.data.notifyMilestone !== false) {
        milestoneNotification = await notifyMilestoneCompleted({
          project,
          taskId,
          taskTitle: updated.title,
          completedBy: author,
          portalUrl: `${ctx.getBaseUrl(req)}/p/${project.slug}`,
        }).catch(() => null);
      }
      return send(200, {
        task: {
          id: updated.id,
          sectionId: updated.section_id,
          title: updated.title,
          detail: updated.detail,
          status: updated.status,
          sortOrder: updated.sort_order,
          updatedAt: updated.updated_at,
        },
        milestoneNotification,
      });
    }
    if (req.method === 'DELETE') {
      if (!hasScope(apiKey, 'admin')) return send(403, { error: 'Admin scope required.', code: 'FORBIDDEN' });
      const del = await pool.query('DELETE FROM project_tasks WHERE id = $1 AND project_id = $2', [
        taskId,
        project.id,
      ]);
      if (del.rowCount === 0) return send(404, { error: 'Task not found.', code: 'NOT_FOUND' });
      return send(200, { deleted: true });
    }
  }

  // Subtasks
  const taskSubMatch = subPath.match(/^\/tasks\/(\d+)\/subtasks$/);
  if (taskSubMatch && req.method === 'POST') {
    if (!hasScope(apiKey, 'write')) return send(403, { error: 'Write scope required.', code: 'FORBIDDEN' });
    const taskId = Number(taskSubMatch[1]);
    const parsed = await ctx.readJsonBody(req);
    if (parsed.error) return send(parsed.code, { error: parsed.error, code: 'BAD_REQUEST' });
    const title = typeof parsed.data.title === 'string' ? parsed.data.title.trim() : '';
    if (!title || title.length > 240) {
      return send(400, { error: 'Subtask title must be 1-240 characters.', code: 'BAD_REQUEST' });
    }
    const tCheck = await pool.query('SELECT id FROM project_tasks WHERE id = $1 AND project_id = $2', [
      taskId,
      project.id,
    ]);
    if (tCheck.rowCount === 0) return send(404, { error: 'Task not found.', code: 'NOT_FOUND' });
    const { role, author } = resolveAuthorAndRole(
      apiKey,
      parsed.data.role,
      parsed.data.author,
      ctx.sanitizeAuthor
    );
    const created = await withTransaction(async client => {
      const ins = await client.query(
        `INSERT INTO task_subtasks(project_id, task_id, title, done, role, author)
         VALUES($1, $2, $3, $4, $5, $6) RETURNING *`,
        [project.id, taskId, title, Boolean(parsed.data.done), role, author]
      );
      await client.query(
        `INSERT INTO project_activity(project_id, task_id, role, author, kind, body)
         VALUES($1, $2, $3, $4, 'subtask', $5)`,
        [project.id, taskId, role, author, `Added checklist item: “${title}”.`]
      );
      return ins.rows[0];
    });
    return send(201, {
      subtask: {
        id: created.id,
        taskId: created.task_id,
        title: created.title,
        done: created.done,
        role: created.role,
        author: created.author,
        createdAt: created.created_at,
      },
    });
  }

  const subMatch = subPath.match(/^\/subtasks\/(\d+)$/);
  if (subMatch) {
    const subId = Number(subMatch[1]);
    if (req.method === 'PATCH') {
      if (!hasScope(apiKey, 'write')) return send(403, { error: 'Write scope required.', code: 'FORBIDDEN' });
      const parsed = await ctx.readJsonBody(req);
      if (parsed.error) return send(parsed.code, { error: parsed.error, code: 'BAD_REQUEST' });
      const r = await pool.query('SELECT * FROM task_subtasks WHERE id = $1 AND project_id = $2', [
        subId,
        project.id,
      ]);
      if (r.rowCount === 0) return send(404, { error: 'Subtask not found.', code: 'NOT_FOUND' });
      const cur = r.rows[0];
      const done = parsed.data.done !== undefined ? Boolean(parsed.data.done) : cur.done;
      const title =
        typeof parsed.data.title === 'string' && parsed.data.title.trim()
          ? parsed.data.title.trim().slice(0, 240)
          : cur.title;
      const { role, author } = resolveAuthorAndRole(
        apiKey,
        parsed.data.role,
        parsed.data.author,
        ctx.sanitizeAuthor
      );
      const upd = await withTransaction(async client => {
        const uRes = await client.query(
          'UPDATE task_subtasks SET done = $1, title = $2, updated_at = NOW() WHERE id = $3 RETURNING *',
          [done, title, subId]
        );
        if (done !== cur.done) {
          await client.query(
            `INSERT INTO project_activity(project_id, task_id, role, author, kind, body)
             VALUES($1, $2, $3, $4, 'subtask', $5)`,
            [
              project.id,
              cur.task_id,
              role,
              author,
              `${done ? 'Checked off' : 'Reopened'} checklist item: “${title}”.`,
            ]
          );
        }
        return uRes.rows[0];
      });
      return send(200, {
        subtask: {
          id: upd.id,
          taskId: upd.task_id,
          title: upd.title,
          done: upd.done,
          updatedAt: upd.updated_at,
        },
      });
    }
    if (req.method === 'DELETE') {
      if (!hasScope(apiKey, 'write')) return send(403, { error: 'Write scope required.', code: 'FORBIDDEN' });
      const del = await pool.query('DELETE FROM task_subtasks WHERE id = $1 AND project_id = $2', [
        subId,
        project.id,
      ]);
      if (del.rowCount === 0) return send(404, { error: 'Subtask not found.', code: 'NOT_FOUND' });
      return send(200, { deleted: true });
    }
  }

  // Activity
  if (req.method === 'GET' && subPath === '/activity') {
    if (!hasScope(apiKey, 'read')) return send(403, { error: 'Read scope required.', code: 'FORBIDDEN' });
    const kind = urlObj.searchParams.get('kind');
    const taskId = urlObj.searchParams.get('taskId');
    const limit = Math.min(Math.max(Number(urlObj.searchParams.get('limit')) || 200, 1), 500);
    const conds = ['project_id = $1'];
    const params = [project.id];
    if (kind) {
      params.push(kind);
      conds.push(`kind = $${params.length}`);
    }
    if (taskId && /^\d+$/.test(taskId)) {
      params.push(Number(taskId));
      conds.push(`task_id = $${params.length}`);
    }
    params.push(limit);
    const r = await pool.query(
      `SELECT id, task_id, role, author, kind, body, created_at
       FROM project_activity WHERE ${conds.join(' AND ')} ORDER BY id DESC LIMIT $${params.length}`,
      params
    );
    return send(200, {
      activity: r.rows.map(a => ({
        id: a.id,
        taskId: a.task_id,
        role: a.role,
        author: a.author,
        kind: a.kind,
        body: a.body,
        date: a.created_at,
      })),
    });
  }

  // Comments
  const commentPostMatch = subPath.match(/^\/tasks\/(\d+)\/comments$/);
  if (commentPostMatch && req.method === 'POST') {
    if (!hasScope(apiKey, 'write')) return send(403, { error: 'Write scope required.', code: 'FORBIDDEN' });
    const taskId = Number(commentPostMatch[1]);
    const parsed = await ctx.readJsonBody(req);
    if (parsed.error) return send(parsed.code, { error: parsed.error, code: 'BAD_REQUEST' });
    const body = typeof parsed.data.body === 'string' ? parsed.data.body.trim() : '';
    if (!body || body.length > 2000) {
      return send(400, { error: 'Comment body must be 1-2000 characters.', code: 'BAD_REQUEST' });
    }
    const tCheck = await pool.query('SELECT id FROM project_tasks WHERE id = $1 AND project_id = $2', [
      taskId,
      project.id,
    ]);
    if (tCheck.rowCount === 0) return send(404, { error: 'Task not found.', code: 'NOT_FOUND' });
    const { role, author } = resolveAuthorAndRole(
      apiKey,
      parsed.data.role,
      parsed.data.author,
      ctx.sanitizeAuthor
    );
    const ins = await pool.query(
      `INSERT INTO project_activity(project_id, task_id, role, author, kind, body)
       VALUES($1, $2, $3, $4, 'comment', $5) RETURNING *`,
      [project.id, taskId, role, author, body]
    );
    const c = ins.rows[0];
    return send(201, {
      comment: {
        id: c.id,
        taskId: c.task_id,
        role: c.role,
        author: c.author,
        body: c.body,
        date: c.created_at,
      },
    });
  }

  const delCommentMatch = subPath.match(/^\/comments\/(\d+)$/);
  if (delCommentMatch && req.method === 'DELETE') {
    if (!hasScope(apiKey, 'write')) return send(403, { error: 'Write scope required.', code: 'FORBIDDEN' });
    const cid = Number(delCommentMatch[1]);
    const del = await pool.query(
      "DELETE FROM project_activity WHERE id = $1 AND project_id = $2 AND kind = 'comment' AND task_id IS NOT NULL",
      [cid, project.id]
    );
    if (del.rowCount === 0) return send(404, { error: 'Comment not found.', code: 'NOT_FOUND' });
    return send(200, { deleted: true });
  }

  // Messages
  if (subPath === '/messages') {
    if (req.method === 'GET') {
      if (!hasScope(apiKey, 'read')) return send(403, { error: 'Read scope required.', code: 'FORBIDDEN' });
      const r = await pool.query(
        'SELECT id, role, author, body, link_url, link_title, mentions_json, references_json, created_at FROM collab_messages WHERE project_id = $1 ORDER BY id ASC LIMIT 500',
        [project.id]
      );
      return send(200, {
        messages: r.rows.map(m => ({
          id: m.id,
          role: m.role,
          author: m.author,
          body: m.body,
          linkUrl: m.link_url,
          linkTitle: m.link_title,
          mentions: Array.isArray(m.mentions_json) ? m.mentions_json : [],
          references: Array.isArray(m.references_json) ? m.references_json : [],
          createdAt: m.created_at,
        })),
      });
    }
    if (req.method === 'POST') {
      if (!hasScope(apiKey, 'write')) return send(403, { error: 'Write scope required.', code: 'FORBIDDEN' });
      const parsed = await ctx.readJsonBody(req);
      if (parsed.error) return send(parsed.code, { error: parsed.error, code: 'BAD_REQUEST' });
      const v = parsed.data;
      const body = typeof v.body === 'string' ? v.body.trim() : '';
      if (body.length > 4000) return send(400, { error: 'Message exceeds 4,000 characters.', code: 'BAD_REQUEST' });
      let linkUrl = '';
      if (v.linkUrl && String(v.linkUrl).trim()) {
        const clean = ctx.sanitizeUrl(String(v.linkUrl));
        if (!clean) return send(400, { error: 'Link URL must start with http:// or https://', code: 'BAD_REQUEST' });
        linkUrl = clean;
      }
      const linkTitle = typeof v.linkTitle === 'string' ? v.linkTitle.trim().slice(0, 140) : '';
      const screenshotIds = Array.isArray(v.screenshotIds)
        ? v.screenshotIds.filter(n => Number.isInteger(n) && n > 0).slice(0, 10)
        : [];
      const { role, author } = resolveAuthorAndRole(apiKey, v.role, v.author, ctx.sanitizeAuthor);
      const { storedMentions, storedReferences, recipientTargets } =
        await resolveChatMentionsAndRefs({
          project,
          role,
          body,
          rawMentions: v.mentions,
          rawReferences: v.references,
        });
      if (!body && !linkUrl && screenshotIds.length === 0 && storedReferences.length === 0) {
        return send(400, { error: 'Provide body, linkUrl, screenshotIds, or references.', code: 'BAD_REQUEST' });
      }
      const msg = await withTransaction(async client => {
        const mRes = await client.query(
          `INSERT INTO collab_messages(project_id, role, author, body, link_url, link_title, mentions_json, references_json)
           VALUES($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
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
        const row = mRes.rows[0];
        for (const sid of screenshotIds) {
          await client.query(
            `UPDATE collab_screenshots
             SET message_id = $1, caption = CASE WHEN caption = '' THEN $2 ELSE caption END
             WHERE id = $3 AND project_id = $4 AND message_id IS NULL`,
            [row.id, body.slice(0, 180), sid, project.id]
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
        if (screenshotIds.length) parts.push(`attached ${screenshotIds.length} screenshot(s)`);
        if (storedReferences.length) parts.push(`referenced ${storedReferences.length} item(s)`);
        if (linkUrl) parts.push(`shared link ${linkTitle || linkUrl}`);
        await client.query(
          `INSERT INTO project_activity(project_id, task_id, role, author, kind, body)
           VALUES($1, NULL, $2, $3, 'collab', $4)`,
          [project.id, role, author, `Collab chat: ${parts.join(' · ')}`]
        );
        return row;
      });
      const mentionNotification = await dispatchMentionEmails({
        project,
        senderName: author,
        messageBody: body,
        portalUrl: `${ctx.getBaseUrl(req)}/p/${project.slug}`,
        recipientTargets,
        references: storedReferences,
      }).catch(() => null);
      return send(201, {
        message: {
          id: msg.id,
          role: msg.role,
          author: msg.author,
          body: msg.body,
          linkUrl: msg.link_url,
          linkTitle: msg.link_title,
          mentions: Array.isArray(msg.mentions_json) ? msg.mentions_json : [],
          references: Array.isArray(msg.references_json) ? msg.references_json : [],
          createdAt: msg.created_at,
        },
        mentionNotification,
      });
    }
  }

  const msgDelMatch = subPath.match(/^\/messages\/(\d+)$/);
  if (msgDelMatch && req.method === 'DELETE') {
    if (!hasScope(apiKey, 'write')) return send(403, { error: 'Write scope required.', code: 'FORBIDDEN' });
    const id = Number(msgDelMatch[1]);
    const del = await pool.query('DELETE FROM collab_messages WHERE id = $1 AND project_id = $2', [
      id,
      project.id,
    ]);
    if (del.rowCount === 0) return send(404, { error: 'Message not found.', code: 'NOT_FOUND' });
    return send(200, { deleted: true });
  }

  // Links
  if (subPath === '/links') {
    if (req.method === 'GET') {
      if (!hasScope(apiKey, 'read')) return send(403, { error: 'Read scope required.', code: 'FORBIDDEN' });
      const r = await pool.query(
        'SELECT id, title, url, category, note, role, author, created_at FROM collab_links WHERE project_id = $1 ORDER BY id DESC',
        [project.id]
      );
      return send(200, {
        links: r.rows.map(l => ({
          id: l.id,
          title: l.title,
          url: l.url,
          category: l.category,
          note: l.note,
          role: l.role,
          author: l.author,
          createdAt: l.created_at,
        })),
      });
    }
    if (req.method === 'POST') {
      if (!hasScope(apiKey, 'write')) return send(403, { error: 'Write scope required.', code: 'FORBIDDEN' });
      const parsed = await ctx.readJsonBody(req);
      if (parsed.error) return send(parsed.code, { error: parsed.error, code: 'BAD_REQUEST' });
      const v = parsed.data;
      const cleanUrl = ctx.sanitizeUrl(v.url);
      if (!cleanUrl) return send(400, { error: 'Enter a valid http:// or https:// URL.', code: 'BAD_REQUEST' });
      const title =
        typeof v.title === 'string' && v.title.trim()
          ? v.title.trim().slice(0, 140)
          : new URL(cleanUrl).hostname;
      const category = ctx.ALLOWED_CATEGORIES.has(v.category) ? v.category : 'General';
      const note = typeof v.note === 'string' ? v.note.trim().slice(0, 400) : '';
      const { role, author } = resolveAuthorAndRole(apiKey, v.role, v.author, ctx.sanitizeAuthor);
      const inserted = await withTransaction(async client => {
        const ins = await client.query(
          `INSERT INTO collab_links(project_id, title, url, category, note, role, author)
           VALUES($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
          [project.id, title, cleanUrl, category, note, role, author]
        );
        await client.query(
          `INSERT INTO project_activity(project_id, task_id, role, author, kind, body)
           VALUES($1, NULL, $2, $3, 'collab', $4)`,
          [project.id, role, author, `Added shared link “${title}” (${category}).`]
        );
        return ins.rows[0];
      });
      return send(201, {
        link: {
          id: inserted.id,
          title: inserted.title,
          url: inserted.url,
          category: inserted.category,
          note: inserted.note,
          role: inserted.role,
          author: inserted.author,
          createdAt: inserted.created_at,
        },
      });
    }
  }

  const linkDelMatch = subPath.match(/^\/links\/(\d+)$/);
  if (linkDelMatch && req.method === 'DELETE') {
    if (!hasScope(apiKey, 'write')) return send(403, { error: 'Write scope required.', code: 'FORBIDDEN' });
    const id = Number(linkDelMatch[1]);
    const del = await pool.query('DELETE FROM collab_links WHERE id = $1 AND project_id = $2', [
      id,
      project.id,
    ]);
    if (del.rowCount === 0) return send(404, { error: 'Link not found.', code: 'NOT_FOUND' });
    return send(200, { deleted: true });
  }

  // Screenshots
  if (subPath === '/screenshots') {
    if (req.method === 'GET') {
      if (!hasScope(apiKey, 'read')) return send(403, { error: 'Read scope required.', code: 'FORBIDDEN' });
      const r = await pool.query(
        'SELECT id, filename, original_name, mime_type, size_bytes, caption, message_id, role, author, created_at FROM collab_screenshots WHERE project_id = $1 ORDER BY id DESC',
        [project.id]
      );
      return send(200, {
        screenshots: r.rows.map(s => ({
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
          contentUrl: `/api/v1/projects/${project.slug}/screenshots/${s.id}/content`,
        })),
      });
    }
    if (req.method === 'POST') {
      if (!hasScope(apiKey, 'write')) return send(403, { error: 'Write scope required.', code: 'FORBIDDEN' });
      const ctype = String(req.headers['content-type'] || '').toLowerCase();
      let buf = null;
      let rawName = 'screenshot';
      let caption = '';
      let rawRole = '';
      let rawAuthor = '';
      let silent = req.headers['x-silent'] === '1';

      if (ctype.startsWith('multipart/form-data')) {
        const mp = await parseMultipart(req, MAX_UPLOAD_BYTES + 512 * 1024);
        if (mp.error) return send(mp.code, { error: mp.error, code: 'BAD_REQUEST' });
        const filePart = mp.form.get('file');
        if (!filePart || typeof filePart.arrayBuffer !== 'function') {
          return send(400, { error: 'Multipart field "file" is required.', code: 'BAD_REQUEST' });
        }
        buf = Buffer.from(await filePart.arrayBuffer());
        rawName = filePart.name || 'screenshot';
        caption = String(mp.form.get('caption') || '').trim().slice(0, 300);
        rawRole = String(mp.form.get('role') || '');
        rawAuthor = String(mp.form.get('author') || '');
      } else if (ctype.startsWith('application/json')) {
        const parsed = await ctx.readJsonBody(req, 18 * 1024 * 1024);
        if (parsed.error) return send(parsed.code, { error: parsed.error, code: 'BAD_REQUEST' });
        if (typeof parsed.data.base64 !== 'string' || !parsed.data.base64.trim()) {
          return send(400, { error: 'base64 image payload is required.', code: 'BAD_REQUEST' });
        }
        buf = Buffer.from(parsed.data.base64, 'base64');
        rawName = String(parsed.data.filename || 'screenshot');
        caption = String(parsed.data.caption || '').trim().slice(0, 300);
        rawRole = String(parsed.data.role || '');
        rawAuthor = String(parsed.data.author || '');
        silent = Boolean(parsed.data.silent);
      } else {
        buf = await ctx.readBodyBuffer(req, MAX_UPLOAD_BYTES);
        if (!buf) return send(413, { error: 'Screenshot exceeds 12 MB limit.', code: 'PAYLOAD_TOO_LARGE' });
        rawName = safeDecodeHeader(req.headers['x-filename'] || 'screenshot');
        caption = safeDecodeHeader(req.headers['x-caption'] || '').trim().slice(0, 300);
        rawRole = String(req.headers['x-role'] || '');
        rawAuthor = safeDecodeHeader(req.headers['x-author'] || '');
      }

      if (!buf || buf.length === 0) return send(400, { error: 'Empty image upload.', code: 'BAD_REQUEST' });
      if (buf.length > MAX_UPLOAD_BYTES) return send(413, { error: 'Screenshot exceeds 12 MB limit.', code: 'PAYLOAD_TOO_LARGE' });
      const detected = ctx.detectImageType(buf);
      if (!detected) return send(400, { error: 'Only PNG, JPEG, WebP, or GIF images are supported.', code: 'BAD_REQUEST' });

      const cleanOriginal =
        path.basename(rawName).replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 120) || 'screenshot' + detected.ext;
      const { role, author } = resolveAuthorAndRole(apiKey, rawRole, rawAuthor, ctx.sanitizeAuthor);
      const filename = `${Date.now()}-${randomBytes(6).toString('hex')}${detected.ext}`;
      const fullPath = path.join(ctx.uploadsDir, filename);
      writeFileSync(fullPath, buf);

      let inserted;
      try {
        inserted = await withTransaction(async client => {
          const sRes = await client.query(
            `INSERT INTO collab_screenshots(project_id, filename, original_name, mime_type, size_bytes, caption, role, author)
             VALUES($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
            [project.id, filename, cleanOriginal, detected.mime, buf.length, caption, role, author]
          );
          if (!silent) {
            await client.query(
              `INSERT INTO project_activity(project_id, task_id, role, author, kind, body)
               VALUES($1, NULL, $2, $3, 'collab', $4)`,
              [
                project.id,
                role,
                author,
                caption ? `Uploaded screenshot “${caption}” to gallery.` : `Uploaded screenshot (${cleanOriginal}) to gallery.`,
              ]
            );
          }
          return sRes.rows[0];
        });
      } catch (err) {
        try { unlinkSync(fullPath); } catch {}
        throw err;
      }

      return send(201, {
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
          contentUrl: `/api/v1/projects/${project.slug}/screenshots/${inserted.id}/content`,
        },
      });
    }
  }

  const shotContentMatch = subPath.match(/^\/screenshots\/(\d+)\/content$/);
  if (shotContentMatch && req.method === 'GET') {
    if (!hasScope(apiKey, 'read')) return send(403, { error: 'Read scope required.', code: 'FORBIDDEN' });
    const sid = Number(shotContentMatch[1]);
    const r = await pool.query('SELECT * FROM collab_screenshots WHERE id = $1 AND project_id = $2', [
      sid,
      project.id,
    ]);
    if (r.rowCount === 0) return send(404, { error: 'Screenshot not found.', code: 'NOT_FOUND' });
    const row = r.rows[0];
    const fullPath = path.join(ctx.uploadsDir, row.filename);
    if (!existsSync(fullPath)) return send(404, { error: 'Screenshot file missing.', code: 'NOT_FOUND' });
    res.writeHead(200, {
      'Content-Type': row.mime_type || 'application/octet-stream',
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      ...corsHeaders,
    });
    res.end(readFileSync(fullPath));
    return;
  }

  const shotDelMatch = subPath.match(/^\/screenshots\/(\d+)$/);
  if (shotDelMatch && req.method === 'DELETE') {
    if (!hasScope(apiKey, 'write')) return send(403, { error: 'Write scope required.', code: 'FORBIDDEN' });
    const sid = Number(shotDelMatch[1]);
    const r = await pool.query('SELECT * FROM collab_screenshots WHERE id = $1 AND project_id = $2', [
      sid,
      project.id,
    ]);
    if (r.rowCount === 0) return send(404, { error: 'Screenshot not found.', code: 'NOT_FOUND' });
    await pool.query('DELETE FROM collab_screenshots WHERE id = $1', [sid]);
    const fullPath = path.join(ctx.uploadsDir, r.rows[0].filename);
    if (existsSync(fullPath)) {
      try { unlinkSync(fullPath); } catch {}
    }
    return send(200, { deleted: true });
  }

  // Project Folders
  if (subPath === '/folders') {
    if (req.method === 'GET') {
      if (!hasScope(apiKey, 'read')) return send(403, { error: 'Read scope required.', code: 'FORBIDDEN' });
      const r = await pool.query(
        'SELECT * FROM project_folders WHERE project_id = $1 ORDER BY name ASC, id ASC',
        [project.id]
      );
      return send(200, { folders: r.rows.map(serializeProjectFolder) });
    }
    if (req.method === 'POST') {
      if (!hasScope(apiKey, 'write')) return send(403, { error: 'Write scope required.', code: 'FORBIDDEN' });
      const parsed = await ctx.readJsonBody(req);
      if (parsed.error) return send(parsed.code, { error: parsed.error, code: 'BAD_REQUEST' });
      const d = parsed.data;
      const { role, author } = resolveAuthorAndRole(apiKey, d.role, d.author, ctx.sanitizeAuthor);
      try {
        const folder = await createProjectFolder({
          project,
          parentId: d.parentId ?? null,
          name: d.name,
          category: d.category || 'General',
          description: d.description || '',
          shared: d.shared === true,
          role,
          author,
        });
        return send(201, { folder });
      } catch (err) {
        return send(400, { error: err.message || 'Unable to create folder.', code: 'BAD_REQUEST' });
      }
    }
  }

  const folderItemMatch = subPath.match(/^\/folders\/(\d+)$/);
  if (folderItemMatch) {
    const folderId = Number(folderItemMatch[1]);
    if (req.method === 'PATCH') {
      if (!hasScope(apiKey, 'write')) return send(403, { error: 'Write scope required.', code: 'FORBIDDEN' });
      const parsed = await ctx.readJsonBody(req);
      if (parsed.error) return send(parsed.code, { error: parsed.error, code: 'BAD_REQUEST' });
      const d = parsed.data;
      const folder = await updateProjectFolder({
        project,
        folderId,
        name: d.name,
        parentId: d.parentId,
        category: d.category,
        description: d.description,
        shared: typeof d.shared === 'boolean' ? d.shared : undefined,
        applyShareToFiles: d.applyShareToFiles === true,
      });
      if (!folder) return send(404, { error: 'Folder not found.', code: 'NOT_FOUND' });
      return send(200, { folder });
    }
    if (req.method === 'DELETE') {
      if (!hasScope(apiKey, 'write')) return send(403, { error: 'Write scope required.', code: 'FORBIDDEN' });
      const deleted = await deleteProjectFolder({ project, folderId });
      if (!deleted) return send(404, { error: 'Folder not found.', code: 'NOT_FOUND' });
      return send(200, { deleted: true });
    }
  }

  // Project Files & Cloud Documents
  if (subPath === '/files') {
    if (req.method === 'GET') {
      if (!hasScope(apiKey, 'read')) return send(403, { error: 'Read scope required.', code: 'FORBIDDEN' });
      const category = urlObj.searchParams.get('category');
      const source = urlObj.searchParams.get('source');
      const roleFilter = urlObj.searchParams.get('role');
      const conds = ['project_id = $1'];
      const params = [project.id];
      if (category) {
        params.push(category);
        conds.push(`category = $${params.length}`);
      }
      if (source && (source === 'upload' || source === 'external')) {
        params.push(source);
        conds.push(`source_type = $${params.length}`);
      }
      if (roleFilter && (roleFilter === 'owner' || roleFilter === 'client')) {
        params.push(roleFilter);
        conds.push(`role = $${params.length}`);
      }
      const r = await pool.query(
        `SELECT * FROM project_files WHERE ${conds.join(' AND ')} ORDER BY id DESC`,
        params
      );
      return send(200, {
        files: r.rows.map(row => serializeProjectFile(row, project.slug, '/api/v1/projects')),
      });
    }

    if (req.method === 'POST') {
      if (!hasScope(apiKey, 'write')) return send(403, { error: 'Write scope required.', code: 'FORBIDDEN' });
      const ctype = String(req.headers['content-type'] || '').toLowerCase();

      try {
        if (ctype.startsWith('multipart/form-data')) {
          const mp = await parseMultipart(req, MAX_PROJECT_FILE_BYTES + 1024 * 1024);
          if (mp.error) return send(mp.code, { error: mp.error, code: 'BAD_REQUEST' });
          const filePart = mp.form.get('file');
          if (!filePart || typeof filePart.arrayBuffer !== 'function') {
            return send(400, { error: 'Multipart field "file" is required.', code: 'BAD_REQUEST' });
          }
          const buf = Buffer.from(await filePart.arrayBuffer());
          const { role, author } = resolveAuthorAndRole(
            apiKey,
            String(mp.form.get('role') || ''),
            String(mp.form.get('author') || ''),
            ctx.sanitizeAuthor
          );
          const rawShared = String(mp.form.get('shared') || '').trim().toLowerCase();
          const created = await createUploadedProjectFile({
            filesDir: ctx.filesDir,
            project,
            buffer: buf,
            originalName: filePart.name || 'file',
            mimeType: filePart.type || '',
            title: String(mp.form.get('title') || ''),
            description: String(mp.form.get('description') || ''),
            category: String(mp.form.get('category') || 'General'),
            folderId: mp.form.get('folderId') ?? null,
            shared: rawShared === 'true' || rawShared === '1',
            role,
            author,
            apiPrefix: '/api/v1/projects',
          });
          return send(201, { file: created });
        }

        if (ctype.startsWith('application/json')) {
          const parsed = await ctx.readJsonBody(req, MAX_JSON_FILE_BYTES);
          if (parsed.error) return send(parsed.code, { error: parsed.error, code: 'BAD_REQUEST' });
          const d = parsed.data;
          const { role, author } = resolveAuthorAndRole(apiKey, d.role, d.author, ctx.sanitizeAuthor);

          if (d.source === 'external' || (typeof d.url === 'string' && d.url.trim())) {
            const created = await createExternalProjectFile({
              project,
              url: d.url,
              title: d.title || '',
              description: d.description || '',
              category: d.category || 'General',
              folderId: d.folderId ?? null,
              shared: d.shared === true,
              role,
              author,
              apiPrefix: '/api/v1/projects',
            });
            return send(201, { file: created });
          }

          if (typeof d.base64 === 'string' && d.base64.trim()) {
            const buf = Buffer.from(d.base64, 'base64');
            const created = await createUploadedProjectFile({
              filesDir: ctx.filesDir,
              project,
              buffer: buf,
              originalName: typeof d.filename === 'string' ? d.filename : 'file',
              mimeType: typeof d.mimeType === 'string' ? d.mimeType : '',
              title: d.title || '',
              description: d.description || '',
              category: d.category || 'General',
              folderId: d.folderId ?? null,
              shared: d.shared === true,
              role,
              author,
              apiPrefix: '/api/v1/projects',
            });
            return send(201, { file: created });
          }

          return send(400, {
            error: 'Provide either "url" (with source="external") or "base64" and "filename".',
            code: 'BAD_REQUEST',
          });
        }

        const buf = await ctx.readBodyBuffer(req, MAX_PROJECT_FILE_BYTES);
        if (!buf) return send(413, { error: 'File exceeds 25 MB limit.', code: 'PAYLOAD_TOO_LARGE' });
        const { role, author } = resolveAuthorAndRole(
          apiKey,
          String(req.headers['x-role'] || ''),
          safeDecodeHeader(req.headers['x-author'] || ''),
          ctx.sanitizeAuthor
        );
        const created = await createUploadedProjectFile({
          filesDir: ctx.filesDir,
          project,
          buffer: buf,
          originalName: safeDecodeHeader(req.headers['x-filename'] || 'file'),
          mimeType: String(req.headers['content-type'] || ''),
          title: safeDecodeHeader(req.headers['x-title'] || ''),
          description: safeDecodeHeader(req.headers['x-description'] || ''),
          category: safeDecodeHeader(req.headers['x-category'] || 'General'),
          folderId: parseFolderId(req.headers['x-folder-id']),
          shared: req.headers['x-shared'] === '1' || req.headers['x-shared'] === 'true',
          role,
          author,
          apiPrefix: '/api/v1/projects',
        });
        return send(201, { file: created });
      } catch (err) {
        return send(400, { error: 'Unable to save file.', code: 'BAD_REQUEST' });
      }
    }
  }

  const fileItemMatch = subPath.match(/^\/files\/(\d+)(\/content|\/preview)?$/);
  if (fileItemMatch) {
    const fileId = Number(fileItemMatch[1]);
    const fileAction = fileItemMatch[2] || '';
    const fRes = await pool.query('SELECT * FROM project_files WHERE id = $1 AND project_id = $2', [
      fileId,
      project.id,
    ]);
    if (fRes.rowCount === 0) return send(404, { error: 'File not found.', code: 'NOT_FOUND' });
    const row = fRes.rows[0];

    if (req.headers['x-shared-file']==='1' && !row.shared) return send(403,{error:'File is private'});
    if (req.method === 'GET' && fileAction === '') {
      if (!hasScope(apiKey, 'read')) return send(403, { error: 'Read scope required.', code: 'FORBIDDEN' });
      return send(200, { file: serializeProjectFile(row, project.slug, '/api/v1/projects') });
    }

    if (req.method === 'GET' && fileAction === '/content') {
      if (!hasScope(apiKey, 'read')) return send(403, { error: 'Read scope required.', code: 'FORBIDDEN' });
      if (row.source_type !== 'upload') {
        return send(400, { error: 'External document links do not have local file content.', code: 'BAD_REQUEST' });
      }
      const fullPath = getDiskPathForFile(ctx.filesDir, row.filename);
      if (!row.object_key && (!fullPath || !existsSync(fullPath))) {
        return send(404, { error: 'File missing on disk.', code: 'NOT_FOUND' });
      }
      const forceDownload = urlObj.searchParams.get('download') === '1';
      const baseMime = String(row.mime_type || 'application/octet-stream').split(';')[0].trim().toLowerCase();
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
        ...corsHeaders,
      });
      res.end(readFileSync(fullPath));
      return;
    }

    if (req.method === 'GET' && fileAction === '/preview') {
      if (!hasScope(apiKey, 'read')) return send(403, { error: 'Read scope required.', code: 'FORBIDDEN' });
      try {
        const preview = await buildFilePreview(row, ctx.filesDir, project.slug, '/api/v1/projects');
        return send(200, {
          file: serializeProjectFile(row, project.slug, '/api/v1/projects'),
          preview,
        });
      } catch (err) {
        return send(404, { error: 'Preview unavailable', code: 'NOT_FOUND' });
      }
    }

    if (req.method === 'PATCH' && fileAction === '') {
      if (!hasScope(apiKey, 'write')) return send(403, { error: 'Write scope required.', code: 'FORBIDDEN' });
      const parsed = await ctx.readJsonBody(req);
      if (parsed.error) return send(parsed.code, { error: parsed.error, code: 'BAD_REQUEST' });
      const title =
        typeof parsed.data.title === 'string' && parsed.data.title.trim()
          ? parsed.data.title.trim().slice(0, 160)
          : row.title;
      const description =
        typeof parsed.data.description === 'string'
          ? parsed.data.description.trim().slice(0, 1000)
          : row.description;
      const category =
        parsed.data.category !== undefined ? sanitizeFileCategory(parsed.data.category) : row.category;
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
      const upd = await pool.query(
        'UPDATE project_files SET title = $1, description = $2, category = $3, folder_id = $4, shared=coalesce($6,shared), original_name = $7, updated_at = NOW() WHERE id = $5 RETURNING *',
        [title, description, category, nextFolderId, fileId, typeof parsed.data.shared==='boolean'?parsed.data.shared:null, nextOriginalName]
      );
      return send(200, { file: serializeProjectFile(upd.rows[0], project.slug, '/api/v1/projects') });
    }

    if (req.method === 'DELETE' && fileAction === '') {
      if (!hasScope(apiKey, 'write')) return send(403, { error: 'Write scope required.', code: 'FORBIDDEN' });
      if (row.object_key) await removeObject(project.company_id,row.object_key);
      await pool.query('DELETE FROM project_files WHERE id = $1', [fileId]);
      if (row.source_type === 'upload' && row.filename) {
        const fullPath = getDiskPathForFile(ctx.filesDir, row.filename);
        if (fullPath && existsSync(fullPath)) {
          try { unlinkSync(fullPath); } catch {}
        }
      }
      return send(200, { deleted: true });
    }
  }

  // Client Users & Invites (admin scope)
  if (req.method === 'GET' && subPath === '/clients') {
    if (!hasScope(apiKey, 'admin') || membership) {
      return send(403, { error: 'Admin scope required.', code: 'FORBIDDEN' });
    }
    const [users, invitesRes, smtpConfigured] = await Promise.all([
      listProjectClients(project.id, company),
      pool.query(
        `SELECT id, recipient_email, created_by, viewed_at, expires_at, email_sent, email_error, created_at
         FROM credential_invites WHERE project_id = $1 ORDER BY id DESC LIMIT 30`,
        [project.id]
      ),
      isSmtpConfigured(company),
    ]);
    return send(200, {
      smtpConfigured,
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

  if (req.method === 'POST' && subPath === '/clients/link') {
    if (!hasScope(apiKey, 'admin') || membership) {
      return send(403, { error: 'Admin scope required.', code: 'FORBIDDEN' });
    }
    const parsed = await ctx.readJsonBody(req);
    if (parsed.error) return send(parsed.code, { error: parsed.error, code: 'BAD_REQUEST' });
    const d = parsed.data;
    const userIds = Array.isArray(d.userIds) ? d.userIds : [];
    const autoMatch = d.autoMatch === true;
    const notifyEmail = d.notifyEmail === true;
    const overrideCustomerId =
      'workxCustomerId' in d ? parseWorkxCustomerId(d.workxCustomerId) : project.workx_customer_id;

    if (userIds.length === 0 && !autoMatch) {
      return send(400, { error: 'Provide userIds or set autoMatch=true.', code: 'BAD_REQUEST' });
    }

    const { linkedUsers, newlyLinkedUsers } = await linkClientsToProject({
      project,
      clientUserIds: userIds,
      autoMatch,
      workxCustomerId: overrideCustomerId,
      contactEmail: project.contact_email,
    });

    const portalUrl = `${ctx.getBaseUrl(req)}/`;
    const notifiedEmails = [];
    const emailErrors = [];
    if (notifyEmail && newlyLinkedUsers.length > 0) {
      const byEmail = new Map();
      for (const u of newlyLinkedUsers) {
        const em = (u.email || '').trim().toLowerCase();
        if (!em || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) continue;
        if (!byEmail.has(em)) byEmail.set(em, []);
        byEmail.get(em).push({ username: u.username, displayName: u.displayName });
      }
      for (const [to, usernames] of byEmail.entries()) {
        const mailRes = await sendProjectAccessGrantedEmail({
          company,
          to,
          projectName: project.name,
          businessName: project.business_name,
          portalUrl,
          usernames,
        });
        if (mailRes.sent) notifiedEmails.push(to);
        else if (mailRes.error) emailErrors.push(`${to}: ${mailRes.error}`);
      }
    }

    return send(200, {
      linked: linkedUsers,
      newlyLinked: newlyLinkedUsers,
      notifiedEmails,
      emailErrors,
      portalUrl,
    });
  }

  const clientUnlinkMatch = subPath.match(/^\/clients\/(\d+)$/);
  if (req.method === 'DELETE' && clientUnlinkMatch) {
    if (!hasScope(apiKey, 'admin') || membership) {
      return send(403, { error: 'Admin scope required.', code: 'FORBIDDEN' });
    }
    const uid = Number(clientUnlinkMatch[1]);
    if (!(await unlinkEndClientFromProject(project.id, uid, company))) {
      return send(403, { error: 'Use Project teams to revoke a collaborator.' });
    }
    return send(200, { unlinked: true });
  }

  if (req.method === 'POST' && subPath === '/invites') {
    if (!hasScope(apiKey, 'admin') || membership) {
      return send(403, { error: 'Admin scope required.', code: 'FORBIDDEN' });
    }
    const parsed = await ctx.readJsonBody(req);
    if (parsed.error) return send(parsed.code, { error: parsed.error, code: 'BAD_REQUEST' });
    const recipientEmail =
      typeof parsed.data.recipientEmail === 'string'
        ? parsed.data.recipientEmail.trim().slice(0, 180)
        : '';
    if (!recipientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
      return send(400, { error: 'Enter a valid recipientEmail.', code: 'BAD_REQUEST' });
    }
    const rawUsers = Array.isArray(parsed.data.users) ? parsed.data.users : [];
    if (rawUsers.length === 0 || rawUsers.length > 20) {
      return send(400, { error: 'Provide between 1 and 20 client users.', code: 'BAD_REQUEST' });
    }

    const cleaned = [];
    const seenNames = new Set();
    for (const entry of rawUsers) {
      const rawU = typeof entry?.username === 'string' ? entry.username.trim() : '';
      if (!rawU) return send(400, { error: 'Every user needs a username.', code: 'BAD_REQUEST' });
      const uname = rawU.toLowerCase();
      if (!/^[a-z0-9._@+-]{2,120}$/.test(uname)) {
        return send(400, { error: `Invalid username "${rawU}".`, code: 'BAD_REQUEST' });
      }
      if (seenNames.has(uname)) {
        return send(400, { error: `Duplicate username "${rawU}".`, code: 'BAD_REQUEST' });
      }
      seenNames.add(uname);
      const displayName =
        typeof entry?.displayName === 'string' && entry.displayName.trim()
          ? entry.displayName.trim().slice(0, 80)
          : rawU;
      cleaned.push({ username: uname, displayName, collaborator: entry.collaborator === true });
    }

    const sendEmail = parsed.data.sendEmail !== false;
    const resetExistingPassword = parsed.data.resetExistingPassword === true;
    const linkMatchingProjects = parsed.data.linkMatchingProjects !== false;
    const cleanWorkxCustomerId = parseWorkxCustomerId(
      parsed.data.workxCustomerId ?? project.workx_customer_id
    );
    const rawToken = randomBytes(32).toString('base64url');
    const tokenHash = sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const generatedCredentials = [];
    const reusedUsers = [];
    const linkedOtherMap = new Map();

    try {
      await withTransaction(async client => {
        await client.query('SELECT id FROM projects WHERE id=$1 FOR UPDATE',[project.id]);
        for (const item of cleaned) {
          const existing = await client.query(
            'SELECT id, username, display_name, email, account_type, project_id, company_id, workx_customer_id, collaborator FROM users WHERE LOWER(username) = $1',
            [item.username]
          );
          let userRow = null;
          if (existing.rowCount > 0) {
            const row = existing.rows[0];
            if (row.account_type !== 'client' || Number(row.company_id) !== Number(project.company_id) || row.collaborator !== item.collaborator) {
              const err = new Error(`Username "${item.username}" is already in use by another company or account type.`);
              err.statusCode = 409;
              throw err;
            }
            if (resetExistingPassword) {
              const plainPassword = generateReadablePassword(16);
              const pwHash = hashPassword(plainPassword);
              const upd = await client.query(
                `UPDATE users
                 SET display_name = $1, email = $2, password_hash = $3, active = TRUE, session_version=session_version+1,
                     workx_customer_id = COALESCE($4, workx_customer_id)
                 WHERE id = $5 RETURNING *`,
                [item.displayName, recipientEmail, pwHash, item.collaborator ? null : cleanWorkxCustomerId, row.id]
              );
              userRow = upd.rows[0];
              generatedCredentials.push({
                username: item.username,
                displayName: item.displayName,
                password: plainPassword,
              });
            } else {
              const upd = await client.query(
                `UPDATE users
                 SET display_name = $1,
                     email = CASE WHEN TRIM(email) = '' THEN $2 ELSE email END,
                     active = TRUE,
                     workx_customer_id = COALESCE($3, workx_customer_id)
                 WHERE id = $4 RETURNING *`,
                [item.displayName, recipientEmail, item.collaborator ? null : cleanWorkxCustomerId, row.id]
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
              `INSERT INTO users(username, display_name, email, password_hash, account_type, project_id, role, company_id, workx_customer_id, collaborator)
               VALUES($1, $2, $3, $4, 'client', $5, 'client', $6, $7, $8)
               RETURNING *`,
              [
                item.username,
                item.displayName,
                recipientEmail,
                pwHash,
                project.id,
                project.company_id,
                item.collaborator ? null : cleanWorkxCustomerId,
                item.collaborator,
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

          if (linkMatchingProjects && userRow && !item.collaborator) {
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
            [tokenHash, project.id, recipientEmail, encryptedPayload, `API (${apiKey.name})`, expiresAt]
          );
        }
      });
    } catch (err) {
      if (err.statusCode === 409) return send(409, { error: err.message, code: 'CONFLICT' });
      throw err;
    }

    const baseUrl = ctx.getBaseUrl(req);
    const portalUrl = `${baseUrl}/`;
    const inviteUrl = generatedCredentials.length > 0 ? `${baseUrl}/invite/${rawToken}` : null;
    let emailResult = { sent: false, configured: await isSmtpConfigured(company), error: '' };
    if (sendEmail) {
      if (generatedCredentials.length > 0) {
        emailResult = await sendCredentialInviteEmail({
          company,
          to: recipientEmail,
          projectName: project.name,
          businessName: project.business_name,
          inviteUrl,
          usernames: generatedCredentials.map(({ username, displayName }) => ({ username, displayName })),
        });
        await pool.query(
          'UPDATE credential_invites SET email_sent = $1, email_error = $2 WHERE token_hash = $3',
          [emailResult.sent, emailResult.error || '', tokenHash]
        );
      } else if (reusedUsers.length > 0) {
        emailResult = await sendProjectAccessGrantedEmail({
          company,
          to: recipientEmail,
          projectName: project.name,
          businessName: project.business_name,
          portalUrl,
          usernames: reusedUsers.map(({ username, displayName }) => ({ username, displayName })),
        });
      }
    }

    return send(201, {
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

  if (req.method === 'POST' && subPath === '/batch-import') {
    if (!hasScope(apiKey, 'admin') || membership) {
      return send(403, { error: 'Batch import requires "admin" scope.', code: 'FORBIDDEN' });
    }
    const parsed = await ctx.readJsonBody(req);
    if (parsed.error) return send(parsed.code, { error: parsed.error, code: 'BAD_REQUEST' });
    const rawSections = Array.isArray(parsed.data.sections) ? parsed.data.sections : [];
    if (rawSections.length === 0) {
      return send(400, { error: 'Select at least one section with checklist items to import.' });
    }
    const activityAuthor = ctx.sanitizeAuthor(parsed.data.author) || `API (${apiKey.name})`;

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
          const u = ctx.sanitizeUrl(pair[1]);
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
            activityAuthor,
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

  if (req.method === 'POST' && subPath === '/logo') {
    if (!hasScope(apiKey, 'admin') || membership) {
      return send(403, { error: 'Uploading project logo requires "admin" scope.', code: 'FORBIDDEN' });
    }
    let buf = null;
    if ((req.headers['content-type'] || '').toLowerCase().startsWith('multipart/form-data')) {
      const mp = await parseMultipart(req, MAX_LOGO_BYTES);
      if (mp.error) return send(mp.code, { error: mp.error });
      const fileEntry = mp.form.get('file') || mp.form.get('logo');
      if (!fileEntry || typeof fileEntry.arrayBuffer !== 'function') {
        return send(400, { error: 'Logo file is required.' });
      }
      buf = Buffer.from(await fileEntry.arrayBuffer());
    } else {
      buf = await ctx.readBodyBuffer(req, MAX_LOGO_BYTES);
    }
    if (!buf) return send(413, { error: 'Logo exceeds 6 MB limit.' });
    const detected = ctx.detectImageType(buf);
    if (!detected) {
      return send(400, { error: 'Logo must be a PNG, JPEG, WebP, or GIF image.' });
    }
    const dir = path.join(ctx.clientsDir, project.slug);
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

  return send(404, { error: 'Unknown API v1 route', code: 'NOT_FOUND' });
}
