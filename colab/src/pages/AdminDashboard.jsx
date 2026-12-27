import React, { useEffect, useState } from 'react';
import {
  ExternalLink,
  FileText,
  Image as ImageIcon,
  KeyRound,
  LogOut,
  MailCheck,
  MailWarning,
  MessageSquare,
  Plus,
  Settings2,
  Sparkles,
  Users,
} from 'lucide-react';
import { apiRequest } from '../lib/api.js';

export default function AdminDashboard({ user, navigate, onLogout, notify }) {
  const [projects, setProjects] = useState([]);
  const [smtpConfigured, setSmtpConfigured] = useState(false);
  const [loading, setLoading] = useState(true);

  async function loadProjects() {
    try {
      const data = await apiRequest('/api/admin/projects');
      setProjects(data.projects || []);
      setSmtpConfigured(Boolean(data.smtpConfigured));
    } catch (err) {
      notify(err.message, true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadProjects();
  }, []);

  const totalTasks = projects.reduce((acc, p) => acc + (p.stats?.totalTasks || 0), 0);
  const doneTasks = projects.reduce((acc, p) => acc + (p.stats?.doneTasks || 0), 0);
  const totalClients = projects.reduce((acc, p) => acc + (p.stats?.clientCount || 0), 0);

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <img src="/brand/colab-logo.png" alt="Hookitup Colab" className="brand-logo" />
            <span className="brand-sep" aria-hidden="true" />
            <span className="brand-title">Developer Console</span>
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
            <h1>Client Projects</h1>
            <p>Create isolated client environments, edit checklists, and dispatch one-time login links.</p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span className={`status-pill ${smtpConfigured ? 'is-done' : 'is-active'}`}>
              {smtpConfigured ? 'SMTP email ready' : 'SMTP pending'}
            </span>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => navigate('/admin/api')}
            >
              <KeyRound size={15} />
              <span>API &amp; Keys</span>
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => navigate('/admin/ai')}
              style={{ borderColor: 'var(--brand-border)', color: 'var(--brand)' }}
            >
              <Sparkles size={15} />
              <span>AI Builder</span>
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => navigate('/admin/projects/new')}
            >
              <Plus size={16} />
              <span>New project</span>
            </button>
          </div>
        </div>

        <div className="metrics-strip">
          <div className="metric-box">
            <div className="metric-label">Active projects</div>
            <div className="metric-value">{projects.length}</div>
          </div>
          <div className="metric-box">
            <div className="metric-label">Client accounts</div>
            <div className="metric-value">{totalClients}</div>
          </div>
          <div className="metric-box">
            <div className="metric-label">Completed milestones</div>
            <div className="metric-value">
              {doneTasks}/{totalTasks}
            </div>
          </div>
          <div className="metric-box">
            <div className="metric-label">Email delivery</div>
            <div className="metric-value" style={{ fontSize: 15, display: 'flex', alignItems: 'center', gap: 6, marginTop: 10 }}>
              {smtpConfigured ? (
                <>
                  <MailCheck size={18} color="#0e6b5c" />
                  <span>SMTP connected</span>
                </>
              ) : (
                <>
                  <MailWarning size={18} color="#945210" />
                  <span>Set up SMTP in Cash-Track Settings</span>
                </>
              )}
            </div>
          </div>
        </div>

        {loading ? (
          <div className="editor-card empty-state">
            <strong>Loading client projects…</strong>
          </div>
        ) : projects.length === 0 ? (
          <div className="editor-card empty-state">
            <strong>No projects yet</strong>
            <p>Create your first client project environment to start collaborating.</p>
          </div>
        ) : (
          <div className="projects-grid">
            {projects.map(p => {
              const pct = p.stats.totalTasks
                ? Math.round((p.stats.doneTasks / p.stats.totalTasks) * 100)
                : 0;
              const activePct = p.stats.totalTasks
                ? Math.round((p.stats.activeTasks / p.stats.totalTasks) * 100)
                : 0;
              return (
                <article className="project-card" key={p.id}>
                  <div className="project-card-top">
                    <div className="project-logo-box">
                      {p.logoPath ? (
                        <img src={p.logoPath} alt={p.name} />
                      ) : (
                        <span className="brand-monogram" style={{ background: p.accentColor || '#4f46e5' }}>
                          {p.name.slice(0, 2).toUpperCase()}
                        </span>
                      )}
                    </div>
                    <span className="section-ratio">{pct}% complete</span>
                  </div>

                  <div>
                    <h2>{p.name}</h2>
                    {p.businessName && <div className="project-card-biz">{p.businessName}</div>}
                  </div>

                  {p.intro && <p className="project-card-intro">{p.intro}</p>}

                  <div>
                    <div className="segmented-bar">
                      <span className="seg-done" style={{ width: `${pct}%` }} />
                      <span
                        className="seg-active"
                        style={{ width: `${Math.min(activePct, 100 - pct)}%` }}
                      />
                    </div>
                  </div>

                  <div className="project-card-stats">
                    <span>
                      <strong>{p.stats.doneTasks}</strong>/{p.stats.totalTasks} items
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <Users size={13} /> {p.stats.clientCount}
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <MessageSquare size={13} /> {p.stats.messageCount}
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <ImageIcon size={13} /> {p.stats.screenshotCount}
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <FileText size={13} /> {p.stats.fileCount || 0}
                    </span>
                  </div>

                  <div className="project-card-actions">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      style={{ flex: 1 }}
                      onClick={() => navigate(`/p/${p.slug}`)}
                    >
                      <ExternalLink size={14} />
                      <span>Open workspace</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => navigate(`/admin/projects/${p.slug}`)}
                    >
                      <Settings2 size={14} />
                      <span>Edit &amp; Invites</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      <footer className="footer">
        <span className="footer-brand">
          <img src="/brand/colab-logo.png" alt="Hookitup Colab" />
        </span>
        <span>Developer Studio · Hookitup Solutions</span>
      </footer>
    </>
  );
}
