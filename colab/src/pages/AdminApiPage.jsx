import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  LogOut,
  Plus,
  ShieldAlert,
  Terminal,
  Trash2,
} from 'lucide-react';
import { apiRequest, formatDateTime } from '../lib/api.js';

const ENDPOINT_REFERENCE = [
  ['GET', '/health', 'Public', 'Service health check'],
  ['GET', '/openapi.json', 'Public', 'OpenAPI 3.1 JSON schema'],
  ['GET', '/me', 'Any key', 'Inspect API key metadata & scopes'],
  ['GET', '/projects', 'read', 'List accessible projects and live stats'],
  ['POST', '/projects', 'admin (global)', 'Create a new project with sections & tasks'],
  ['GET', '/projects/:slug', 'read', 'Get full project state, progress summary, and files'],
  ['PATCH', '/projects/:slug', 'admin', 'Update project metadata'],
  ['DELETE', '/projects/:slug', 'admin (global)', 'Delete project and stored files'],
  ['GET / POST', '/projects/:slug/sections', 'read / write', 'List or create milestone sections'],
  ['PATCH / DELETE', '/projects/:slug/sections/:id', 'write / admin', 'Edit or delete a section'],
  ['GET / POST', '/projects/:slug/tasks', 'read / write', 'List (?status=&sectionId=) or create tasks'],
  ['PATCH / DELETE', '/projects/:slug/tasks/:id', 'write / admin', 'Update task status/details or delete task'],
  ['POST', '/projects/:slug/tasks/:taskId/subtasks', 'write', 'Create subtask on a task'],
  ['PATCH / DELETE', '/projects/:slug/subtasks/:id', 'write', 'Toggle or delete subtask'],
  ['GET', '/projects/:slug/activity', 'read', 'List timeline (?kind=&taskId=&limit=)'],
  ['POST', '/projects/:slug/tasks/:taskId/comments', 'write', 'Post task comment'],
  ['GET / POST', '/projects/:slug/messages', 'read / write', 'List or post Team Chat messages'],
  ['GET / POST', '/projects/:slug/links', 'read / write', 'List or add Shared Links'],
  ['GET / POST', '/projects/:slug/screenshots', 'read / write', 'List or upload screenshots'],
  ['GET / POST', '/projects/:slug/files', 'read / write', 'List or upload files / link Google Docs'],
  ['GET / PATCH / DELETE', '/projects/:slug/files/:id', 'read / write', 'Get metadata, update, or delete file'],
  ['GET', '/projects/:slug/files/:id/content', 'read', 'Stream or download file bytes (?download=1)'],
  ['GET', '/projects/:slug/files/:id/preview', 'read', 'Get PDF/DOCX/CSV/Markdown/embed preview JSON'],
  ['GET', '/projects/:slug/clients', 'admin', 'List project client accounts & invites'],
  ['POST', '/projects/:slug/invites', 'admin', 'Create client logins & one-time reveal URL'],
];

