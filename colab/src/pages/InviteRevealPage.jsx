import React, { useEffect, useState } from 'react';
import { ArrowRight, Check, Copy, KeyRound, ShieldAlert, ShieldCheck } from 'lucide-react';
import { apiRequest } from '../lib/api.js';

export default function InviteRevealPage({ token, navigate, notify }) {
  const [meta, setMeta] = useState(null);
  const [loading, setLoading] = useState(true);
  const [revealing, setRevealing] = useState(false);
  const [revealed, setRevealed] = useState(null);
  const [error, setError] = useState('');
  const [copiedKey, setCopiedKey] = useState('');

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    apiRequest(`/api/invites/${encodeURIComponent(token)}/meta`)
      .then(data => {
        if (mounted) setMeta(data);
      })
      .catch(err => {
        if (mounted) setError(err.message);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [token]);

  async function handleReveal() {
    setRevealing(true);
    setError('');
    try {
      const data = await apiRequest(`/api/invites/${encodeURIComponent(token)}/reveal`, {
        method: 'POST',
      });
      setRevealed(data);
    } catch (err) {
      setError(err.message);
      setMeta({ valid: false, reason: 'used' });
    } finally {
      setRevealing(false);
    }
  }

  function copyValue(key, text) {
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key);
      notify('Copied to clipboard');
      setTimeout(() => setCopiedKey(''), 1800);
    });
  }

  function copyAll() {
    if (!revealed) return;
    const lines = [
      `Hookitup Colab — ${revealed.projectName}`,
      `Sign-in URL: ${window.location.origin}/`,
      '',
      ...revealed.credentials.flatMap(c => [
        `${c.displayName || c.username}:`,
        `  Username: ${c.username}`,
        `  Password: ${c.password}`,
        '',
      ]),
    ].join('\n');
    copyValue('all', lines);
  }

  return (
    <div className="portal-page">
      <div className="auth-card auth-card-wide">
        <div className="auth-top-row">
          <img src="/brand/colab-logo.png" alt="Hookitup Colab" className="auth-logo" />
          {(revealed?.logoPath || meta?.logoPath) && (
            <img
              src={revealed?.logoPath || meta?.logoPath}
              alt={revealed?.projectName || meta?.projectName || 'Client'}
              className="auth-client-logo"
            />
          )}
        </div>

        {loading && <p className="auth-sub">Checking your secure credential link…</p>}

        {!loading && error && !revealed && (
          <div className="alert-banner is-error">{error}</div>
        )}

        {!loading && !revealed && meta && !meta.valid && (
          <div>
            <div className="alert-banner is-warn" style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
              <ShieldAlert size={18} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <strong>
                  {meta.reason === 'used'
                    ? 'This one-time link has already been viewed'
                    : meta.reason === 'expired'
                    ? 'This credential link has expired'
                    : 'Invalid credential link'}
                </strong>
                <div>
                  For your security, login credentials can only be displayed once. If you did not save them, ask your Hookitup Solutions contact to send a fresh link.
                </div>
              </div>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-lg btn-full"
              onClick={() => navigate('/')}
            >
              <span>Go to Client Sign-In</span>
              <ArrowRight size={16} />
            </button>
          </div>
        )}

        {!loading && !revealed && meta && meta.valid && (
          <div>
            <h1 className="auth-title">Your login credentials are ready</h1>
            <p className="auth-sub">
              Project: <strong>{meta.projectName}</strong>
              {meta.businessName ? ` (${meta.businessName})` : ''}. Click below to reveal and copy your credentials.
            </p>
            <div className="alert-banner is-info" style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
              <ShieldCheck size={18} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <strong>One-time secure view:</strong> Once revealed, this link is permanently burned and cannot be opened again. Make sure you copy your details before leaving this page.
              </div>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-lg"
              style={{ width: '100%' }}
              disabled={revealing}
              onClick={handleReveal}
            >
              <KeyRound size={17} />
              <span>{revealing ? 'Decrypting credentials…' : 'Reveal login credentials'}</span>
            </button>
          </div>
        )}

        {revealed && (
          <div>
            <h1 className="auth-title">Save your workspace logins</h1>
            <p className="auth-sub">
              Project: <strong>{revealed.projectName}</strong>. This link has now expired — copy and store these credentials safely. The same login unlocks all projects linked to your account.
            </p>

            <div className="cred-list">
              {revealed.credentials.map((cred, idx) => (
                <div className="cred-card" key={`${cred.username}-${idx}`}>
                  <div className="cred-card-head">
                    <span>{cred.displayName || cred.username}</span>
                    <span className="role-badge is-client">Client login</span>
                  </div>
                  <div className="cred-row">
                    <span className="cred-label">Username</span>
                    <span className="cred-val">{cred.username}</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => copyValue(`u-${idx}`, cred.username)}
                    >
                      {copiedKey === `u-${idx}` ? <Check size={14} /> : <Copy size={14} />}
                      <span>{copiedKey === `u-${idx}` ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                  <div className="cred-row">
                    <span className="cred-label">Password</span>
                    <span className="cred-val">{cred.password}</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => copyValue(`p-${idx}`, cred.password)}
                    >
                      {copiedKey === `p-${idx}` ? <Check size={14} /> : <Copy size={14} />}
                      <span>{copiedKey === `p-${idx}` ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="cred-actions">
              <button type="button" className="btn btn-ghost btn-lg" onClick={copyAll}>
                {copiedKey === 'all' ? <Check size={15} /> : <Copy size={15} />}
                <span>{copiedKey === 'all' ? 'All copied!' : 'Copy all credentials'}</span>
              </button>
              <button
                type="button"
                className="btn btn-primary btn-lg"
                onClick={() => navigate('/')}
              >
                <span>Sign in to your projects</span>
                <ArrowRight size={15} />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
