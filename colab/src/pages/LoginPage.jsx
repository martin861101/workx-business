import React, { useState } from 'react';
import { ArrowRight, Eye, EyeOff, Lock } from 'lucide-react';
import { apiRequest } from '../lib/api.js';

export default function LoginPage({ initialPath = '/', navigate, onAuthenticated }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiRequest('/api/auth/login', {
        method: 'POST',
        body: { username: username.trim(), password, portal: 'client' },
      });
      localStorage.removeItem('hc_author_override');
      onAuthenticated(res.user);
      const userProjects = Array.isArray(res.user?.projects) ? res.user.projects : [];
      const deepLinkMatch = String(initialPath || '').match(/^\/p\/([a-z0-9-]+)\/?$/);
      if (deepLinkMatch && userProjects.some(p => p.slug === deepLinkMatch[1])) {
        navigate(`/p/${deepLinkMatch[1]}`);
      } else {
        navigate('/projects');
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="portal-page">
      <div className="auth-shell">
        <div className="auth-card">
          <div className="auth-top-row">
            <img src="/brand/colab-logo.png" alt="Hookitup Colab" className="auth-logo" />
            <span className="role-badge is-client">
              <Lock size={11} strokeWidth={2.3} />
              <span>Client Portal</span>
            </span>
          </div>

          <h1 className="auth-title">Sign in to your projects</h1>
          <p className="auth-sub">
            Sign in with your credentials to choose and view your assigned projects, track milestones, share files, and message your delivery team.
          </p>

          {error && (
            <div className="alert-banner is-error" role="alert">
              {error}
            </div>
          )}

          <form className="auth-form" onSubmit={handleSubmit}>
            <label className="field">
              <span>Username or email</span>
              <input
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="next"
                required
                value={username}
                onChange={e => setUsername(e.target.value)}
                placeholder="Your Username"
              />
            </label>

            <label className="field">
              <span>Password</span>
              <div className="password-wrap">
                <input
                  type={showPass ? 'text' : 'password'}
                  autoComplete="current-password"
                  enterKeyHint="done"
                  required
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="Password"
                />
                <button
                  type="button"
                  className="password-toggle"
                  onClick={() => setShowPass(s => !s)}
                  aria-label={showPass ? 'Hide password' : 'Show password'}
                >
                  {showPass ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>
            </label>

            <button
              type="submit"
              className="btn btn-primary btn-lg btn-full"
              disabled={submitting}
            >
              <span>{submitting ? 'Signing in…' : 'Sign in'}</span>
              <ArrowRight size={16} />
            </button>
          </form>

          <p className="auth-help">
            Use the credentials from your Hookitup Solutions invite link. Need a new link? Contact your project manager.
          </p>
        </div>

        <footer className="portal-foot">
          <span>Powered by</span>
          <img src="/brand/hookitup-solutions-logo.png" alt="Hookitup Solutions" />
        </footer>
      </div>
    </div>
  );
}
