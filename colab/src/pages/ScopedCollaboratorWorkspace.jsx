import ProjectFilesView from '../components/ProjectFilesView.jsx';
import ThemeSwitcher from '../components/ThemeSwitcher.jsx';
import WorkspaceNav from '../components/WorkspaceNav.jsx';
import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest, STATUS_LABELS } from '../lib/api.js';

function Avatar({user}) {
  return user.avatar ? <img className="scope-avatar" src={user.avatar} alt="" /> : <span className="scope-avatar scope-initial">{user.displayName.slice(0,2).toUpperCase()}</span>;
}

export function ProfileDialog({user,onClose,onUpdate,onLogout}) {
  const [displayName,setName]=useState(user.displayName);
  const [avatar,setAvatar]=useState(user.avatar || '');
  const [currentPassword,setCurrent]=useState('');
  const [newPassword,setNew]=useState('');
  const [confirmation,setConfirmation]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [saved,setSaved]=useState('');
  async function run(fn) {
    setBusy(true);setError('');setSaved('');
    try { await fn(); } catch(e) {setError(e.message);} finally {setBusy(false);}
  }
  return <div className="scope-overlay" onClick={e=>{if(e.target===e.currentTarget&&!busy)onClose()}}>
    <section role="dialog" aria-modal="true" aria-label="My profile" className="scope-dialog">
      <div className="scope-row"><h2>My profile</h2><button className="btn btn-ghost" disabled={busy} onClick={onClose}>Close</button></div>
      {error&&<p role="alert" className="scope-error">{error}</p>}{saved&&<p role="status">{saved}</p>}
      <form className="scope-form" onSubmit={e=>{e.preventDefault();void run(async()=>{const r=await apiRequest('/api/profile',{method:'PATCH',body:{displayName,avatar}});onUpdate(r.user);setSaved('Profile saved.');});}}>
        <Avatar user={{...user,displayName,avatar}}/>
        <label>Display name<input className="scope-input" value={displayName} required maxLength={80} onChange={e=>setName(e.target.value)}/></label>
        <label>Profile picture<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={e=>{const f=e.target.files?.[0];if(!f)return; if(f.size>250*1024){setError('Select an image under 250 KB.');return;} const reader=new FileReader();reader.onload=()=>{setAvatar(String(reader.result));setError('');};reader.onerror=()=>setError('Unable to read image.');reader.readAsDataURL(f);}}/></label>
        {avatar&&<button type="button" className="btn btn-ghost" onClick={()=>setAvatar('')}>Remove photo</button>}
        <button className="btn btn-primary" disabled={busy}>Save profile</button>
      </form>
      <hr/>
      <form className="scope-form" onSubmit={e=>{e.preventDefault();if(newPassword!==confirmation){setError('Passwords do not match.');return;}void run(async()=>{await apiRequest('/api/profile/password',{method:'POST',body:{currentPassword,newPassword}});await onLogout();});}}>
        <h3>Change password</h3>
        <label>Current password<input required className="scope-input" type="password" autoComplete="current-password" value={currentPassword} onChange={e=>setCurrent(e.target.value)}/></label>
        <label>New password (12+ characters)<input required minLength={12} maxLength={128} className="scope-input" type="password" autoComplete="new-password" value={newPassword} onChange={e=>setNew(e.target.value)}/></label>
        <label>Confirm password<input required className="scope-input" type="password" autoComplete="new-password" value={confirmation} onChange={e=>setConfirmation(e.target.value)}/></label>
        <button className="btn btn-primary" disabled={busy}>Change password and sign in again</button>
      </form>
    </section>
  </div>;
}

