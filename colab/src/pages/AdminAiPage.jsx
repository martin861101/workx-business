import React, { useEffect, useState } from 'react';
import { ArrowLeft, LogOut, Sparkles } from 'lucide-react';
import { apiRequest } from '../lib/api.js';
import AiProjectBuilder from '../components/AiProjectBuilder.jsx';

export default function AdminAiPage({ user, navigate, onLogout, notify }) {
  const [projects, setProjects] = useState([]);
  const [aiModel, setAiModel] = useState('');

  useEffect(() => {
    apiRequest('/api/admin/projects')
      .then(data => {
        setProjects(data.projects || []);
        setAiModel(data.aiModel || '');
      })
      .catch(err => notify(err.message, true));
  }, [notify]);

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <img src="/brand/colab-logo.png" alt="Hookitup Colab" className="brand-logo" />
            <span className="brand-sep" aria-hidden="true" />
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => navigate('/admin')}
            >
              <ArrowLeft size={14} />
              <span>All Projects</span>
            </button>
          </div>

          <div className="topbar-meta">
            {aiModel && (
              <span className="role-badge is-owner">
                <Sparkles size={12} />
                <span>{aiModel}</span>
              </span>
            )}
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
        <AiProjectBuilder
          projectsList={projects}
          navigate={navigate}
          notify={notify}
        />
      </main>

      <footer className="footer">
        <span className="footer-brand">
          <img src="/brand/colab-logo.png" alt="Hookitup Colab" />
        </span>
        <span>Developer AI Studio · Hookitup Solutions</span>
      </footer>
    </>
  );
}
