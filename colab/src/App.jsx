import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from './lib/api.js';
import LoginPage from './pages/LoginPage.jsx';
import InviteRevealPage from './pages/InviteRevealPage.jsx';
import ProjectWorkspace from './pages/ProjectWorkspace.jsx';
import ClientProjectsPage from './pages/ClientProjectsPage.jsx';
import ScopedCollaboratorWorkspace, { ProfileDialog } from './pages/ScopedCollaboratorWorkspace.jsx';

export default function App() {
  const [pathname, setPathname] = useState(() => window.location.pathname);
  const [user, setUser] = useState(null);
  const [profileOpen,setProfileOpen] = useState(false);
  const [booting, setBooting] = useState(true);
  const [toasts, setToasts] = useState([]);

  const notify = useCallback((message, isError = false) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts(prev => [...prev, { id, message, isError }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, isError ? 4200 : 2800);
  }, []);

  const navigate = useCallback(to => {
    if (window.location.pathname !== to) {
      window.history.pushState(null, '', to);
      setPathname(to);
      window.scrollTo(0, 0);
    }
  }, []);

  useEffect(() => {
    const onPop = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    apiRequest('/api/me')
      .then(data => {
        setUser(data.authenticated ? data.user : null);
      })
      .catch(() => {
        setUser(null);
      })
      .finally(() => setBooting(false));
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {}
    setUser(null);
    setProfileOpen(false);
    navigate('/');
  }, [navigate]);

  const handleProjectsLoaded = useCallback(nextProjects => {
    setUser(prev => {
      if (!prev) return prev;
      const first = nextProjects[0] || null;
      return {
        ...prev,
        projects: nextProjects,
        projectId: first ? first.id : null,
        projectSlug: first ? first.slug : null,
        projectName: first ? first.name : null,
      };
    });
  }, []);

  const handleCollaboratorEnabled = useCallback(slug => {
    setUser(prev => prev && {
      ...prev,
      projects: prev.projects.map(project => project.slug === slug ? { ...project, collaborator: true } : project),
    });
  }, []);

  const clientProjects = Array.isArray(user?.projects) ? user.projects : [];
  const projectRouteMatch = pathname.match(/^\/p\/([a-z0-9-]+)\/?$/);
  const requestedSlug = projectRouteMatch ? projectRouteMatch[1] : null;
  const requestedProject = clientProjects.find(project => project.slug === requestedSlug);
  const hasRequestedAccess = Boolean(requestedProject);

  useEffect(() => {
    if (
      !booting &&
      user &&
      user.accountType === 'client' &&
      requestedSlug &&
      !hasRequestedAccess
    ) {
      notify('You do not have access to that project.', true);
      navigate('/projects');
    }
  }, [booting, user, requestedSlug, hasRequestedAccess, navigate, notify]);

  // Public one-time credential reveal route (works whether signed in or not)
  const inviteMatch = pathname.match(/^\/invite\/([a-zA-Z0-9_-]{20,120})$/);
  if (inviteMatch) {
    return (
      <>
        <InviteRevealPage token={inviteMatch[1]} navigate={navigate} notify={notify} />
        <ToastStack toasts={toasts} />
      </>
    );
  }

  if (booting) {
    return (
      <div className="portal-page">
        <div className="portal-loading">
          <img src="/brand/colab-logo.png" alt="Hookitup Colab" className="portal-logo" />
          <p className="portal-sub">Loading your workspace…</p>
        </div>
      </div>
    );
  }

  // Unauthenticated routes -> direct client sign-in
  if (!user) {
    return (
      <>
        <LoginPage initialPath={pathname} navigate={navigate} onAuthenticated={setUser} />
        <ToastStack toasts={toasts} />
      </>
    );
  }

  // Standalone portal is client-only; team & admin features live in Cash-Track
  if (user.accountType !== 'client') {
    return (
      <>
        <div className="portal-page">
          <div className="auth-card">
            <div className="auth-top-row">
              <img src="/brand/colab-logo.png" alt="Hookitup Colab" className="auth-logo" />
            </div>
            <h1 className="auth-title">Team management moved to Cash-Track</h1>
            <p className="auth-sub">
              This standalone portal is dedicated to client accounts. Sign in to Cash-Track to manage projects, checklists, files, and client invites.
            </p>
            <button type="button" className="btn btn-primary btn-lg btn-full" onClick={handleLogout}>
              Sign out
            </button>
          </div>
          <footer className="portal-foot">
            <span>Powered by</span>
            <img src="/brand/hookitup-solutions-logo.png" alt="Hookitup Solutions" />
          </footer>
        </div>
        <ToastStack toasts={toasts} />
      </>
    );
  }

  // Authenticated client visiting an authorized project workspace (/p/:slug)
  if (requestedSlug && hasRequestedAccess) {
    return (
      <>
        {profileOpen && <ProfileDialog user={user} onClose={()=>setProfileOpen(false)} onUpdate={setUser} onLogout={handleLogout}/> }
        {React.createElement(requestedProject.collaborator ? ScopedCollaboratorWorkspace : ProjectWorkspace, {
          key:requestedSlug, slug:requestedSlug, user, projects:clientProjects, onSelectProject:nextSlug=>navigate(`/p/${nextSlug}`), onViewAllProjects:()=>navigate('/projects'), navigate, onLogout:handleLogout, notify, onProfile:()=>setProfileOpen(true), onCollaboratorEnabled:handleCollaboratorEnabled
        })}
        <ToastStack toasts={toasts} />
      </>
    );
  }

  // Default authenticated client view -> Project Selector (/ or /projects)
  return (
    <>
      {profileOpen && <ProfileDialog user={user} onClose={()=>setProfileOpen(false)} onUpdate={setUser} onLogout={handleLogout}/> }
      <ClientProjectsPage
        user={user}
        projects={clientProjects}
        onSelectProject={nextSlug => navigate(`/p/${nextSlug}`)}
        onProjectsLoaded={handleProjectsLoaded}
        onProfile={()=>setProfileOpen(true)}
        onLogout={handleLogout}
        notify={notify}
      />
      <ToastStack toasts={toasts} />
    </>
  );
}

function ToastStack({ toasts }) {
  if (toasts.length === 0) return null;
  return (
    <div className="toast-region" role="status" aria-live="polite">
      {toasts.map(t => (
        <div key={t.id} className={`toast ${t.isError ? 'is-error' : ''}`}>
          {t.message}
        </div>
      ))}
    </div>
  );
}
