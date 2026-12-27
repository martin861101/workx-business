import React, { useState } from 'react'
import { UserPlus, X } from 'lucide-react'
import { api } from '../../api/client'
import type { ColabAccess } from '../../types'

export type Team = { id: string; name: string; memberIds: number[] }
export type Collaborator = { id: number; username: string; displayName: string; email: string; active: boolean; collaborator: boolean; avatar?: string }
export type TeamData = { teams: Team[]; users: Collaborator[]; ownerName: string }
export type Assignment = { type: 'section' | 'task'; id: number; name: string; access: ColabAccess | null; inherited?: ColabAccess }
const emptyAccess: ColabAccess = { clientVisible: false, memberIds: [], teamIds: [] }
const field = 'w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent p-2 text-sm'
const btn = 'rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-sm font-semibold cursor-pointer'
const primary = 'rounded-lg bg-brand text-white px-3 py-2 text-sm font-semibold cursor-pointer disabled:opacity-50'

export function assignedPeople(access: ColabAccess | null | undefined, data: TeamData | null) {
  const ids = new Set([...(access?.memberIds || []), ...(data?.teams || []).filter(t => access?.teamIds.includes(t.id)).flatMap(t => t.memberIds)])
  return (data?.users || []).filter(u => u.active && u.collaborator && ids.has(u.id))
}

export function AssignmentButton({ access, data, onClick }: { access: ColabAccess | null | undefined; data: TeamData | null; onClick: () => void }) {
  const people = assignedPeople(access, data)
  const label = access?.clientVisible ? (people.length ? 'Shared + client' : 'Client-visible') : people.length ? 'Shared with team' : 'Internal'
  return <button type="button" title={people.map(u => u.displayName).join(', ') || label} onClick={onClick}
    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1 text-xs text-slate-500 hover:text-brand cursor-pointer">
    <span className="flex -space-x-2">{people.slice(0,4).map(u => <span key={u.id} className="w-6 h-6 rounded-full border-2 border-white dark:border-slate-800 bg-slate-200 dark:bg-slate-700 inline-flex items-center justify-center overflow-hidden text-[9px] font-bold" title={u.displayName}>{u.avatar ? <img className="w-full h-full object-cover" src={u.avatar} alt={u.displayName}/> : u.displayName.slice(0,2).toUpperCase()}</span>)}</span>
    <span className="hidden sm:inline">{label}</span><UserPlus className="w-4 h-4" aria-hidden="true"/><span className="sr-only">Team +</span>
  </button>
}

