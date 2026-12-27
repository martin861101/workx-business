import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  FileText,
  FolderPlus,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest, formatBytes, uploadProjectLogo } from '../lib/api.js';

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

export default function AiProjectBuilder({
  lockedMode = null, // null | 'create' | 'edit'
  lockedProjectSlug = '',
  lockedProjectName = '',
  projectsList = [],
  navigate,
  notify,
  onImportedToExisting,
}) {
  const [mode, setMode] = useState(lockedMode || 'create');
  const [targetSlug, setTargetSlug] = useState(
    lockedProjectSlug || (projectsList[0]?.slug ?? '')
  );
  const [promptText, setPromptText] = useState('');
  const [docFile, setDocFile] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [committing, setCommitting] = useState(false);
  const fileInputRef = useRef(null);

  // Preview state after Gemini generation
  const [preview, setPreview] = useState(null);
  const [newProjectEmail, setNewProjectEmail] = useState('');
  const [newLogoFile, setNewLogoFile] = useState(null);
  const [newLogoPreview, setNewLogoPreview] = useState('');
  const [updateExistingIntro, setUpdateExistingIntro] = useState(false);
  const logoInputRef = useRef(null);

  useEffect(() => {
    if (lockedMode) setMode(lockedMode);
  }, [lockedMode]);

  useEffect(() => {
    if (lockedProjectSlug) {
      setTargetSlug(lockedProjectSlug);
    } else if (!targetSlug && projectsList.length > 0) {
      setTargetSlug(projectsList[0].slug);
    }
  }, [lockedProjectSlug, projectsList, targetSlug]);

  function handleDocSelect(file) {
    if (!file) return;
    if (file.size > 16 * 1024 * 1024) {
      return notify('Document exceeds the 16 MB limit', true);
    }
    setDocFile(file);
  }

  async function handleGenerate(e) {
    e?.preventDefault();
    if (!promptText.trim() && !docFile) {
      return notify('Enter project text/notes or import a document first', true);
    }
    if (mode === 'edit' && !targetSlug) {
      return notify('Select an existing project to add milestones to', true);
    }

    setGenerating(true);
    try {
      let documentPayload = null;
      if (docFile) {
        const base64 = await readFileAsBase64(docFile);
        documentPayload = {
          filename: docFile.name,
          mimeType: docFile.type || '',
          base64,
        };
      }

      const data = await apiRequest('/api/admin/ai/generate', {
        method: 'POST',
        body: {
          mode,
          projectSlug: mode === 'edit' ? targetSlug : '',
          promptText: promptText.trim(),
          document: documentPayload,
        },
      });

      const res = data.result;
      setPreview({
        modelUsed: res.modelUsed,
        projectName: res.projectName || '',
        businessName: res.businessName || '',
        intro: res.intro || '',
        accentColor: res.accentColor || '#4F46E5',
        references: res.references || [],
        existingSections: res.existingSections || [],
        sections: (res.sections || []).map((s, sIdx) => ({
          uid: `sec-${Date.now()}-${sIdx}`,
          group: s.group || 'Delivery',
          name: s.name || '',
          intro: s.intro || '',
          targetSectionId: s.matchedSectionId ? s.matchedSectionId : 'new',
          tasks: (s.tasks || []).map((t, tIdx) => ({
            uid: `task-${Date.now()}-${sIdx}-${tIdx}`,
            included: true,
            title: t.title || '',
            detail: t.detail || '',
            status: t.status || 'open',
          })),
        })),
      });
      notify(`Structured ${res.sections.length} milestone sections`);
    } catch (err) {
      notify(err.message, true);
    } finally {
      setGenerating(false);
    }
  }

  function updateSection(secUid, patch) {
    setPreview(prev => ({
      ...prev,
      sections: prev.sections.map(s => (s.uid === secUid ? { ...s, ...patch } : s)),
    }));
  }

  function removeSection(secUid) {
    setPreview(prev => ({
      ...prev,
      sections: prev.sections.filter(s => s.uid !== secUid),
    }));
  }

  function addBlankSection() {
    setPreview(prev => ({
      ...prev,
      sections: [
        ...prev.sections,
        {
          uid: `sec-${Date.now()}`,
          group: 'Delivery',
          name: 'New Milestone Section',
          intro: '',
          targetSectionId: 'new',
          tasks: [
            {
              uid: `task-${Date.now()}-0`,
              included: true,
              title: '',
              detail: '',
              status: 'open',
            },
          ],
        },
      ],
    }));
  }

  function updateTask(secUid, taskUid, patch) {
    setPreview(prev => ({
      ...prev,
      sections: prev.sections.map(s =>
        s.uid === secUid
          ? {
              ...s,
              tasks: s.tasks.map(t => (t.uid === taskUid ? { ...t, ...patch } : t)),
            }
          : s
      ),
    }));
  }

  function addTaskToSection(secUid) {
    setPreview(prev => ({
      ...prev,
      sections: prev.sections.map(s =>
        s.uid === secUid
          ? {
              ...s,
              tasks: [
                ...s.tasks,
                {
                  uid: `task-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  included: true,
                  title: '',
                  detail: '',
                  status: 'open',
                },
              ],
            }
          : s
      ),
    }));
  }

  function removeTaskFromSection(secUid, taskUid) {
    setPreview(prev => ({
      ...prev,
      sections: prev.sections.map(s =>
        s.uid === secUid ? { ...s, tasks: s.tasks.filter(t => t.uid !== taskUid) } : s
      ),
    }));
  }

  function toggleAllTasks(include) {
    setPreview(prev => ({
      ...prev,
      sections: prev.sections.map(s => ({
        ...s,
        tasks: s.tasks.map(t => ({ ...t, included: include })),
      })),
    }));
  }

  async function handleCommit() {
    if (!preview) return;
    const preparedSections = preview.sections
      .map(s => ({
        group: s.group.trim() || 'Delivery',
        name: s.name.trim(),
        intro: s.intro.trim(),
        targetSectionId: s.targetSectionId === 'new' ? 'new' : Number(s.targetSectionId),
        tasks: s.tasks
          .filter(t => t.included && t.title.trim())
          .map(t => ({
            title: t.title.trim(),
            detail: t.detail.trim(),
            status: t.status,
          })),
      }))
      .filter(s => (s.name || Number.isInteger(s.targetSectionId)) && s.tasks.length > 0);

    if (preparedSections.length === 0) {
      return notify('Include at least one section with a checklist item', true);
    }

    setCommitting(true);
    try {
      if (mode === 'create') {
        if (!preview.projectName.trim()) {
          setCommitting(false);
          return notify('Enter a project name before creating', true);
        }
        const res = await apiRequest('/api/admin/projects', {
          method: 'POST',
          body: {
            name: preview.projectName.trim(),
            businessName: preview.businessName.trim(),
            contactEmail: newProjectEmail.trim(),
            intro: preview.intro.trim(),
            accentColor: preview.accentColor || '#4F46E5',
            references: preview.references || [],
            sections: preparedSections,
          },
        });
        const newSlug = res.project.slug;
        if (newLogoFile) {
          await uploadProjectLogo(newSlug, newLogoFile);
        }
        notify(`Created "${res.project.name}" with AI milestones!`);
        navigate(`/admin/projects/${newSlug}`);
      } else {
        const res = await apiRequest(`/api/admin/projects/${targetSlug}/batch-import`, {
          method: 'POST',
          body: {
            sections: preparedSections,
            updateIntro: updateExistingIntro ? preview.intro.trim() : '',
            appendReferences: preview.references || [],
          },
        });
        notify(
          `Added ${res.tasksAdded} checklist item${res.tasksAdded === 1 ? '' : 's'} across ${
            res.sectionsCreated + res.sectionsUpdated
          } section${res.sectionsCreated + res.sectionsUpdated === 1 ? '' : 's'}!`
        );
        setPreview(null);
        setPromptText('');
        setDocFile(null);
        if (onImportedToExisting) {
          onImportedToExisting();
        } else {
          navigate(`/p/${targetSlug}`);
        }
      }
    } catch (err) {
      notify(err.message, true);
    } finally {
      setCommitting(false);
    }
  }

  const selectedTaskCount = preview
    ? preview.sections.reduce(
        (acc, s) => acc + s.tasks.filter(t => t.included && t.title.trim()).length,
        0
      )
    : 0;
  const activeSectionCount = preview
    ? preview.sections.filter(s => s.tasks.some(t => t.included && t.title.trim())).length
    : 0;

  return (
    <div>
      {/* INPUT CARD */}
      <form className="editor-card ai-builder-card" onSubmit={handleGenerate}>
        <div className="ai-card-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="ai-badge-icon">
              <Sparkles size={18} />
            </span>
            <div>
              <h2 style={{ margin: 0 }}>AI Project &amp; Milestone Builder</h2>
              <p className="editor-card-sub" style={{ margin: '2px 0 0' }}>
                Paste plain-text specifications or import a document (PDF, Word DOCX, Markdown, TXT, CSV, JSON, or image) to generate structured milestone sections, headings, and checklists.
              </p>
            </div>
          </div>
        </div>

        {/* Mode switcher when unlocked */}
        {!lockedMode && (
          <div className="ai-mode-bar">
            <button
              type="button"
              className={`ai-mode-btn ${mode === 'create' ? 'is-active' : ''}`}
              onClick={() => {
                setMode('create');
                setPreview(null);
              }}
            >
              <FolderPlus size={16} />
              <div>
                <strong>Create new project</strong>
                <span>Generate a complete new client workspace from scratch</span>
              </div>
            </button>

            <button
              type="button"
              className={`ai-mode-btn ${mode === 'edit' ? 'is-active' : ''}`}
              onClick={() => {
                setMode('edit');
                setPreview(null);
              }}
            >
              <Layers size={16} />
              <div>
                <strong>Add to existing project</strong>
                <span>Append new milestone sections &amp; checklists to an existing project</span>
              </div>
            </button>
          </div>
        )}

        {/* Target project selector when in edit mode and not locked to a single project */}
        {mode === 'edit' && !lockedProjectSlug && (
          <label className="field" style={{ marginBottom: 16, maxWidth: 440 }}>
            <span>Target existing project *</span>
            <select
              value={targetSlug}
              onChange={e => {
                setTargetSlug(e.target.value);
                setPreview(null);
              }}
              required
            >
              {projectsList.length === 0 && <option value="">No existing projects found</option>}
              {projectsList.map(p => (
                <option key={p.slug} value={p.slug}>
                  {p.name} {p.businessName ? `(${p.businessName})` : ''}
                </option>
              ))}
            </select>
          </label>
        )}

        {mode === 'edit' && lockedProjectSlug && (
          <div className="alert-banner is-info" style={{ marginBottom: 16 }}>
            Adding new AI-generated milestone sections, headings, and checklist items into{' '}
            <strong>{lockedProjectName || lockedProjectSlug}</strong>. Existing items, statuses, and comments will not be overwritten.
          </div>
        )}

        {/* Document Dropzone */}
        <div
          className={`ai-dropzone ${dragging ? 'is-dragging' : ''} ${docFile ? 'has-file' : ''}`}
          onDragOver={e => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={e => {
            e.preventDefault();
            setDragging(false);
            if (e.dataTransfer?.files?.[0]) handleDocSelect(e.dataTransfer.files[0]);
          }}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.docx,.txt,.md,.markdown,.csv,.json,.html,.png,.jpg,.jpeg,.webp"
            hidden
            onChange={e => {
              if (e.target.files?.[0]) handleDocSelect(e.target.files[0]);
              e.target.value = '';
            }}
          />

          {docFile ? (
            <div className="ai-file-pill">
              <FileText size={18} color="var(--brand)" />
              <div style={{ flex: 1, minWidth: 0 }}>
                <strong style={{ display: 'block', fontSize: 13.5 }}>{docFile.name}</strong>
                <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                  {formatBytes(docFile.size)} · Ready for Gemini extraction
                </span>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => fileInputRef.current?.click()}
              >
                Change file
              </button>
              <button
                type="button"
                className="btn-icon-sm btn-danger-ghost"
                onClick={() => setDocFile(null)}
                aria-label="Remove document"
              >
                <X size={15} />
              </button>
            </div>
          ) : (
            <div className="ai-dropzone-empty">
              <div className="upload-zone-icon">
                <Upload size={19} />
              </div>
              <div style={{ flex: 1, minWidth: 200 }}>
                <strong style={{ display: 'block', fontSize: 14 }}>
                  Import a scope document, quote, or specification (optional)
                </strong>
                <span style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                  Drop a PDF, Word (.docx), Markdown (.md), TXT, CSV, JSON, or spec screenshot up to 16 MB
                </span>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => fileInputRef.current?.click()}
              >
                Import document
              </button>
            </div>
          )}
        </div>

        {/* Plain Text / Scope Notes */}
        <label className="field" style={{ marginTop: 14 }}>
          <span>
            {docFile
              ? 'Additional instructions or notes (optional when a document is attached)'
              : 'Plain-text project brief, scope of work, or feature list'}
          </span>
          <textarea
            rows={6}
            value={promptText}
            onChange={e => setPromptText(e.target.value)}
            placeholder={
              mode === 'create'
                ? 'Paste a client proposal, meeting notes, feature list, or describe the project in plain English…\n\nExample: Build an e-commerce wholesale portal for Cape Roasters with trade account approval, tiered pricing tables, recurring Stripe subscriptions, and Xero invoice sync.'
                : 'Paste new scope items, phase 2 requirements, change requests, or instructions for what milestones and checklists to add…'
            }
          />
        </label>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginTop: 16,
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <span style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
            You will be able to review, edit, or uncheck any generated section or item before saving.
          </span>
          <button type="submit" className="btn btn-primary" disabled={generating}>
            {generating ? (
              <>
                <Loader2 size={16} className="spin-icon" />
                <span>Structuring with Gemini…</span>
              </>
            ) : preview ? (
              <>
                <RefreshCw size={15} />
                <span>Regenerate preview</span>
              </>
            ) : (
              <>
                <Sparkles size={15} />
                <span>Generate milestones &amp; checklists</span>
              </>
            )}
          </button>
        </div>
      </form>

      {/* INTERACTIVE EDITABLE PREVIEW */}
      {preview && (
        <div className="ai-preview-wrap">
          <div className="editor-card">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 12,
                marginBottom: mode === 'create' ? 18 : 6,
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <h2 style={{ margin: 0 }}>Review &amp; customize generated plan</h2>
                  <span className="role-badge is-owner">{preview.modelUsed}</span>
                </div>
                <p className="editor-card-sub" style={{ margin: '4px 0 0' }}>
                  <strong>{activeSectionCount}</strong> milestone section
                  {activeSectionCount === 1 ? '' : 's'} and <strong>{selectedTaskCount}</strong>{' '}
                  checklist item{selectedTaskCount === 1 ? '' : 's'} selected. Edit any heading or wording inline before saving.
                </p>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => toggleAllTasks(true)}
                >
                  Select all
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => toggleAllTasks(false)}
                >
                  Deselect all
                </button>
              </div>
            </div>

            {mode === 'create' && (
              <>
                <div className="logo-upload-row" style={{ marginTop: 14 }}>
                  <div className="logo-preview-well">
                    {newLogoPreview ? (
                      <img src={newLogoPreview} alt="Client logo preview" />
                    ) : (
                      <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>Optional logo</span>
                    )}
                  </div>
                  <div style={{ flex: 1, minWidth: 180 }}>
                    <strong style={{ display: 'block', fontSize: 13.5 }}>
                      Client logo (optional)
                    </strong>
                    <span style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                      Upload now or add later in Details &amp; Logo.
                    </span>
                  </div>
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    hidden
                    onChange={e => {
                      const f = e.target.files?.[0];
                      if (f) {
                        setNewLogoFile(f);
                        setNewLogoPreview(URL.createObjectURL(f));
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => logoInputRef.current?.click()}
                  >
                    <Upload size={14} />
                    <span>{newLogoPreview ? 'Change logo' : 'Upload logo'}</span>
                  </button>
                </div>

                <div className="form-grid-2">
                  <label className="field">
                    <span>Project name *</span>
                    <input
                      type="text"
                      value={preview.projectName}
                      onChange={e =>
                        setPreview(prev => ({ ...prev, projectName: e.target.value }))
                      }
                    />
                  </label>
                  <label className="field">
                    <span>Business / Client name</span>
                    <input
                      type="text"
                      value={preview.businessName}
                      onChange={e =>
                        setPreview(prev => ({ ...prev, businessName: e.target.value }))
                      }
                    />
                  </label>
                  <label className="field">
                    <span>Primary client email (optional)</span>
                    <input
                      type="email"
                      value={newProjectEmail}
                      onChange={e => setNewProjectEmail(e.target.value)}
                      placeholder="client@business.com"
                    />
                  </label>
                  <label className="field">
                    <span>Accent color</span>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <input
                        type="color"
                        value={preview.accentColor}
                        onChange={e =>
                          setPreview(prev => ({ ...prev, accentColor: e.target.value }))
                        }
                        style={{ width: 46, height: 38, padding: 3 }}
                      />
                      <input
                        type="text"
                        value={preview.accentColor}
                        onChange={e =>
                          setPreview(prev => ({ ...prev, accentColor: e.target.value }))
                        }
                        style={{ flex: 1 }}
                      />
                    </div>
                  </label>
                </div>

                <label className="field" style={{ marginTop: 12 }}>
                  <span>Executive overview</span>
                  <textarea
                    rows={2}
                    value={preview.intro}
                    onChange={e => setPreview(prev => ({ ...prev, intro: e.target.value }))}
                  />
                </label>
              </>
            )}

            {mode === 'edit' && preview.intro && (
              <div style={{ marginTop: 12 }}>
                <label className="inline-check">
                  <input
                    type="checkbox"
                    checked={updateExistingIntro}
                    onChange={e => setUpdateExistingIntro(e.target.checked)}
                  />
                  <span>Also update project overview text with AI summary</span>
                </label>
              </div>
            )}
          </div>

          {/* Generated Milestone Sections */}
          {preview.sections.map(sec => (
            <div className="editor-card ai-sec-card" key={sec.uid}>
              <div className="ai-sec-top">
                <label className="field" style={{ flex: '0 1 220px' }}>
                  <span>Milestone workstream</span>
                  <input
                    type="text"
                    value={sec.group}
                    onChange={e => updateSection(sec.uid, { group: e.target.value })}
                    placeholder="e.g. Core Platform"
                  />
                </label>

                <label className="field" style={{ flex: 1, minWidth: 220 }}>
                  <span>Section heading</span>
                  <input
                    type="text"
                    value={sec.name}
                    onChange={e => updateSection(sec.uid, { name: e.target.value })}
                    placeholder="Section heading"
                  />
                </label>

                {mode === 'edit' && preview.existingSections?.length > 0 && (
                  <label className="field" style={{ flex: '0 1 250px' }}>
                    <span>Destination</span>
                    <select
                      value={sec.targetSectionId}
                      onChange={e =>
                        updateSection(sec.uid, {
                          targetSectionId:
                            e.target.value === 'new' ? 'new' : Number(e.target.value),
                        })
                      }
                    >
                      <option value="new">+ Create as new section</option>
                      {preview.existingSections.map(ex => (
                        <option key={ex.id} value={ex.id}>
                          Append to: {ex.name} ({ex.group})
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <button
                  type="button"
                  className="btn-icon btn-danger-ghost"
                  style={{ marginTop: 20 }}
                  onClick={() => removeSection(sec.uid)}
                  title="Remove section"
                >
                  <Trash2 size={15} />
                </button>
              </div>

              <input
                type="text"
                className="note-input"
                style={{ width: '100%', marginTop: 10, marginBottom: 14 }}
                value={sec.intro}
                onChange={e => updateSection(sec.uid, { intro: e.target.value })}
                placeholder="Optional 1-line intro for this section…"
              />

              <div className="ai-task-stack">
                {sec.tasks.map(t => (
                  <div
                    className={`ai-task-edit-row ${t.included ? '' : 'is-excluded'}`}
                    key={t.uid}
                  >
                    <label className="check-box" style={{ marginTop: 7 }}>
                      <input
                        type="checkbox"
                        checked={t.included}
                        onChange={e => updateTask(sec.uid, t.uid, { included: e.target.checked })}
                      />
                      <span className="check-visual">
                        <Check size={13} strokeWidth={2.5} />
                      </span>
                    </label>

                    <div className="ai-task-fields">
                      <div className="ai-task-title-line">
                        <input
                          type="text"
                          value={t.title}
                          onChange={e => updateTask(sec.uid, t.uid, { title: e.target.value })}
                          placeholder="Checklist item title…"
                        />
                        <span className={`status-select-wrap is-${t.status}`}>
                          <select
                            className="status-select"
                            value={t.status}
                            onChange={e => updateTask(sec.uid, t.uid, { status: e.target.value })}
                          >
                            <option value="open">Not started</option>
                            <option value="active">In progress</option>
                            <option value="done">Completed</option>
                          </select>
                        </span>
                        <button
                          type="button"
                          className="btn-icon-sm btn-danger-ghost"
                          onClick={() => removeTaskFromSection(sec.uid, t.uid)}
                          title="Remove item"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                      <textarea
                        rows={2}
                        value={t.detail}
                        onChange={e => updateTask(sec.uid, t.uid, { detail: e.target.value })}
                        placeholder="Implementation detail / acceptance criteria…"
                      />
                    </div>
                  </div>
                ))}
              </div>

              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ marginTop: 10 }}
                onClick={() => addTaskToSection(sec.uid)}
              >
                <Plus size={14} />
                <span>Add item to section</span>
              </button>
            </div>
          ))}

          {/* Commit footer bar */}
          <div className="ai-commit-bar">
            <button type="button" className="btn btn-ghost" onClick={addBlankSection}>
              <Plus size={15} />
              <span>Add another section</span>
            </button>

            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setPreview(null)}
                disabled={committing}
              >
                Discard preview
              </button>
              <button
                type="button"
                className="btn btn-primary btn-lg"
                disabled={committing || selectedTaskCount === 0}
                onClick={handleCommit}
              >
                {committing ? (
                  <>
                    <Loader2 size={16} className="spin-icon" />
                    <span>Saving to PostgreSQL…</span>
                  </>
                ) : mode === 'create' ? (
                  <>
                    <Check size={16} />
                    <span>
                      Create project ({activeSectionCount} sections · {selectedTaskCount} items)
                    </span>
                  </>
                ) : (
                  <>
                    <Check size={16} />
                    <span>
                      Add {selectedTaskCount} item{selectedTaskCount === 1 ? '' : 's'} to project
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
