import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckSquare,
  Copy,
  ExternalLink,
  LogOut,
  Mail,
  Plus,
  Send,
  Settings,
  Sparkles,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { apiRequest, formatDateTime, STATUS_LABELS, uploadProjectLogo } from '../lib/api.js';
import AiProjectBuilder from '../components/AiProjectBuilder.jsx';

export default function AdminProjectEditor({ slug, isNew, user, navigate, onLogout, notify }) {
  const [tab, setTab] = useState('details'); // details | checklists | clients
  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);

  // Project fields
  const [name, setName] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [intro, setIntro] = useState('');
  const [accentColor, setAccentColor] = useState('#4F46E5');
  const [logoPath, setLogoPath] = useState('');
  const [references, setReferences] = useState([]);
  const [pendingLogoFile, setPendingLogoFile] = useState(null);
  const [pendingLogoPreview, setPendingLogoPreview] = useState('');
  const logoInputRef = useRef(null);

  // Sections & tasks (for existing project OR initial builder on new project)
  const [sections, setSections] = useState(
    isNew
      ? [
          {
            tempId: 'init-1',
            name: 'Project kickoff',
            group: 'Planning',
            intro: '',
            tasks: [
              {
                tempId: 't-1',
                title: 'Confirm scope and timeline',
                detail: 'Review deliverables and sign off on initial milestones.',
                status: 'open',
              },
            ],
          },
        ]
      : []
  );
  const [newSectionName, setNewSectionName] = useState('');
  const [newSectionGroup, setNewSectionGroup] = useState('Delivery');
  const [newSectionIntro, setNewSectionIntro] = useState('');
  const [taskDrafts, setTaskDrafts] = useState({}); // sectionId -> { title, detail }

  // Client logins & invites
  const [clientUsers, setClientUsers] = useState([]);
  const [invites, setInvites] = useState([]);
  const [smtpConfigured, setSmtpConfigured] = useState(false);
  const [recipientEmail, setRecipientEmail] = useState('');
  const [inviteRows, setInviteRows] = useState([
    { username: '', displayName: '' },
    { username: '', displayName: '' },
  ]);
  const [sendingInvite, setSendingInvite] = useState(false);
  const [lastInviteResult, setLastInviteResult] = useState(null);

  async function loadProject() {
    if (isNew || !slug) return;
    setLoading(true);
    try {
      const [projState, usersData] = await Promise.all([
        apiRequest(`/api/projects/${slug}/state`),
        apiRequest(`/api/admin/projects/${slug}/users`),
      ]);
      const p = projState.project;
      setName(p.name || '');
      setBusinessName(p.businessName || '');
      setContactEmail(p.contactEmail || '');
      setIntro(p.intro || '');
      setAccentColor(p.accentColor || '#4F46E5');
      setLogoPath(p.logoPath || '');
      setReferences(p.references || []);
      setSections(projState.sections || []);

      setClientUsers(usersData.users || []);
      setInvites(usersData.invites || []);
      setSmtpConfigured(Boolean(usersData.smtpConfigured));
      if (!recipientEmail && p.contactEmail) setRecipientEmail(p.contactEmail);
    } catch (err) {
      notify(err.message, true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadProject();
  }, [slug, isNew]);

  async function handleSaveDetails(e) {
    e.preventDefault();
    if (!name.trim()) return notify('Project name is required', true);
    setSaving(true);
    try {
      const cleanRefs = references.filter(([l, u]) => l.trim() && u.trim());
      if (isNew) {
        const res = await apiRequest('/api/admin/projects', {
          method: 'POST',
          body: {
            name: name.trim(),
            businessName: businessName.trim(),
            contactEmail: contactEmail.trim(),
            intro: intro.trim(),
            accentColor,
            references: cleanRefs,
            sections: sections.map(s => ({
              name: s.name,
              group: s.group,
              intro: s.intro,
              tasks: s.tasks.map(t => ({
                title: t.title,
                detail: t.detail,
                status: t.status || 'open',
              })),
            })),
          },
        });
        const newSlug = res.project.slug;
        if (pendingLogoFile) {
          await uploadProjectLogo(newSlug, pendingLogoFile);
        }
        notify('Project environment created!');
        navigate(`/admin/projects/${newSlug}`);
      } else {
        await apiRequest(`/api/admin/projects/${slug}`, {
          method: 'PATCH',
          body: {
            name: name.trim(),
            businessName: businessName.trim(),
            contactEmail: contactEmail.trim(),
            intro: intro.trim(),
            accentColor,
            references: cleanRefs,
          },
        });
        notify('Project details saved');
        await loadProject();
      }
    } catch (err) {
      notify(err.message, true);
    } finally {
      setSaving(false);
    }
  }

  async function handleLogoSelect(file) {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp|gif)$/i.test(file.type)) {
      return notify('Please upload a PNG, JPG, WebP, or GIF logo', true);
    }
    if (isNew) {
      setPendingLogoFile(file);
      setPendingLogoPreview(URL.createObjectURL(file));
      notify('Logo ready — it will be saved when you create the project');
      return;
    }
    try {
      const res = await uploadProjectLogo(slug, file);
      setLogoPath(res.logoPath);
      notify('Client logo uploaded');
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function handleAddSection(e) {
    e.preventDefault();
    if (!newSectionName.trim()) return;
    if (isNew) {
      setSections(prev => [
        ...prev,
        {
          tempId: `sec-${Date.now()}`,
          name: newSectionName.trim(),
          group: newSectionGroup.trim() || 'General',
          intro: newSectionIntro.trim(),
          tasks: [],
        },
      ]);
      setNewSectionName('');
      setNewSectionIntro('');
      return;
    }
    try {
      await apiRequest(`/api/admin/projects/${slug}/sections`, {
        method: 'POST',
        body: {
          name: newSectionName.trim(),
          group: newSectionGroup.trim() || 'General',
          intro: newSectionIntro.trim(),
        },
      });
      setNewSectionName('');
      setNewSectionIntro('');
      notify('Section added');
      await loadProject();
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function handleDeleteSection(sec) {
    if (isNew) {
      setSections(prev => prev.filter(s => s.tempId !== sec.tempId));
      return;
    }
    if (!window.confirm(`Delete section "${sec.name}" and all its checklist items?`)) return;
    try {
      await apiRequest(`/api/admin/projects/${slug}/sections/${sec.id}`, { method: 'DELETE' });
      notify('Section deleted');
      await loadProject();
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function handleAddTask(secKey, secId) {
    const draft = taskDrafts[secKey] || {};
    if (!draft.title?.trim()) return;
    if (isNew) {
      setSections(prev =>
        prev.map(s =>
          s.tempId === secKey
            ? {
                ...s,
                tasks: [
                  ...s.tasks,
                  {
                    tempId: `t-${Date.now()}`,
                    title: draft.title.trim(),
                    detail: (draft.detail || '').trim(),
                    status: 'open',
                  },
                ],
              }
            : s
        )
      );
      setTaskDrafts(prev => ({ ...prev, [secKey]: { title: '', detail: '' } }));
      return;
    }
    try {
      await apiRequest(`/api/admin/projects/${slug}/tasks`, {
        method: 'POST',
        body: {
          sectionId: secId,
          title: draft.title.trim(),
          detail: (draft.detail || '').trim(),
          status: 'open',
        },
      });
      setTaskDrafts(prev => ({ ...prev, [secKey]: { title: '', detail: '' } }));
      notify('Checklist item added');
      await loadProject();
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function handleDeleteTask(secKey, task) {
    if (isNew) {
      setSections(prev =>
        prev.map(s =>
          s.tempId === secKey
            ? { ...s, tasks: s.tasks.filter(t => t.tempId !== task.tempId) }
            : s
        )
      );
      return;
    }
    try {
      await apiRequest(`/api/admin/projects/${slug}/tasks/${task.id}`, { method: 'DELETE' });
      notify('Checklist item removed');
      await loadProject();
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function handleSendInvites(e) {
    e.preventDefault();
    const validUsers = inviteRows
      .map(r => ({
        username: r.username.trim(),
        displayName: r.displayName.trim() || r.username.trim(),
      }))
      .filter(r => r.username);

    if (!recipientEmail.trim()) return notify('Enter a recipient email address', true);
    if (validUsers.length === 0) return notify('Add at least one client username or email', true);

    setSendingInvite(true);
    setLastInviteResult(null);
    try {
      const res = await apiRequest(`/api/admin/projects/${slug}/invites`, {
        method: 'POST',
        body: {
          recipientEmail: recipientEmail.trim(),
          users: validUsers,
          sendEmail: true,
        },
      });
      setLastInviteResult(res);
      setInviteRows([{ username: '', displayName: '' }]);
      notify(
        res.emailSent
          ? `One-time credential link emailed to ${res.recipientEmail}`
          : 'Client logins generated — copy the one-time link below'
      );
      await loadProject();
    } catch (err) {
      notify(err.message, true);
    } finally {
      setSendingInvite(false);
    }
  }

  async function handleRevokeUser(u) {
    if (!window.confirm(`Remove client login "${u.username}" from ${name}?`)) return;
    try {
      await apiRequest(`/api/admin/projects/${slug}/users/${u.id}`, { method: 'DELETE' });
      notify(`Removed ${u.username}`);
      await loadProject();
    } catch (err) {
      notify(err.message, true);
    }
  }

  async function handleDeleteProject() {
    const typed = window.prompt(
      `Type "${name}" to permanently delete this project environment and all its data:`
    );
    if (typed !== name) return;
    try {
      await apiRequest(`/api/admin/projects/${slug}`, { method: 'DELETE' });
      notify('Project deleted');
      navigate('/admin');
    } catch (err) {
      notify(err.message, true);
    }
  }

  const shownLogo = pendingLogoPreview || logoPath;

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
            {!isNew && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => navigate(`/p/${slug}`)}
              >
                <ExternalLink size={14} />
                <span>Open workspace</span>
              </button>
            )}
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
            <h1>{isNew ? 'Create New Client Project' : `Manage · ${name || slug}`}</h1>
            <p>
              {isNew
                ? 'Set up a dedicated client environment with business details, logo, and initial checklists.'
                : 'Edit business details, client logo, checklists, and send one-time login credentials.'}
            </p>
          </div>

          <div className="subtabs">
            <button
              type="button"
              className={`subtab ${tab === 'details' ? 'is-active' : ''}`}
              onClick={() => setTab('details')}
            >
              <Settings size={14} />
              <span>Details &amp; Logo</span>
            </button>
            <button
              type="button"
              className={`subtab ${tab === 'checklists' ? 'is-active' : ''}`}
              onClick={() => setTab('checklists')}
            >
              <CheckSquare size={14} />
              <span>Checklists</span>
              <span className="subtab-count">
                {sections.reduce((acc, s) => acc + (s.tasks?.length || 0), 0)}
              </span>
            </button>
            {!isNew && (
              <button
                type="button"
                className={`subtab ${tab === 'clients' ? 'is-active' : ''}`}
                onClick={() => setTab('clients')}
              >
                <Users size={14} />
                <span>Client Logins &amp; Email</span>
                <span className="subtab-count">{clientUsers.length}</span>
              </button>
            )}
            <button
              type="button"
              className={`subtab ${tab === 'ai' ? 'is-active' : ''}`}
              onClick={() => setTab('ai')}
            >
              <Sparkles size={14} />
              <span>AI Builder</span>
            </button>
          </div>
        </div>

        {loading ? (
          <div className="editor-card empty-state">
            <strong>Loading project configuration…</strong>
          </div>
        ) : (
          <>
            {/* TAB 1: DETAILS & LOGO */}
            {tab === 'details' && (
              <form className="editor-card" onSubmit={handleSaveDetails}>
                <h2>Business details &amp; client branding</h2>
                <p className="editor-card-sub">
                  The uploaded client logo appears in the top bar of that client&apos;s workspace and on their invite screen.
                </p>

                <div className="logo-upload-row">
                  <div className="logo-preview-well">
                    {shownLogo ? (
                      <img src={shownLogo} alt="Client logo preview" />
                    ) : (
                      <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>No logo uploaded</span>
                    )}
                  </div>
                  <div style={{ flex: 1, minWidth: 200 }}>
                    <strong style={{ display: 'block', fontSize: 14 }}>Client business logo</strong>
                    <span style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>
                      PNG, JPG, WebP, or GIF (saved in <code>clients/{slug || 'project-slug'}/</code>).
                    </span>
                  </div>
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    hidden
                    onChange={e => handleLogoSelect(e.target.files?.[0])}
                  />
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => logoInputRef.current?.click()}
                  >
                    <Upload size={14} />
                    <span>{shownLogo ? 'Replace logo' : 'Upload logo'}</span>
                  </button>
                </div>

                <div className="form-grid-2">
                  <label className="field">
                    <span>Project name *</span>
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={e => setName(e.target.value)}
                      placeholder="e.g. Acme Patient Portal"
                    />
                  </label>
                  <label className="field">
                    <span>Business / Client name</span>
                    <input
                      type="text"
                      value={businessName}
                      onChange={e => setBusinessName(e.target.value)}
                      placeholder="e.g. Acme Health Group"
                    />
                  </label>
                  <label className="field">
                    <span>Primary client email</span>
                    <input
                      type="email"
                      value={contactEmail}
                      onChange={e => setContactEmail(e.target.value)}
                      placeholder="client@business.com"
                    />
                  </label>
                  <label className="field">
                    <span>Accent color</span>
                    <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                      <input
                        type="color"
                        value={accentColor}
                        onChange={e => setAccentColor(e.target.value)}
                        style={{ width: 46, height: 38, padding: 3 }}
                      />
                      <input
                        type="text"
                        value={accentColor}
                        onChange={e => setAccentColor(e.target.value)}
                        style={{ flex: 1 }}
                      />
                    </div>
                  </label>
                </div>

                <label className="field" style={{ marginTop: 14 }}>
                  <span>Project overview / intro</span>
                  <textarea
                    rows={3}
                    value={intro}
                    onChange={e => setIntro(e.target.value)}
                    placeholder="Concise summary shown at the top of the client's implementation plan…"
                  />
                </label>

                <div style={{ marginTop: 20 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                    <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink-secondary)' }}>
                      External references (sidebar links)
                    </span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setReferences(prev => [...prev, ['', '']])}
                    >
                      <Plus size={14} />
                      <span>Add reference</span>
                    </button>
                  </div>
                  {references.map(([label, url], i) => (
                    <div className="invite-user-row" key={i}>
                      <input
                        type="text"
                        placeholder="Label (e.g. Staging site)"
                        value={label}
                        onChange={e =>
                          setReferences(prev =>
                            prev.map((row, idx) => (idx === i ? [e.target.value, row[1]] : row))
                          )
                        }
                        style={{ border: '1px solid var(--border-strong)', borderRadius: 8, padding: '8px 10px' }}
                      />
                      <input
                        type="url"
                        placeholder="https://…"
                        value={url}
                        onChange={e =>
                          setReferences(prev =>
                            prev.map((row, idx) => (idx === i ? [row[0], e.target.value] : row))
                          )
                        }
                        style={{ border: '1px solid var(--border-strong)', borderRadius: 8, padding: '8px 10px' }}
                      />
                      <button
                        type="button"
                        className="btn-icon-sm btn-danger-ghost"
                        onClick={() => setReferences(prev => prev.filter((_, idx) => idx !== i))}
                        aria-label="Remove reference"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 24, paddingTop: 18, borderTop: '1px solid var(--border)', flexWrap: 'wrap', gap: 12 }}>
                  {!isNew ? (
                    <button
                      type="button"
                      className="btn btn-danger-ghost btn-sm"
                      onClick={handleDeleteProject}
                    >
                      <Trash2 size={14} />
                      <span>Delete project</span>
                    </button>
                  ) : (
                    <span style={{ fontSize: 13, color: 'var(--ink-muted)' }}>
                      You can also customize initial checklists in the Checklists tab before creating.
                    </span>
                  )}

                  <button type="submit" className="btn btn-primary" disabled={saving}>
                    <Check size={15} />
                    <span>
                      {saving
                        ? 'Saving…'
                        : isNew
                        ? 'Create project environment'
                        : 'Save project details'}
                    </span>
                  </button>
                </div>
              </form>
            )}

            {/* TAB 2: CHECKLISTS BUILDER */}
            {tab === 'checklists' && (
              <div>
                <form className="editor-card" onSubmit={handleAddSection}>
                  <h2>Add workstream section</h2>
                  <p className="editor-card-sub">
                    Group related deliverables into sections so clients can scan progress by workstream.
                  </p>
                  <div className="form-grid-2">
                    <label className="field">
                      <span>Section title *</span>
                      <input
                        type="text"
                        required
                        value={newSectionName}
                        onChange={e => setNewSectionName(e.target.value)}
                        placeholder="e.g. Onboarding & Authentication"
                      />
                    </label>
                    <label className="field">
                      <span>Workstream group</span>
                      <input
                        type="text"
                        value={newSectionGroup}
                        onChange={e => setNewSectionGroup(e.target.value)}
                        placeholder="e.g. Core App, Infrastructure, Launch"
                      />
                    </label>
                  </div>
                  <div style={{ display: 'flex', gap: 10, marginTop: 12, flexWrap: 'wrap' }}>
                    <input
                      type="text"
                      className="note-input"
                      value={newSectionIntro}
                      onChange={e => setNewSectionIntro(e.target.value)}
                      placeholder="Optional short intro for this section…"
                    />
                    <button type="submit" className="btn btn-primary btn-sm">
                      <Plus size={14} />
                      <span>Add section</span>
                    </button>
                  </div>
                </form>

                {sections.map(sec => {
                  const secKey = sec.id ?? sec.tempId;
                  const draft = taskDrafts[secKey] || { title: '', detail: '' };
                  return (
                    <div className="editor-card" key={secKey}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <h2 style={{ margin: 0 }}>{sec.name}</h2>
                          <span className="section-group-pill">{sec.group}</span>
                        </div>
                        <button
                          type="button"
                          className="btn-icon-sm btn-danger-ghost"
                          onClick={() => handleDeleteSection(sec)}
                          title="Delete section"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>

                      {(sec.tasks || []).length > 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
                          {sec.tasks.map(t => (
                            <div
                              key={t.id ?? t.tempId}
                              style={{
                                display: 'flex',
                                alignItems: 'flex-start',
                                justifyContent: 'space-between',
                                gap: 12,
                                padding: '10px 12px',
                                background: 'var(--surface-hover)',
                                border: '1px solid var(--border)',
                                borderRadius: 8,
                              }}
                            >
                              <div>
                                <div style={{ fontWeight: 600, fontSize: 14 }}>{t.title}</div>
                                {t.detail && (
                                  <div style={{ fontSize: 13, color: 'var(--ink-secondary)', marginTop: 2 }}>
                                    {t.detail}
                                  </div>
                                )}
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                                <span className={`status-pill is-${t.status || 'open'}`}>
                                  {STATUS_LABELS[t.status || 'open']}
                                </span>
                                <button
                                  type="button"
                                  className="btn-icon-sm btn-danger-ghost"
                                  onClick={() => handleDeleteTask(secKey, t)}
                                  title="Delete item"
                                >
                                  <Trash2 size={14} />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.4fr auto', gap: 8 }}>
                        <input
                          type="text"
                          placeholder="New checklist item title…"
                          value={draft.title || ''}
                          onChange={e =>
                            setTaskDrafts(prev => ({
                              ...prev,
                              [secKey]: { ...draft, title: e.target.value },
                            }))
                          }
                          style={{ border: '1px solid var(--border-strong)', borderRadius: 8, padding: '8px 10px', fontSize: 13.5 }}
                        />
                        <input
                          type="text"
                          placeholder="Specification / detail (optional)"
                          value={draft.detail || ''}
                          onChange={e =>
                            setTaskDrafts(prev => ({
                              ...prev,
                              [secKey]: { ...draft, detail: e.target.value },
                            }))
                          }
                          style={{ border: '1px solid var(--border-strong)', borderRadius: 8, padding: '8px 10px', fontSize: 13.5 }}
                        />
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => handleAddTask(secKey, sec.id)}
                        >
                          <Plus size={14} />
                          <span>Add item</span>
                        </button>
                      </div>
                    </div>
                  );
                })}

                {isNew && (
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={saving}
                      onClick={handleSaveDetails}
                    >
                      <Check size={15} />
                      <span>{saving ? 'Creating…' : 'Create project environment'}</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* TAB 3: CLIENT LOGINS & ONE-TIME CREDENTIAL EMAILS */}
            {tab === 'clients' && !isNew && (
              <div>
                <form className="editor-card" onSubmit={handleSendInvites}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                    <div>
                      <h2>Generate &amp; send client logins</h2>
                      <p className="editor-card-sub" style={{ marginBottom: 14 }}>
                        Create one or multiple collaborator logins under a single email address (e.g. Mike and Nicky). Sends a secure one-time link where passwords can only be viewed once with copy buttons.
                      </p>
                    </div>
                    <span className={`status-pill ${smtpConfigured ? 'is-done' : 'is-active'}`}>
                      {smtpConfigured ? 'SMTP ready' : 'SMTP not configured in Cash-Track Settings'}
                    </span>
                  </div>

                  <label className="field" style={{ maxWidth: 420, marginBottom: 16 }}>
                    <span>Recipient email address *</span>
                    <input
                      type="email"
                      required
                      value={recipientEmail}
                      onChange={e => setRecipientEmail(e.target.value)}
                      placeholder="client-team@business.com"
                    />
                  </label>

                  <div style={{ marginBottom: 12 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--ink-secondary)', marginBottom: 8 }}>
                      User logins to generate (use a name or email as username)
                    </div>
                    {inviteRows.map((row, idx) => (
                      <div className="invite-user-row" key={idx}>
                        <input
                          type="text"
                          placeholder="Username or email (e.g. Mike or mike@co.com)"
                          value={row.username}
                          onChange={e =>
                            setInviteRows(prev =>
                              prev.map((r, i) => (i === idx ? { ...r, username: e.target.value } : r))
                            )
                          }
                          style={{ border: '1px solid var(--border-strong)', borderRadius: 8, padding: '8px 11px', fontSize: 13.5 }}
                        />
                        <input
                          type="text"
                          placeholder="Display name (optional, e.g. Mike)"
                          value={row.displayName}
                          onChange={e =>
                            setInviteRows(prev =>
                              prev.map((r, i) => (i === idx ? { ...r, displayName: e.target.value } : r))
                            )
                          }
                          style={{ border: '1px solid var(--border-strong)', borderRadius: 8, padding: '8px 11px', fontSize: 13.5 }}
                        />
                        <button
                          type="button"
                          className="btn-icon-sm btn-danger-ghost"
                          disabled={inviteRows.length <= 1}
                          onClick={() => setInviteRows(prev => prev.filter((_, i) => i !== idx))}
                          aria-label="Remove row"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ marginTop: 4 }}
                      onClick={() => setInviteRows(prev => [...prev, { username: '', displayName: '' }])}
                    >
                      <Plus size={14} />
                      <span>Add another collaborator</span>
                    </button>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 18 }}>
                    <button type="submit" className="btn btn-primary" disabled={sendingInvite}>
                      <Send size={14} />
                      <span>
                        {sendingInvite
                          ? 'Generating & sending…'
                          : smtpConfigured
                          ? 'Generate logins & email one-time link'
                          : 'Generate logins & one-time link'}
                      </span>
                    </button>
                  </div>

                  {lastInviteResult && (
                    <div
                      className={`alert-banner ${lastInviteResult.emailSent ? 'is-success' : 'is-info'}`}
                      style={{ marginTop: 18, marginBottom: 0 }}
                    >
                      <div style={{ fontWeight: 700, marginBottom: 4 }}>
                        {lastInviteResult.emailSent
                          ? `Email sent to ${lastInviteResult.recipientEmail} for ${lastInviteResult.userCount} login(s).`
                          : `Generated ${lastInviteResult.userCount} login(s) for ${lastInviteResult.recipientEmail}.`}
                      </div>
                      {!lastInviteResult.emailSent && lastInviteResult.emailError && (
                        <div style={{ marginBottom: 8 }}>{lastInviteResult.emailError}</div>
                      )}
                      <div className="cred-row" style={{ marginTop: 8 }}>
                        <span className="cred-label">One-time link</span>
                        <span className="cred-val">{lastInviteResult.inviteUrl}</span>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => {
                            navigator.clipboard?.writeText(lastInviteResult.inviteUrl);
                            notify('One-time link copied (do not open it yourself — it is single-use!)');
                          }}
                        >
                          <Copy size={14} />
                          <span>Copy link</span>
                        </button>
                      </div>
                    </div>
                  )}
                </form>

                {/* Active client logins table */}
                <div className="editor-card">
                  <h2>Active client logins ({clientUsers.length})</h2>
                  <p className="editor-card-sub">
                    These users can sign in through &ldquo;I&apos;m a Client&rdquo; and access only <strong>{name}</strong>.
                  </p>
                  {clientUsers.length === 0 ? (
                    <p className="empty-mini">No client logins yet. Generate logins above to invite your client.</p>
                  ) : (
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Username</th>
                          <th>Display name</th>
                          <th>Email</th>
                          <th>Created</th>
                          <th style={{ width: 60 }}></th>
                        </tr>
                      </thead>
                      <tbody>
                        {clientUsers.map(u => (
                          <tr key={u.id}>
                            <td style={{ fontWeight: 600 }}>{u.username}</td>
                            <td>{u.displayName || '—'}</td>
                            <td style={{ color: 'var(--ink-secondary)' }}>{u.email || '—'}</td>
                            <td style={{ color: 'var(--ink-muted)', fontSize: 12.5 }}>
                              {formatDateTime(u.createdAt)}
                            </td>
                            <td>
                              <button
                                type="button"
                                className="btn-icon-sm btn-danger-ghost"
                                onClick={() => handleRevokeUser(u)}
                                title="Revoke access"
                              >
                                <Trash2 size={14} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                {/* Sent invites audit log */}
                {invites.length > 0 && (
                  <div className="editor-card">
                    <h2>One-time credential links history</h2>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Recipient</th>
                          <th>Email delivery</th>
                          <th>Credential status</th>
                          <th>Sent</th>
                        </tr>
                      </thead>
                      <tbody>
                        {invites.map(inv => (
                          <tr key={inv.id}>
                            <td style={{ fontWeight: 600 }}>
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                <Mail size={14} color="var(--ink-muted)" />
                                {inv.recipientEmail}
                              </span>
                            </td>
                            <td>
                              <span className={`status-pill ${inv.emailSent ? 'is-done' : 'is-open'}`}>
                                {inv.emailSent ? 'Emailed' : 'Manual link'}
                              </span>
                            </td>
                            <td>
                              <span className={`status-pill ${inv.viewedAt ? 'is-done' : 'is-active'}`}>
                                {inv.viewedAt ? `Viewed · ${formatDateTime(inv.viewedAt)}` : 'Awaiting view'}
                              </span>
                            </td>
                            <td style={{ color: 'var(--ink-muted)', fontSize: 12.5 }}>
                              {formatDateTime(inv.createdAt)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* TAB 4: AI BUILDER */}
            {tab === 'ai' && (
              <AiProjectBuilder
                lockedMode={isNew ? 'create' : 'edit'}
                lockedProjectSlug={isNew ? '' : slug}
                lockedProjectName={name}
                navigate={navigate}
                notify={notify}
                onImportedToExisting={async () => {
                  await loadProject();
                  setTab('checklists');
                }}
              />
            )}
          </>
        )}
      </main>
    </>
  );
}