export function ColabTeamControl({ slug, data, target, close, refresh }: { slug: string; data: TeamData; target: Assignment | null; close: () => void; refresh: () => Promise<void> }) {
  const [access, setAccess] = useState<ColabAccess>(target?.access || target?.inherited || emptyAccess)
  const [inherit, setInherit] = useState(target?.type === 'task' && target.access === null)
  const [ownerName, setOwnerName] = useState(data.ownerName)
  const [teamId, setTeamId] = useState('')
  const [teamName, setTeamName] = useState('')
  const [memberIds, setMemberIds] = useState<number[]>([])
  const [username, setUsername] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [email, setEmail] = useState('')
  const [invite, setInvite] = useState('')
  const [inviteStatus, setInviteStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const base = `/colab/projects/${encodeURIComponent(slug)}`
  const people = data.users.filter(u => u.collaborator && u.active)
  const linkedClients = data.users.filter(u => !u.collaborator && u.active)
  const toggle = <T,>(arr: T[], value: T) => arr.includes(value) ? arr.filter(x => x !== value) : [...arr, value]
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError('')
    try { await fn(); await refresh() } catch (e: any) { setError(e?.response?.data?.message || e.message || 'Unable to save changes.') }
    finally { setBusy(false) }
  }
  const save = (body: object) => run(async () => { await api.put(base+'/collaboration',body) })
  const saveAssignment = (target: Assignment) => {
    const convertClientUserIds = inherit ? [] : linkedClients.filter(u => access.memberIds.includes(u.id)).map(u => u.id)
    void save({
      assignment: { type: target.type, id: target.id, access: inherit ? null : access },
      ...(convertClientUserIds.length > 0 && { convertClientUserIds }),
    })
  }
  const saveTeam = () => {
    const id = teamId || ('team-' + crypto.randomUUID())
    const newTeam = {id,name:teamName.trim(),memberIds}
    const teams = data.teams.filter(t=>t.id!==id).concat(newTeam)
    void save({teams}); setTeamId(''); setTeamName(''); setMemberIds([])
  }
  return <div className="fixed inset-0 z-[70] bg-slate-950/60 flex items-center justify-center p-3" onClick={e=>{if(e.target===e.currentTarget&&!busy)close()}}>
    <section role="dialog" aria-modal="true" aria-label={target ? 'Assign workstream or milestone' : 'Project teams'} className="w-full max-w-lg max-h-[90vh] overflow-auto bg-white dark:bg-slate-900 rounded-2xl shadow-xl p-5 space-y-4">
      <div className="flex justify-between items-start gap-3"><div><h2 className="font-bold text-lg">{target ? 'Team + · '+target.name : 'Project teams & access'}</h2><p className="text-xs text-slate-500">Only selected external collaborators can manage these milestones.</p></div><button type="button" onClick={close} disabled={busy} title="Close"><X className="w-5 h-5"/></button></div>
      {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
      {target ? <>
        {target.type==='task' && <label className="flex gap-2 text-sm"><input type="checkbox" checked={inherit} onChange={e=>setInherit(e.target.checked)}/> Inherit access from workstream</label>}
        {!inherit && <div className="space-y-3">
          <label className="flex gap-2 text-sm"><input type="checkbox" checked={access.clientVisible} onChange={e=>setAccess({...access,clientVisible:e.target.checked})}/> Show progress to end client (read-only)</label>
          <h3 className="font-semibold text-sm">Assign teams</h3>
          {data.teams.length===0 && <p className="text-xs text-slate-500">Create a team from Project teams first.</p>}
          {data.teams.map(t=><label key={t.id} className="flex gap-2 text-sm"><input type="checkbox" checked={access.teamIds.includes(t.id)} onChange={()=>setAccess({...access,teamIds:toggle(access.teamIds,t.id)})}/>{t.name} ({t.memberIds.length})</label>)}
          <h3 className="font-semibold text-sm">Assign individuals</h3>
          {people.length === 0 && linkedClients.length === 0 && <p className="text-xs text-slate-500">Invite a collaborator or link a client to this project.</p>}
          {people.concat(linkedClients).map(u => (
            <label key={u.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" disabled={busy} checked={access.memberIds.includes(u.id)} onChange={() => setAccess({...access, memberIds: toggle(access.memberIds, u.id)})}/>
              {u.displayName}
              {!u.collaborator && <span className="text-xs text-slate-500">@{u.username} · Convert linked client</span>}
            </label>
          ))}
          {linkedClients.length > 0 && <p className="text-xs text-slate-500">Selected clients become collaborators when you save. They keep their login and see only their assigned work on this project.</p>}
        </div>}
        <button type="button" disabled={busy} className={primary} onClick={() => saveAssignment(target)}>Save access</button>
        <p className="text-xs text-slate-500">The project owner retains access. Milestones can override their workstream's access; shared progress uses the same checklist.</p>
      </> : <>
        <label className="block text-sm font-semibold">Project owner name<input className={field} value={ownerName} maxLength={60} onChange={e=>setOwnerName(e.target.value)}/></label>
        <button className={btn} disabled={busy || !ownerName.trim()} onClick={()=>void save({ownerName})}>Save owner name</button>
        {linkedClients.length > 0 && (
          <div className="border-t border-slate-200 dark:border-slate-700 pt-3 space-y-2">
            <h3 className="font-semibold">Linked clients</h3>
            <p className="text-xs text-slate-500">Collaborators keep their login and see only their assigned work on this project.</p>
            {linkedClients.map(u => (
              <div key={u.id} className="flex items-center gap-2 text-sm">
                <span className="flex-1">{u.displayName} <span className="text-xs text-slate-500">@{u.username}</span></span>
                <button type="button" className={btn} disabled={busy} onClick={() => void save({ convertClientUserIds: [u.id] })}>Make collaborator</button>
              </div>
            ))}
          </div>
        )}
        <div className="border-t border-slate-200 dark:border-slate-700 pt-3 space-y-2">
          <h3 className="font-semibold">External collaborators</h3>
          {data.users.filter(u=>u.collaborator).map(u=><div key={u.id} className="flex items-center gap-2 text-sm"><span className="flex-1">{u.displayName} <span className="text-xs text-slate-500">@{u.username} · {u.active?'Active':'Revoked'}</span></span>{u.active&&<button disabled={busy} className="text-rose-600 text-xs" onClick={()=>{if(confirm('Revoke access for '+u.displayName+'?'))void save({revokeUserId:u.id})}}>Revoke</button>}</div>)}
          <form className="space-y-2" onSubmit={e=>{e.preventDefault();void run(async()=>{const r=await api.post(base+'/invites',{recipientEmail:email,sendEmail:true,users:[{username,displayName,collaborator:true}]});setInvite(r.data.inviteUrl || r.data.portalUrl || '');setInviteStatus(r.data.linkedExistingOnly ? (r.data.emailSent?'Existing collaborator linked and notified.':'Existing collaborator linked. Share the portal URL if needed.') : (r.data.emailSent?'Invitation emailed.':'Email not sent — copy the one-time invitation link.'));setUsername('');setDisplayName('');setEmail('')})}}>
            <input required placeholder="Collaborator name" className={field} value={displayName} onChange={e=>setDisplayName(e.target.value)}/>
            <input required placeholder="Username" className={field} value={username} onChange={e=>setUsername(e.target.value)}/>
            <input required type="email" placeholder="Email address" className={field} value={email} onChange={e=>setEmail(e.target.value)}/>
            <button disabled={busy} className={primary}>Invite collaborator</button>
          </form>
          {invite && <div className="space-y-1"><p className="text-xs">{inviteStatus}</p><input readOnly className={field} value={invite} onFocus={e=>e.target.select()}/><button className={btn} onClick={()=>void navigator.clipboard.writeText(invite).catch(()=>setError('Select and copy the invitation link manually.'))}>Copy link</button></div>}
        </div>
        <div className="border-t border-slate-200 dark:border-slate-700 pt-3 space-y-2">
          <h3 className="font-semibold">Teams</h3>
          {data.teams.map(t=><div key={t.id} className="flex items-center gap-2 text-sm"><span className="flex-1">{t.name} ({t.memberIds.length})</span><button className={btn} onClick={()=>{setTeamId(t.id);setTeamName(t.name);setMemberIds(t.memberIds)}}>Edit</button><button disabled={busy} className="text-rose-600 text-xs" onClick={()=>{if(confirm('Remove this team and its grants?'))void save({teams:data.teams.filter(x=>x.id!==t.id)})}}>Remove</button></div>)}
          <input className={field} placeholder="Team name" value={teamName} onChange={e=>setTeamName(e.target.value)}/>
          {people.map(u=><label key={u.id} className="flex gap-2 text-sm"><input type="checkbox" checked={memberIds.includes(u.id)} onChange={()=>setMemberIds(toggle(memberIds,u.id))}/>{u.displayName}</label>)}
          <button className={primary} disabled={busy || !teamName.trim()} onClick={saveTeam}>{teamId?'Update team':'Create team'}</button>
        </div>
      </>}
    </section>
  </div>
}
