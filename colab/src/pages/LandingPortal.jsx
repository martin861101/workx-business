import React from 'react';
import { ArrowRight, Building2, Code2 } from 'lucide-react';

export default function LandingPortal({ navigate }) {
  return (
    <div className="portal-page">
      <div className="portal-shell">
        <img
          src="/brand/colab-logo.png"
          alt="Hookitup Colab"
          className="portal-logo"
        />
        <h1 className="portal-heading">Welcome to Hookitup Colab</h1>
        <p className="portal-sub">
          Track implementation milestones, review deliverables, and collaborate in real time. Choose how you would like to sign in.
        </p>

        <div className="portal-choices">
          <button
            type="button"
            className="portal-card"
            onClick={() => navigate('/login/client')}
          >
            <div className="portal-card-icon is-client">
              <Building2 size={24} strokeWidth={1.7} />
            </div>
            <h2>I&apos;m a Client</h2>
            <p>
              Sign in with the credentials sent to you by Hookitup Solutions to track your project progress, comment on milestones, share links, and upload screenshots.
            </p>
            <span className="portal-card-cta">
              <span>Client sign in</span>
              <ArrowRight size={16} strokeWidth={2} />
            </span>
          </button>

          <button
            type="button"
            className="portal-card"
            onClick={() => navigate('/login/developer')}
          >
            <div className="portal-card-icon is-dev">
              <Code2 size={24} strokeWidth={1.7} />
            </div>
            <h2>I&apos;m a Developer</h2>
            <p>
              Internal studio portal for Owner &amp; Editor to create client project environments, edit checklists, upload logos, and dispatch one-time client logins.
            </p>
            <span className="portal-card-cta">
              <span>Developer sign in</span>
              <ArrowRight size={16} strokeWidth={2} />
            </span>
          </button>
        </div>

        <footer className="portal-foot">
          <span>Powered by</span>
          <img src="/brand/hookitup-solutions-logo.png" alt="Hookitup Solutions" />
        </footer>
      </div>
    </div>
  );
}
