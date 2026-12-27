import ThemeSwitcher from '../components/ThemeSwitcher.jsx';
import WorkspaceNav from '../components/WorkspaceNav.jsx';
import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  FileText,
  FolderKanban,
  LogOut,
  MessageSquare,
  RefreshCw,
  Search,
} from 'lucide-react';
import { apiRequest } from '../lib/api.js';

export default function ClientProjectsPage({
  user,
  projects: initialProjects,
  onSelectProject,
  onProjectsLoaded,
  onLogout,
  onProfile,
  notify,
}) {
  const [projects, setProjects] = useState(() =>
    Array.isArray(initialProjects) ? initialProjects : []
  );
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState('all');
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (Array.isArray(initialProjects)) {
      setProjects(initialProjects);
    }
  }, [initialProjects]);

  const refreshProjects = async (silent = false) => {
    setLoading(true);
    try {
      const data = await apiRequest('/api/client/projects');
      const next = Array.isArray(data.projects) ? data.projects : [];
      setProjects(next);
      onProjectsLoaded?.(next);
    } catch (err) {
      if (!silent) notify?.(err.message || 'Unable to refresh projects', true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refreshProjects(true);
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects.filter(p => {
      const archived = p.status === 'archived';
      if (status === 'active' && archived) return false;
      if (status === 'archived' && !archived) return false;
      const hay = `${p.name || ''} ${p.businessName || ''} ${p.intro || ''} ${p.slug || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [projects, search, status]);

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <img src="/brand/colab-logo.png" alt="Hookitup Colab" className="brand-logo" />
            <span className="brand-sep" aria-hidden="true" />
            <span className="brand-title">Projects</span>
          </div>

          <div className="topbar-meta">
            <ThemeSwitcher />
            <button type="button" className="identity-btn" title="My profile" onClick={onProfile}>
              {user.avatar ? <img src={user.avatar} alt="" className="scope-avatar"/> : <span className="role-dot is-client" />}
              <span className="identity-name">{user.displayName}</span>
            </button>
            <button
              type="button"
              className="logout-btn"
              onClick={onLogout}
              title="Sign out"
              aria-label="Sign out"
            >
              <LogOut size={15} />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      </header>

      <div className="workx-body">
        <WorkspaceNav onProfile={onProfile} />
      <main className="workspace">
        <section>
          <div className="client-projects-head">
            <div>
              <h1>Projects</h1>
              <p>
                {projects.length} assigned {projects.length === 1 ? 'project' : 'projects'}
              </p>
            </div>
            <div className="client-projects-controls">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => refreshProjects(false)}
                disabled={loading}
              >
                <RefreshCw size={14} className={loading ? 'spin-icon' : ''} />
                <span>Refresh</span>
              </button>
            </div>
          </div>

          {projects.length > 0 && (
            <div className="section-card project-toolbar">
              <div className="project-filters">
                {['all', 'active', 'archived'].map(value => (
                  <button key={value} type="button" className="workx-link"
                    aria-pressed={status === value} onClick={() => setStatus(value)}>
                    {value}
                  </button>
                ))}
              </div>
                <label className="search-field client-projects-search">
                  <Search size={15} />
                  <input
                    type="search"
                    enterKeyHint="search"
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    placeholder="Filter projects…"
                  />
                </label>
            </div>
          )}

          {projects.length === 0 ? (
            <div className="auth-card" style={{ margin: '28px auto' }}>
              <div className="portal-card-icon is-client" style={{ marginBottom: 14 }}>
                <FolderKanban size={22} />
              </div>
              <h2 className="auth-title" style={{ fontSize: 20 }}>No projects assigned yet</h2>
              <p className="auth-sub" style={{ marginBottom: 18 }}>
                Your client account is active, but no projects are currently linked to it. Please contact Hookitup Solutions if you expect to see a project here.
              </p>
              <button
                type="button"
                className="btn btn-ghost btn-full"
                onClick={() => refreshProjects(false)}
                disabled={loading}
              >
                <RefreshCw size={15} />
                <span>Check again</span>
              </button>
            </div>
          ) : filtered.length === 0 ? (
            <div className="section-card empty-state">
              <strong>No matching projects</strong>
              <p>Try another search or change the status filter.</p>
            </div>
          ) : (
            <div className="projects-grid">
              {filtered.map(project => {
                const total = project.stats?.totalTasks || 0;
                const done = project.stats?.doneTasks || 0;
                const active = project.stats?.activeTasks || 0;
                const pct = total ? Math.round((done / total) * 100) : 0;
                const activePct = total ? Math.round((active / total) * 100) : 0;
                const accent = project.accentColor || 'var(--accent, #5b21b6)';

                return (
                  <article key={project.slug} className="project-card client-project-card">
                    <div className="project-card-accent" style={{ background: accent }} />
                    <div className="project-card-body">
                      <div className="project-card-top">
                        <div className="project-logo-box">
                          {project.logoPath ? (
                            <img src={project.logoPath} alt={project.name} />
                          ) : (
                            <span className="brand-monogram" style={{ background: accent }}>
                              {project.name.slice(0, 2).toUpperCase()}
                            </span>
                          )}
                        </div>
                        <span
                          className={`status-pill ${
                            project.status === 'archived' ? 'is-open' : 'is-done'
                          }`}
                        >
                          {project.status === 'archived' ? 'Archived' : 'Active'}
                        </span>
                      </div>

                      <div>
                        <h2>{project.name}</h2>
                        {project.businessName && (
                          <div className="project-card-biz">{project.businessName}</div>
                        )}
                      </div>

                      {project.intro && (
                        <p className="project-card-intro">{project.intro}</p>
                      )}

                      <div className="client-project-progress">
                        <div className="progress-head">
                          <span className="progress-label">{project.collaborator ? 'Assigned milestones' : 'Implementation progress'}</span>
                          <span className="progress-pct">{pct}%</span>
                        </div>
                        <div className="segmented-bar">
                          <span className="seg-done" style={{ width: `${pct}%` }} />
                          <span
                            className="seg-active"
                            style={{ width: `${Math.min(activePct, 100 - pct)}%` }}
                          />
                        </div>
                        <div className="project-card-stats">
                          <span>
                            <strong>{done}/{total}</strong> tasks done
                          </span>
                          {!project.collaborator && (<>
                            <span>
                              <FileText size={13} style={{ verticalAlign: -2, marginRight: 4 }} />
                              {project.stats?.fileCount || 0} files
                            </span>
                            <span>
                              <MessageSquare size={13} style={{ verticalAlign: -2, marginRight: 4 }} />
                              {project.stats?.messageCount || 0} messages
                            </span>
                          </>)}
                        </div>
                      </div>

                      <div className="project-card-actions">
                        <button
                          type="button"
                          className="btn btn-primary btn-full"
                          onClick={() => onSelectProject(project.slug)}
                        >
                          <span>Open Project</span>
                          <ArrowRight size={15} />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </main>
      </div>

      <footer className="footer">
        <div className="portal-foot" style={{ marginTop: 0 }}>
          <span>Powered by</span>
          <img src="/brand/hookitup-solutions-logo.png" alt="Hookitup Solutions" />
        </div>
      </footer>
    </>
  );
}
