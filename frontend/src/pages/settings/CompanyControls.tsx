import React, { useEffect, useState } from 'react'
import { api } from '../../api/client'
import { Button, Card, Input, Select } from '../../components/ui/Primitives'
import { useToast } from '../../context/ToastContext'
import { useAuth } from '../../context/AuthContext'

type Panel = 'colabKeys' | 'banking' | 'paystack' | 'storage' | 'access'

export function CompanyControls({panel}:{panel:Panel}) {
  const toast=useToast()
  const {refreshBootstrap, companySettings}=useAuth()
  const [info,setInfo]=useState<any>({})
  const [form,setForm]=useState<any>({})
  const [target,setTarget]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const accessPath=`/colab/projects/${encodeURIComponent(target)}/access`

  async function load() {
    if (panel==='banking') {
      const {data}=await api.get('/banking')
      setInfo(data)
      setForm(target?{}:data.details)
    } else if (panel==='colabKeys') {
      const {data}=await api.get('/colab/integrations')
      setInfo(data)
      setForm(data)
    } else if (panel==='storage') {
      const {data}=await api.get('/colab/storage')
      setInfo(data)
      setForm({account:data.account,bucket:data.bucket})
    } else if (panel==='access') {
      const [projects,staff]=await Promise.all([api.get('/colab/projects'),api.get('/users')])
      setInfo({projects:projects.data.data,staff:staff.data.data.filter((u:any)=>u.role==='project')})
      setForm(target?(await api.get(accessPath)).data:{})
    } else {
      const [keys,reviews]=await Promise.all([api.get('/credentials'),api.get('/payment-reviews')])
      setInfo({key:keys.data.data.find((k:any)=>k.name==='paystack'),enabled:keys.data.checkoutEnabled,reviews:reviews.data.data})
      setForm({})
    }
  }

  async function run(fn:()=>Promise<unknown>,message?:string) {
    setError('')
    setBusy(true)
    try {
      await fn()
      if (message) {
        toast.success(message)
        await load()
      }
    } catch (err:any) {
      setError(err.response?.data?.message||'Request failed. Check the connection and permissions.')
    } finally { setBusy(false) }
  }
  useEffect(()=>{void run(load)},[target])
  function field(key:string,label:string,secret=false) {
    return <Input key={key} label={label} value={form[key]||''} type={secret?'password':'text'}
      autoComplete={secret?'new-password':'off'} onChange={e=>setForm({...form,[key]:e.target.value})}/>
  }
  function check(label:string,checked:boolean,onChange:(v:boolean)=>void) {
    return <label key={label} className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-200 cursor-pointer">
      <input type="checkbox" checked={checked} onChange={e=>onChange(e.target.checked)} className="w-4 h-4 rounded border-slate-300 dark:border-slate-600"/>{label}</label>
  }
  function status(configured:boolean,date?:string) {
    return <p className="text-xs font-medium text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2">
      <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
        configured
          ? 'bg-emerald-50/90 text-emerald-700 border-emerald-200/90 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/80'
          : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
      }`}>
        {configured?'Configured':'No credentials saved'}
      </span>
      {date&&<span className="tabular-nums">Updated {new Date(date).toLocaleString()}</span>}
    </p>
  }
  return <Card className="p-5 sm:p-6">
    {error&&<div role="alert" className="mb-4 rounded-xl border border-rose-200 dark:border-rose-800/80 bg-rose-50/85 dark:bg-rose-950/40 px-4 py-3 text-sm font-medium text-rose-700 dark:text-rose-300">{error}</div>}
    <fieldset className="space-y-4" disabled={busy}>
      {panel==='banking'&&<>
        <h2 className="text-base font-bold text-slate-900 dark:text-white">Banking details</h2>
        <Select label="Apply to" value={target} onChange={e=>setTarget(e.target.value)}>
          <option value="">Drafts and future invoices</option>
          {info.legacy?.map((i:any)=><option value={i.id} key={i.id}>Review issued invoice {i.invoice_number}</option>)}
        </Select>
        {target&&<p className="rounded-xl border border-amber-200/80 dark:border-amber-800/70 bg-amber-50/75 dark:bg-amber-950/30 px-3.5 py-2.5 text-xs sm:text-sm text-amber-800 dark:text-amber-200">Enter only the original instructions verified against the issued copy. This confirmation is permanent.</p>}
        <div className="grid gap-4 md:grid-cols-2">{Object.entries(info.fields||{}).map(([k,v])=>field(k,String(v)))}</div>
        <Button onClick={()=>{
          if (target&&!confirm('Confirm the original details for this issued invoice?')) return
          void run(async()=>{
            await api.put('/banking'+(target?'/'+target:''),{...form,confirmed:!!target})
            if (target) setTarget('')
            else await refreshBootstrap()
          },'Banking details saved')
        }}>{target?'Confirm original details':'Save banking details'}</Button>
      </>}
      {panel==='paystack'&&<>
        <h2 className="text-base font-bold text-slate-900 dark:text-white">Paystack</h2>
        {status(!!info.key,info.key?.updated_at)}
        <div className="space-y-1.5 rounded-xl border border-slate-200/75 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3.5">
          {check('Show the Pay now button on invoices', (companySettings.paystack_invoice_button ?? 'YES') === 'YES',
            enabled => void run(async () => {
              await api.post('/company/settings', { settings: { paystack_invoice_button: enabled ? 'YES' : 'NO' } })
              await refreshBootstrap()
              toast.success(enabled ? 'Pay now button enabled' : 'Pay now button disabled')
            }))}
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
            {!info.key ? 'Save a Paystack key to accept payments.' :
              !info.enabled ? 'Online checkout is paused for this installation.' :
              companySettings.paystack_invoice_button === 'NO' ? 'Online payments are off for this company, including previously shared links.' :
              'Draft PDFs show the button. Customers can pay once you issue the invoice.'}
          </p>
        </div>
        {field('value','Secret key',true)}
        <div className="flex gap-2 flex-wrap">
          <Button disabled={!form.value} onClick={()=>run(async()=>{await api.put('/credentials/paystack',form); await refreshBootstrap()},'Key saved')}>Save key</Button>
          <Button variant="outline" onClick={()=>run(()=>api.post('/credentials/paystack/test'),'Connected')}>Test connection</Button>
          <Button variant="outline" onClick={()=>confirm('Remove this key?')&&run(async()=>{await api.delete('/credentials/paystack'); await refreshBootstrap()},'Key removed')}>Remove</Button>
        </div>
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Payment review</h3>
          <Button variant="outline" onClick={()=>run(async()=>{
            let page=1
            let pages=1
            do {
              pages=(await api.post('/payment-reviews',{page})).data.pages
              page++
            } while (page<=pages)
          },'Provider history compared')}>Compare Paystack history</Button>
          {info.reviews?.map((r:any,i:number)=><p key={i} className="break-all text-xs sm:text-sm p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/75 dark:border-slate-700/70"><span className="font-mono font-semibold">{r.reference}</span> · {r.reason}
            {!r.reason.startsWith('Check rates')&&<button type="button" className="ml-2 font-semibold text-brand hover:underline cursor-pointer" onClick={()=>{
              const note=prompt('Record the outcome and any approved correction')
              if (note?.trim()) void run(()=>api.post('/payment-reviews/resolve',{...r,note}),'Review recorded')
            }}>Record outcome</button>}</p>)}
        </div>
      </>}
      {panel==='colabKeys'&&<>
        <h2 className="text-base font-bold text-slate-900 dark:text-white">Colab invite email</h2>
        {status(info.hasPassword,info.updated_at)}
        <div className="grid gap-4 md:grid-cols-2">
          {field('host','SMTP host')}{field('port','Port')}{field('username','Username')}{field('from','From')}
          {field('password','SMTP password',true)}
        </div>
        {check('Remove saved password',!!form.removePassword,removePassword=>setForm({...form,removePassword}))}
        <h2 className="text-base font-bold text-slate-900 dark:text-white pt-3 border-t border-slate-100 dark:border-slate-800">Gemini</h2>
        {status(info.hasGemini,info.updated_at)}
        {field('gemini','API key',true)}
        {check('Remove saved key',!!form.removeGemini,removeGemini=>setForm({...form,removeGemini}))}
        <div className="flex gap-2 flex-wrap pt-1">
          <Button onClick={()=>run(()=>api.put('/colab/integrations',form),'Colab credentials saved')}>Save</Button>
          {['smtp','gemini'].map(service=><Button key={service} variant="outline" onClick={()=>run(()=>api.post('/colab/integrations',{service}),'Connected')}>Test {service}</Button>)}
        </div>
      </>}
      {panel==='storage'&&<>
        <h2 className="text-base font-bold text-slate-900 dark:text-white">Private Cloudflare R2 bucket</h2>
        {status(info.configured,info.updated_at)}
        <div className="grid gap-4 md:grid-cols-2">
          {field('account','Cloudflare account ID')}{field('bucket','Bucket')}
          {field('accessKeyId','Access key ID',true)}{field('secretAccessKey','Secret access key',true)}
        </div>
        <div className="flex gap-2 flex-wrap">
          <Button onClick={()=>run(()=>api.put('/colab/storage',form),'Storage saved')}>Save</Button>
          <Button variant="outline" onClick={()=>run(()=>api.post('/colab/storage/test'),'Write, read and delete verified')}>Test bucket</Button>
          <Button variant="outline" onClick={()=>confirm('Remove keys? R2 files will be unavailable until keys are restored.')&&run(()=>api.put('/colab/storage',{remove:true}),'Keys removed')}>Remove keys</Button>
        </div>
        <Button variant="outline" onClick={()=>run(async()=>{
          const {data}=await api.post('/colab/storage/migrate')
          toast.success(`${data.migrated.length} files verified`)
          if (data.failed.length) setError('Files still on disk · '+data.failed.join(', '))
        })}>Copy and verify next 10 disk files</Button>
      </>}
      {panel==='access'&&<>
        <h2 className="text-base font-bold text-slate-900 dark:text-white">Project permissions</h2>
        <Select label="Project" value={target} onChange={e=>setTarget(e.target.value)}>
          <option value="">Choose a project</option>
          {info.projects?.map((p:any)=><option key={p.slug} value={p.slug}>{p.name}</option>)}
        </Select>
        {target&&form.members&&<>
          <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200 pt-2">Assigned project staff</h3>
          <div className="space-y-2">{info.staff.map((u:any)=>check(u.name+' · '+u.email,form.members.includes(u.membership_id),v=>setForm({...form,
            members:v?[...form.members,u.membership_id]:form.members.filter((id:number)=>id!==u.membership_id)})))}</div>
          <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200 pt-2">Project customers</h3>
          <div className="space-y-2">
            {check('Allow uploads',form.upload,upload=>setForm({...form,upload}))}
            {check('Allow comments',form.comment,comment=>setForm({...form,comment}))}
          </div>
          <Button onClick={()=>run(()=>api.put(accessPath,{...form,members:form.members.filter((id:number)=>info.staff.some((u:any)=>u.membership_id===id))}),'Permissions saved')}>Save permissions</Button>
        </>}
      </>}
    </fieldset>
  </Card>
}