export default function AdminApiPage({ user, navigate, onLogout, notify }) {
  const [keys, setKeys] = useState([]);
  const [projects, setProjects] = useState([]);
  const [baseUrl, setBaseUrl] = useState(() => window.location.origin);
  const [loading, setLoading] = useState(true);

  // Create key form
  const [name, setName] = useState('');
  const [projectSlug, setProjectSlug] = useState('');
  const [scopes, setScopes] = useState(['read', 'write']);
  const [expiresInDays, setExpiresInDays] = useState('0');
  const [creating, setCreating] = useState(false);
  const [revealedKey, setRevealedKey] = useState(null);
  const [copiedKey, setCopiedKey] = useState(false);

  // Snippet language
  const [lang, setLang] = useState('curl');

  async function loadAll() {
    try {
      const [keysData, projData] = await Promise.all([
        apiRequest('/api/admin/api-keys'),
        apiRequest('/api/admin/projects'),
      ]);
      setKeys(keysData.apiKeys || []);
      if (keysData.baseUrl) setBaseUrl(keysData.baseUrl);
      setProjects(projData.projects || []);
    } catch (err) {
      notify(err.message, true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  function toggleScope(scope) {
    setScopes(prev =>
      prev.includes(scope) ? prev.filter(s => s !== scope) : [...prev, scope]
    );
  }

  async function handleCreateKey(e) {
    e.preventDefault();
    if (!name.trim()) return notify('Enter a name for this API key', true);
    const activeScopes = projectSlug ? scopes.filter(s => !['admin','storage','integrations'].includes(s)) : scopes;
    if (activeScopes.length === 0) return notify('Select at least one scope', true);

    setCreating(true);
    try {
      const res = await apiRequest('/api/admin/api-keys', {
        method: 'POST',
        body: {
          name: name.trim(),
          projectSlug,
          scopes: activeScopes,
          expiresInDays: Number(expiresInDays) || 0,
        },
      });
      setRevealedKey({ rawKey: res.rawKey, meta: res.apiKey });
      setCopiedKey(false);
      setName('');
      await loadAll();
      notify('API key created');
    } catch (err) {
      notify(err.message, true);
    } finally {
      setCreating(false);
    }
  }

  async function handleRevoke(id, keyName) {
    try {
      await apiRequest(`/api/admin/api-keys/${id}`, { method: 'DELETE' });
      await loadAll();
      notify(`Revoked API key “${keyName}”`);
    } catch (err) {
      notify(err.message, true);
    }
  }

  const exampleSlug = projects[0]?.slug || 'connected-reporting';
  const apiBase = `${baseUrl}/api/v1`;
  const openApiUrl = `${apiBase}/openapi.json`;

  const curlSnippet = `# 1. Fetch full project workspace state & progress
curl -H "Authorization: Bearer YOUR_API_KEY" \\
  "${apiBase}/projects/${exampleSlug}"

# 2. Update a task status (open | active | done)
curl -X PATCH -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"status":"done","author":"CRM Sync"}' \\
  "${apiBase}/projects/${exampleSlug}/tasks/1"

# 3. Upload a PDF / DOCX / CSV file (multipart/form-data)
curl -X POST -H "Authorization: Bearer YOUR_API_KEY" \\
  -F "file=@./spec.pdf" -F "title=Technical Spec" -F "category=Specs" \\
  "${apiBase}/projects/${exampleSlug}/files"

# 4. Link a Google Doc into the Files browser
curl -X POST -H "Authorization: Bearer YOUR_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"source":"external","url":"https://docs.google.com/document/d/DOC_ID/edit","title":"Client Brief","category":"Specs"}' \\
  "${apiBase}/projects/${exampleSlug}/files"`;

  const jsSnippet = `const API_BASE = '${apiBase}';
const API_KEY = process.env.HOOKITUP_COLAB_API_KEY;

// 1. Fetch full project state & files
const res = await fetch(\`\${API_BASE}/projects/${exampleSlug}\`, {
  headers: { Authorization: \`Bearer \${API_KEY}\` },
});
const projectState = await res.json();

// 2. Update task status
await fetch(\`\${API_BASE}/projects/${exampleSlug}/tasks/1\`, {
  method: 'PATCH',
  headers: {
    Authorization: \`Bearer \${API_KEY}\`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({ status: 'done', author: 'External App' }),
});

// 3. Upload a file via FormData
const form = new FormData();
form.append('file', fileBlob, 'report.pdf');
form.append('title', 'Monthly Report');
form.append('category', 'Reports');
await fetch(\`\${API_BASE}/projects/${exampleSlug}/files\`, {
  method: 'POST',
  headers: { Authorization: \`Bearer \${API_KEY}\` },
  body: form,
});

// 4. Link a Google Doc
await fetch(\`\${API_BASE}/projects/${exampleSlug}/files\`, {
  method: 'POST',
  headers: {
    Authorization: \`Bearer \${API_KEY}\`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    source: 'external',
    url: 'https://docs.google.com/document/d/DOC_ID/edit',
    title: 'Client Brief',
    category: 'Specs',
  }),
});`;

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => navigate('/admin')}
            >
              <ArrowLeft size={14} />
              <span>Projects</span>
            </button>
            <img src="/brand/colab-logo.png" alt="Hookitup Colab" className="brand-logo" />
            <span className="brand-sep" aria-hidden="true" />
            <span className="brand-title">API &amp; Integrations</span>
          </div>

          <div className="topbar-meta">
            <span className="identity-btn" style={{ cursor: 'default' }}>
              <span className="role-dot" aria-hidden="true" />
              <span>{user.displayName} · Developer</span>
            </span>
            <button type="button" className="logout-btn" onClick={onLogout}>
              <LogOut size={14} />
              <span>Log out</span>
            </button>
          </div>
        </div>
      </header>

      <main className="workspace">
        <div className="admin-head">
          <div>
            <h1>REST API &amp; Integrations</h1>
            <p>
              Generate scoped API keys to integrate Hookitup Colab workspaces, milestones, chat, and files into external apps.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <a
              className="btn btn-ghost btn-sm"
              href={openApiUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <ExternalLink size={14} />
              <span>OpenAPI 3.1 JSON</span>
            </a>
          </div>
        </div>

        {/* Create API Key */}
        <section className="editor-card">
          <div className="ai-card-header" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div className="ai-badge-icon">
              <KeyRound size={19} />
            </div>
            <div>
              <h2 style={{ margin: 0 }}>Create API Key</h2>
              <p className="editor-card-sub" style={{ margin: '2px 0 0' }}>
                Keys authenticate via <code>Authorization: Bearer &lt;key&gt;</code> or <code>X-API-Key</code>.
              </p>
            </div>
          </div>

          {revealedKey && (
            <div className="api-key-reveal">
              <div className="api-key-reveal-head">
                <strong>Copy your new API key now — it will not be shown again</strong>
                <span className="status-pill is-done">{revealedKey.meta.name}</span>
              </div>
              <div className="api-key-reveal-row">
                <code>{revealedKey.rawKey}</code>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    navigator.clipboard?.writeText(revealedKey.rawKey);
                    setCopiedKey(true);
                    notify('API key copied to clipboard');
                  }}
                >
                  {copiedKey ? <Check size={14} /> : <Copy size={14} />}
                  <span>{copiedKey ? 'Copied' : 'Copy key'}</span>
                </button>
              </div>
            </div>
          )}

          <form onSubmit={handleCreateKey} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="form-grid-2">
              <label className="field">
                <span>Key name</span>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder="e.g. CRM Sync, Client Portal Backend"
                />
              </label>

              <label className="field">
                <span>Project scope</span>
                <select
                  value={projectSlug}
                  onChange={e => {
                    const val = e.target.value;
                    setProjectSlug(val);
                    if (val) setScopes(prev => prev.filter(s => s !== 'admin'));
                  }}
                >
                  <option value="">All projects (Global)</option>
                  {projects.map(p => (
                    <option key={p.id} value={p.slug}>
                      {p.name} ({p.slug})
                    </option>
                  ))}
                </select>
              </label>

              <div className="field">
                <span>Permissions (scopes)</span>
                <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', paddingTop: 6 }}>
                  <label className="inline-check">
                    <input
                      type="checkbox"
                      checked={scopes.includes('read')}
                      onChange={() => toggleScope('read')}
                    />
                    <span>read</span>
                  </label>
                  <label className="inline-check">
                    <input
                      type="checkbox"
                      checked={scopes.includes('write')}
                      onChange={() => toggleScope('write')}
                    />
                    <span>write</span>
                  </label>
                  <label className="inline-check" style={{ opacity: projectSlug ? 0.45 : 1 }}>
                    <input
                      type="checkbox"
                      disabled={Boolean(projectSlug)}
                      checked={!projectSlug && scopes.includes('admin')}
                      onChange={() => toggleScope('admin')}
                    />
                    <span>admin {projectSlug ? '(global only)' : ''}</span>
                  </label>
                  <label className="inline-check">
                    <input type="checkbox" disabled={Boolean(projectSlug)}
                      checked={!projectSlug && scopes.includes('storage')} onChange={() => toggleScope('storage')} />
                    <span>Manage project storage</span>
                  </label>
                  <label className="inline-check">
                    <input type="checkbox" disabled={Boolean(projectSlug)}
                      checked={!projectSlug && scopes.includes('integrations')} onChange={()=>toggleScope('integrations')}/>
                    <span>Manage Colab mail and Gemini</span>
                  </label>
                </div>
              </div>

              <label className="field">
                <span>Expiration</span>
                <select value={expiresInDays} onChange={e => setExpiresInDays(e.target.value)}>
                  <option value="0">Never expires</option>
                  <option value="30">30 days</option>
                  <option value="90">90 days</option>
                  <option value="365">1 year</option>
                </select>
              </label>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="submit" className="btn btn-primary" disabled={creating}>
                <Plus size={15} />
                <span>{creating ? 'Generating…' : 'Generate API key'}</span>
              </button>
            </div>
          </form>
        </section>

        {/* Active API Keys */}
        <section className="editor-card">
          <h2>Active API Keys</h2>
          <p className="editor-card-sub">
            Revoking a key immediately blocks external requests using that token.
          </p>

          {loading ? (
            <p className="empty-mini">Loading API keys…</p>
          ) : keys.length === 0 ? (
            <div className="empty-state" style={{ padding: '24px 12px' }}>
              <strong>No API keys yet</strong>
              <p>Create your first API key above to connect an external app.</p>
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Prefix</th>
                    <th>Scopes</th>
                    <th>Project scope</th>
                    <th>Last used</th>
                    <th>Expires</th>
                    <th style={{ textAlign: 'right' }}>Revoke</th>
                  </tr>
                </thead>
                <tbody>
                  {keys.map(k => (
                    <tr key={k.id}>
                      <td>
                        <strong>{k.name}</strong>
                        <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                          Created by {k.createdBy || 'Developer'} · {formatDateTime(k.createdAt)}
                        </div>
                      </td>
                      <td>
                        <code>{k.keyPrefix}…</code>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                          {(k.scopes || []).map(s => (
                            <span key={s} className="category-tag">
                              {s}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td>
                        {k.projectSlug ? (
                          <span>
                            {k.projectName || k.projectSlug} (<code>{k.projectSlug}</code>)
                          </span>
                        ) : (
                          <span style={{ color: 'var(--ink-secondary)' }}>All projects</span>
                        )}
                      </td>
                      <td style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                        {k.lastUsedAt ? formatDateTime(k.lastUsedAt) : 'Never'}
                      </td>
                      <td style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                        {k.expiresAt ? formatDateTime(k.expiresAt) : 'Never'}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          className="btn-icon-sm btn-danger-ghost"
                          onClick={() => handleRevoke(k.id, k.name)}
                          title="Revoke and delete key"
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Quickstart & Reference */}
        <section className="editor-card">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Terminal size={18} color="var(--brand)" />
              <h2 style={{ margin: 0 }}>Integration Quickstart</h2>
            </div>
            <div className="subtabs">
              <button
                type="button"
                className={`subtab ${lang === 'curl' ? 'is-active' : ''}`}
                onClick={() => setLang('curl')}
              >
                cURL
              </button>
              <button
                type="button"
                className={`subtab ${lang === 'js' ? 'is-active' : ''}`}
                onClick={() => setLang('js')}
              >
                JavaScript (fetch)
              </button>
            </div>
          </div>

          <div className="api-endpoints-meta">
            <div className="cred-row" style={{ flex: 1, minWidth: 260 }}>
              <span className="cred-label">Base URL</span>
              <span className="cred-val">{apiBase}</span>
              <button
                type="button"
                className="btn-icon-sm"
                onClick={() => {
                  navigator.clipboard?.writeText(apiBase);
                  notify('Base URL copied');
                }}
                title="Copy base URL"
              >
                <Copy size={14} />
              </button>
            </div>
            <div className="cred-row" style={{ flex: 1, minWidth: 260 }}>
              <span className="cred-label">OpenAPI</span>
              <span className="cred-val">{openApiUrl}</span>
              <button
                type="button"
                className="btn-icon-sm"
                onClick={() => {
                  navigator.clipboard?.writeText(openApiUrl);
                  notify('OpenAPI URL copied');
                }}
                title="Copy OpenAPI URL"
              >
                <Copy size={14} />
              </button>
            </div>
          </div>

          <div className="api-code-wrap">
            <button
              type="button"
              className="btn btn-ghost btn-sm api-code-copy"
              onClick={() => {
                navigator.clipboard?.writeText(lang === 'curl' ? curlSnippet : jsSnippet);
                notify('Code snippet copied');
              }}
            >
              <Copy size={13} />
              <span>Copy</span>
            </button>
            <pre className="api-code-block">
              <code>{lang === 'curl' ? curlSnippet : jsSnippet}</code>
            </pre>
          </div>

          <div className="alert-banner is-info" style={{ marginTop: 16, display: 'flex', alignItems: 'center', gap: 10 }}>
            <ShieldAlert size={16} style={{ flexShrink: 0 }} />
            <span>
              CORS is enabled for <code>/api/v1/*</code> (configurable via <code>API_CORS_ORIGINS</code> in <code>.env</code>). Treat API keys as secrets and store them server-side when possible.
            </span>
          </div>

          <h3 style={{ margin: '22px 0 10px', fontSize: 15 }}>Endpoint Reference</h3>
          <div style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Method</th>
                  <th>Path (relative to /api/v1)</th>
                  <th>Scope</th>
                  <th>Description</th>
                </tr>
              </thead>
              <tbody>
                {ENDPOINT_REFERENCE.map(([method, p, scope, desc]) => (
                  <tr key={`${method}-${p}`}>
                    <td>
                      <code style={{ fontWeight: 700 }}>{method}</code>
                    </td>
                    <td>
                      <code>{p}</code>
                    </td>
                    <td>
                      <span className="category-tag">{scope}</span>
                    </td>
                    <td style={{ color: 'var(--ink-secondary)' }}>{desc}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </>
  );
}
