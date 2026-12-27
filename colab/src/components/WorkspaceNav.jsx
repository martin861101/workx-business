import React from 'react';
import { FolderKanban, UserRound } from 'lucide-react';

export default function WorkspaceNav({ onViewAllProjects, onProfile, children }) {
  return (
    <nav className="workx-nav" aria-label="Workspace">
      <button
        type="button"
        className="workx-link"
        aria-current={onViewAllProjects ? undefined : 'page'}
        onClick={onViewAllProjects || (() => window.scrollTo({ top: 0 }))}
      >
        <FolderKanban size={18} /> Projects
      </button>
      {children}
      <button type="button" className="workx-link" onClick={onProfile}>
        <UserRound size={18} /> My profile
      </button>
    </nav>
  );
}