function Milestone({task,items,events,mutate,busy}) {
  const [newItem,setNewItem]=useState('');
  const [editing,setEditing]=useState(false);
  const [title,setTitle]=useState(task.title);
  const [detail,setDetail]=useState(task.detail);
  const [editItem,setEditItem]=useState(null);
  const [itemTitle,setItemTitle]=useState('');
  return <article className="scope-task">
    <div className="scope-row"><div><h3>{task.title}</h3><small>{task.assignment === 'Team' ? 'Team-assigned' : 'Individually assigned'} · Shared with project owner</small></div><select aria-label={'Status of '+task.title} className="scope-input" disabled={busy} value={task.status} onChange={e=>mutate('/status','POST',{taskId:task.id,status:e.target.value})}>{Object.entries(STATUS_LABELS).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></div>
    {task.detail&&<p>{task.detail}</p>}
    <div className="scope-actions"><button className="btn btn-ghost" disabled={busy} onClick={()=>{setTitle(task.title);setDetail(task.detail);setEditing(!editing)}}>Edit milestone</button><button className="btn btn-ghost" disabled={busy} onClick={()=>{if(confirm('Remove this milestone and its checklist?'))mutate('/milestones/'+task.id,'DELETE')}}>Remove milestone</button></div>
    {editing&&<form className="scope-form" onSubmit={async e=>{e.preventDefault();if(await mutate('/milestones/'+task.id,'PATCH',{title,detail}))setEditing(false);}}><input className="scope-input" required maxLength={200} value={title} onChange={e=>setTitle(e.target.value)}/><textarea className="scope-input" maxLength={2000} value={detail} onChange={e=>setDetail(e.target.value)}/><button className="btn btn-primary" disabled={busy}>Save changes</button></form>}
    <h4>Checklist · {items.filter(i=>i.done).length}/{items.length}</h4>
    {items.map(item=><div key={item.id} className="scope-row scope-check">
      {editItem===item.id ? <form className="scope-actions" onSubmit={async e=>{e.preventDefault();if(await mutate('/subtasks/'+item.id,'PATCH',{title:itemTitle}))setEditItem(null);}}><input className="scope-input" required maxLength={240} value={itemTitle} onChange={e=>setItemTitle(e.target.value)}/><button className="btn btn-primary" disabled={busy}>Save</button></form> : <label className="scope-check-label"><input type="checkbox" checked={item.done} disabled={busy} onChange={e=>mutate('/subtasks/'+item.id,'PATCH',{done:e.target.checked})}/><span>{item.title}</span></label>}
      <div className="scope-actions"><button className="btn btn-ghost" disabled={busy} onClick={()=>{setEditItem(item.id);setItemTitle(item.title);}}>Edit</button><button className="btn btn-ghost" disabled={busy} onClick={()=>{if(confirm('Remove this checklist item?'))mutate('/subtasks/'+item.id,'DELETE')}}>Remove</button></div>
    </div>)}
    <form className="scope-actions" onSubmit={async e=>{e.preventDefault();if(await mutate('/subtasks','POST',{taskId:task.id,title:newItem}))setNewItem('');}}><input className="scope-input" placeholder="New checklist item" required maxLength={240} value={newItem} onChange={e=>setNewItem(e.target.value)}/><button className="btn btn-primary" disabled={busy}>Add</button></form>
    {events.length>0&&<details><summary>Activity ({events.length})</summary><ul>{events.map(ev=><li key={ev.id}><strong>{ev.author}</strong> · {ev.body} <small>{new Date(ev.date).toLocaleString()}</small></li>)}</ul></details>}
  </article>;
}

function Workstream({section,state,mutate,busy,filter}) {
  const [title,setTitle]=useState('');
  const tasks=section.tasks.filter(t=>filter==='All'||filter===t.assignment);
  if(filter!=='All'&&!tasks.length)return null;
  return <section className="scope-stream"><div className="scope-row"><div><small>{section.group}</small><h2>{section.name}</h2><p>{section.intro}</p></div><strong>{tasks.filter(t=>t.status==='done').length}/{tasks.length} completed</strong></div>
    {tasks.map(task=><Milestone key={task.id} task={task} items={state.subtasks.filter(i=>i.taskId===task.id)} events={state.activity.filter(a=>a.taskId===task.id)} mutate={mutate} busy={busy}/>)}
    {section.canEdit&&<form className="scope-actions" onSubmit={async e=>{e.preventDefault();if(await mutate('/milestones','POST',{sectionId:section.id,title}))setTitle('');}}><input className="scope-input" placeholder="New milestone" required maxLength={200} value={title} onChange={e=>setTitle(e.target.value)}/><button className="btn btn-primary" disabled={busy}>Add milestone</button></form>}
  </section>;
}

export default function ScopedCollaboratorWorkspace({slug,user,onLogout,onProfile,notify,onViewAllProjects}) {
  const [state,setState]=useState(null);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [filter,setFilter]=useState('All');
  const [showFiles, setShowFiles] = useState(false);
  const base='/api/projects/'+encodeURIComponent(slug);
  const load=useCallback(async()=>{try{const data=await apiRequest(base+'/state');setState(data);setError('');}catch(e){setError(e.message);if(e.status===401||e.status===403)setState(null);}},[base]);
  useEffect(()=>{void load();const timer=setInterval(()=>{if(!document.hidden)void load()},15000);return()=>clearInterval(timer);},[load]);
  async function mutate(path,method,body) {
    setBusy(true);setError('');
    try {await apiRequest(base+path,{method,body});await load();return true;}
    catch(e){setError(e.message);notify(e.message,true);await load();return false;}finally{setBusy(false);}
  }
  const tasks=state?.sections.flatMap(s=>s.tasks)||[];
  const done=tasks.filter(t=>t.status==='done').length;
  return <>
    <header className="topbar">
      <div className="topbar-inner">
        <img src="/brand/colab-logo.png" alt="Colab" className="brand-logo" />
        <div className="topbar-meta">
          <ThemeSwitcher />
          <button className="identity-btn" onClick={onProfile}><Avatar user={user}/><span className="identity-name">{user.displayName}</span></button>
          <button className="btn btn-ghost btn-sm" onClick={onLogout}>Sign out</button>
        </div>
      </div>
    </header>
    <div className="workx-body">
      <WorkspaceNav onViewAllProjects={onViewAllProjects} onProfile={onProfile}>
        <div className="scope-actions">
          <button type="button" className="workx-link" aria-pressed={!showFiles} onClick={() => setShowFiles(false)}>Workstreams</button>
          <button type="button" className="workx-link" aria-pressed={showFiles} onClick={() => setShowFiles(true)}>Files &amp; links</button>
        </div>
      </WorkspaceNav>
      <main className="workspace scope-workspace">
    {error&&<p role="alert" className="scope-error">{error}</p>}
    {!state?<p>{error?'Access unavailable.':'Loading your workstreams…'}</p>:<>
      <div className="scope-row"><div><h1>{state.project.name}</h1><p>Project owner: {state.project.ownerName}</p></div><button className="btn btn-ghost" disabled={busy} onClick={load}>Refresh</button></div>
      {showFiles ? (
        <ProjectFilesView
          slug={slug}
          projectName={state.project.name}
          files={state.files}
          folders={state.folders}
          role="collaborator"
          canUpload={state.project.clientUpload}
          onRefresh={load}
          notify={notify}
        />
      ) : <>
      <div className="scope-summary"><h2>My assigned milestones</h2><span>{done} of {tasks.length} completed</span><progress max={Math.max(1,tasks.length)} value={done}/><div className="scope-actions">{[['All','All assigned'],['Individual','My tasks'],['Team','My team']].map(([v,l])=><button key={v} className={'btn '+(filter===v?'btn-primary':'btn-ghost')} onClick={()=>setFilter(v)}>{l}</button>)}</div></div>
      {!state.sections.length&&<p>No workstreams have been assigned to you yet.</p>}
      {state.sections.map(section=><Workstream key={section.id} section={section} state={state} filter={filter} mutate={mutate} busy={busy}/>)}
      </>}
    </>}
      </main>
    </div>
  </>;
}
