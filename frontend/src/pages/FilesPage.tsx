import { useEffect, useState, useRef } from 'react'
import {
  Folder,
  LayoutGrid,
  List,
  FileText,
  Upload,
  Share2,
  Download,
  FolderPlus,
  Cloud,
  X,
  Search,
  Plus,
  Pencil,
  Trash2,
  Link2,
  Mail,
} from 'lucide-react'
import { api } from '../api/client'
import { useToast } from '../context/ToastContext'
import { Button, PageHeader } from '../components/ui/Primitives'
import { makeDocx, readDocx } from './fileDocument'

type Entry = {
  id: string
  name: string
  parent: string | null
  folder: boolean
  bytes: number
  updated: string
  shared: boolean
}
type Client = { id: number; name: string; email: string }
const field =
  'rounded-xl border border-slate-300 bg-white dark:bg-slate-900 dark:border-slate-600 px-3 py-2 text-sm min-w-0'
const imageType = (name: string) =>
  /\.(png|jpe?g|gif|webp|avif|bmp)$/i.exec(name)?.[1].toLowerCase().replace(/^jpg$/, 'jpeg')
const editable = (name: string) => /\.(txt|md|docx)$/i.test(name)
const size = (bytes: number) =>
  bytes > 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' : Math.ceil(bytes / 1024) + ' KB'
async function fetchBlob(item: Entry) {
  const response = await api.get('/files/' + item.id, { responseType: 'blob' })
  return response.data as Blob
}
function download(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}
function Thumbnail({ item, compact }: { item: Entry; compact: boolean }) {
  const [src, setSrc] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const type = imageType(item.name)
    if (!type) return
    let url = '',
      active = true
    const observer = new IntersectionObserver((entries) => {
      if (!entries[0].isIntersecting) return
      observer.disconnect()
      fetchBlob(item)
        .then((blob) => {
          if (active) {
            url = URL.createObjectURL(blob.slice(0, blob.size, 'image/' + type))
            setSrc(url)
          }
        })
        .catch(() => {})
    })
    observer.observe(ref.current!)
    return () => {
      active = false
      observer.disconnect()
      URL.revokeObjectURL(url)
    }
  }, [item.id, item.updated, item.name])
  return (
    <div
      ref={ref}
      className={`${compact ? 'h-12 w-12 shrink-0 rounded-lg' : 'h-36'} grid place-items-center overflow-hidden bg-gradient-to-br from-slate-50 to-slate-100 dark:from-slate-800 dark:to-slate-900`}
    >
      {src ? (
        <img alt="" src={src} className="h-full w-full min-h-0 object-cover" />
      ) : item.folder ? (
        <Folder size={compact ? 28 : 60} className="text-amber-400 fill-amber-200" />
      ) : (
        <FileText size={compact ? 24 : 48} className="text-indigo-500" />
      )}
    </div>
  )
}

export function FilesPage() {
  const toast = useToast()
  const [rows, setRows] = useState<Entry[]>([])
  const [path, setPath] = useState<Entry[]>([])
  const parent = path.at(-1)?.id || null
  const [search, setSearch] = useState('')
  const [view, setView] = useState(() => localStorage.getItem('workx.files.view') === 'list' ? 'list' : 'grid')
  const list = view === 'list'
  const [mode, setMode] = useState('')
  const [selected, setSelected] = useState<Entry>()
  const [name, setName] = useState('')
  const [text, setText] = useState('')
  const [blob, setBlob] = useState<Blob>()
  const [url, setUrl] = useState('')
  const [email, setEmail] = useState('')
  const [copyOnly, setCopyOnly] = useState(false)
  const [link, setLink] = useState('')
  const [storage, setStorage] = useState<{ account: string; bucket: string } | null>()
  const [busy, setBusy] = useState(false)
  const storageForm = useRef<HTMLFormElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  async function run(task: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    try {
      await task()
    } catch (err: any) {
      let data = err.response?.data
      if (data instanceof Blob)
        data = await data.text().then((s) => {
          try {
            return JSON.parse(s)
          } catch {
            return null
          }
        })
      toast.error(data?.message || err.message || 'Operation failed')
    } finally {
      setBusy(false)
    }
  }
  async function load() {
    setRows((await api.get('/files')).data)
  }
  useEffect(() => {
    void run(async () => {
      setStorage((await api.get('/files/storage')).data || null)
      await load()
    })
  }, [])
  useEffect(() => {
    if (!blob || (!imageType(name) && !/\.pdf$/i.test(name))) return
    const type = imageType(name)
    const src = URL.createObjectURL(blob.slice(0, blob.size, type ? 'image/' + type : 'application/pdf'))
    setUrl(src)
    return () => URL.revokeObjectURL(src)
  }, [blob, name])
  function open(panel: string, item?: Entry) {
    setCopyOnly(false)
    setMode(panel)
    setSelected(item)
    setName(item?.name || '')
    setText('')
    setBlob(undefined)
    setUrl('')
    setEmail('')
    setLink('')
  }
  function visit(item: Entry) {
    if (item.folder) {
      setPath([...path, item])
      setSearch('')
      return
    }
    void run(async () => {
      const data = await fetchBlob(item)
      open('Preview', item)
      setBlob(data)
      if (editable(item.name)) {
        if (data.size > 5 * 1024 * 1024) throw new Error('Editing supports documents up to 5 MB.')
        if (/\.docx$/i.test(item.name)) {
          const result = readDocx(await data.arrayBuffer())
          setText(result.text)
          setCopyOnly(!result.plain)
          setName(result.plain ? item.name : item.name.slice(0, -5) + ' (edited).docx')
        } else setText(await data.text())
        setMode('Document')
      }
    })
  }
  async function create(title: string, file?: Blob) {
    const form = new FormData()
    if (parent) form.append('parent', parent)
    form.append('name', title)
    if (file) form.append('file', file, title)
    await api.post('/files', form, { headers: { 'Content-Type': 'multipart/form-data' } })
  }
  async function save() {
    if (mode === 'New folder') await create(name)
    else if (mode === 'Rename') await api.patch('/files/' + selected!.id, { name })
    else if (mode === 'Storage') {
      const data = Object.fromEntries(new FormData(storageForm.current!))
      await api.put('/files/storage', data)
      setStorage({ account: String(data.account), bucket: String(data.bucket) })
      toast.success('R2 connected')
    } else {
      if (!name.trim()) throw new Error('Enter a document name.')
      if (selected && !copyOnly) {
        const form = new FormData()
        form.append('file', /\.docx$/i.test(selected.name) ? makeDocx(text) : new Blob([text]), selected.name)
        form.append('updated', selected.updated)
        await api.put('/files/' + selected.id, form, { headers: { 'Content-Type': 'multipart/form-data' } })
      } else await create(name.replace(/\.docx$/i, '') + '.docx', makeDocx(text))
    }
    open('')
    await load()
  }
  function share(item: Entry) {
    open('Share', item)
    void run(async () => {
      const { data } = await api.post('/files/' + item.id + '/share', {})
      setLink(location.origin + data.path)
      await load()
    })
  }
  const shown = rows.filter((r) => r.parent === parent && r.name.toLowerCase().includes(search.toLowerCase()))
  const title = name.replace(/\.(txt|docx|md)$/i, '') || 'Document'
  const doc = mode === 'Document'
  const preview = mode === 'Preview'
  return (
    <div className="space-y-5">
      <PageHeader
        title="Files"
        actions={
          <>
            <Button disabled={busy} variant="outline" onClick={() => open('Storage')}>
              <Cloud size={16} />
              {storage?.bucket || 'Connect R2'}
            </Button>
            <Button disabled={busy} variant="outline" onClick={() => open('New folder')}>
              <FolderPlus size={16} />
              New folder
            </Button>
            <Button disabled={busy} variant="outline" onClick={() => open('Document')}>
              <Plus size={16} />
              New document
            </Button>
            <Button disabled={busy} onClick={() => picker.current?.click()}>
              <Upload size={16} />
              Upload
            </Button>
          </>
        }
      />
      <input
        type="file"
        multiple
        hidden
        ref={picker}
        onChange={(e) => {
          const list = Array.from(e.target.files || [])
          e.target.value = ''
          void run(async () => {
            try {
              for (const f of list) {
                if (f.size > 25 * 1024 * 1024) throw new Error('25 MB limit per file.')
                await create(f.name, f)
              }
            } finally {
              await load()
            }
          })
        }}
      />
      <div className="flex items-center flex-wrap gap-3">
        {[{ name: 'All files', id: '' }, ...path].map((p, i) => (
          <button
            key={p.id}
            className="font-medium hover:underline"
            onClick={() => {
              setPath(path.slice(0, i))
              setSearch('')
            }}
          >
            {i ? ' / ' : ''}
            {p.name}
          </button>
        ))}
        <label className="ml-auto flex items-center gap-2 min-w-0">
          <Search size={16} />
          <input
            className={field}
            placeholder="Search this folder"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <div role="group" aria-label="File view" className="flex gap-1 rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
          {(['grid', 'list'] as const).map((option) => (
            <Button
              key={option}
              size="sm"
              title={option === 'list' ? 'List view' : 'Grid view'}
              aria-pressed={view === option}
              variant={view === option ? 'primary' : 'ghost'}
              onClick={() => {
                setView(option)
                localStorage.setItem('workx.files.view', option)
              }}
            >
              {option === 'list' ? <List size={17} /> : <LayoutGrid size={17} />}
            </Button>
          ))}
        </div>
      </div>
      {busy && <progress className="w-full h-1" />}
      {!shown.length && !busy && (
        <div className="text-center rounded-2xl border border-dashed py-16">
          <Folder className="mx-auto mb-3 text-slate-400" size={42} />
          {search
            ? 'No matching files'
            : storage
              ? 'This folder is empty.'
              : 'Connect a private Cloudflare R2 bucket to start uploading.'}
        </div>
      )}
      <div className={list ? 'space-y-2' : 'grid gap-4 grid-cols-[repeat(auto-fill,minmax(min(100%,225px),1fr))]'}>
        {shown.map((item) => (
          <article
            className={`${list ? 'sm:flex sm:items-center' : ''} rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-700 shadow-sm bg-white dark:bg-slate-900 hover:shadow-md`}
            key={item.id}
          >
            <button
              disabled={busy}
              className={list ? 'flex items-center gap-3 p-3 w-full min-w-0 text-left' : 'block w-full text-left'}
              onClick={() => visit(item)}
            >
              <Thumbnail item={item} compact={list} />
              <div className={list ? 'min-w-0' : 'px-4 pt-3'}>
                <div className="font-semibold truncate" title={item.name}>
                  {item.name}
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  {item.folder ? 'Folder' : size(item.bytes)} · {new Date(item.updated).toLocaleDateString()}
                  {item.shared ? ' · Shared' : ''}
                </div>
              </div>
            </button>
            <div className="flex items-center shrink-0 p-2">
              {!item.folder && (
                <>
                  <Button variant="ghost" disabled={busy} onClick={() => share(item)}>
                    <Share2 size={15} />
                    Share
                  </Button>
                  <Button
                    title="Download"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => run(async () => download(await fetchBlob(item), item.name))}
                  >
                    <Download size={16} />
                  </Button>
                </>
              )}
              <Button
                title="Rename"
                className="ml-auto"
                variant="ghost"
                disabled={busy}
                onClick={() => open('Rename', item)}
              >
                <Pencil size={15} />
              </Button>
              <Button
                title="Delete"
                variant="ghost"
                disabled={busy}
                onClick={() =>
                  confirm('Delete ' + item.name + '?') &&
                  run(async () => {
                    await api.delete('/files/' + item.id)
                    await load()
                  })
                }
              >
                <Trash2 size={15} />
              </Button>
            </div>
          </article>
        ))}
      </div>
      {mode && (
        <div className="fixed inset-0 z-[100] bg-slate-950/70 backdrop-blur-sm grid place-items-center p-3">
          <section
            role="dialog"
            aria-modal="true"
            aria-label={mode}
            className={
              'w-full overflow-auto max-h-[94vh] bg-white dark:bg-slate-900 rounded-2xl shadow-2xl ' +
              (doc || preview ? 'max-w-5xl' : 'max-w-lg')
            }
          >
            <div className="flex items-center gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-700">
              <h2 className="font-bold truncate">{preview ? name : mode}</h2>
              {blob && (
                <Button disabled={busy} variant="outline" onClick={() => download(blob, selected!.name)}>
                  Download original
                </Button>
              )}
              <Button
                className="ml-auto"
                disabled={busy}
                title="Close"
                variant="ghost"
                onClick={() => open('')}
              >
                <X size={18} />
              </Button>
            </div>
            {preview ? (
              <div className="bg-slate-950 grid place-items-center min-h-64 text-white">
                {imageType(name) ? (
                  <img alt={name} className="max-h-[75vh] object-contain" src={url} />
                ) : /\.pdf$/i.test(name) ? (
                  <iframe title={name} src={url} sandbox="allow-scripts" className="w-full h-[75vh]" />
                ) : (
                  <p>Download to view this file type.</p>
                )}
              </div>
            ) : mode === 'Share' ? (
              <div className="p-6 space-y-4">
                <p className="break-words font-semibold">{name}</p>
                <p className="text-sm">Anyone with this link can download the file until you revoke it.</p>
                <input
                  className={field + ' w-full'}
                  readOnly
                  value={link}
                  onFocus={(e) => e.target.select()}
                />
                <div className="flex gap-2">
                  <Button
                    disabled={busy || !link}
                    onClick={() =>
                      run(async () => {
                        await navigator.clipboard.writeText(link)
                        toast.success('Link copied')
                      })
                    }
                  >
                    <Link2 size={16} />
                    Copy link
                  </Button>
                  <Button
                    disabled={busy}
                    variant="outline"
                    onClick={() =>
                      run(async () => {
                        await api.post('/files/' + selected!.id + '/share', { revoke: true })
                        open('')
                        await load()
                      })
                    }
                  >
                    Revoke link
                  </Button>
                </div>
                <form
                  className="flex gap-2 flex-wrap"
                  onSubmit={(e) => {
                    e.preventDefault()
                    void run(async () => {
                      await api.post('/files/' + selected!.id + '/share', { email })
                      toast.success('Sent to ' + email)
                      setEmail('')
                    })
                  }}
                >
                  <input
                    type="email"
                    required
                    placeholder="Email or search clients"
                    className={field + ' flex-1'}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                  <Button disabled={busy || !link} type="submit">
                    <Mail size={16} />
                    Send
                  </Button>
                </form>
                <ClientList search={email} choose={setEmail} />
              </div>
            ) : (
              <form
                ref={storageForm}
                className="p-5 space-y-4"
                onSubmit={(e) => {
                  e.preventDefault()
                  void run(save)
                }}
              >
                {mode === 'Storage' ? (
                  <>
                    <p className="text-sm">
                      Use a dedicated private Cloudflare R2 bucket with Object Read &amp; Write access.{' '}
                      {storage
                        ? 'Enter new keys to rotate credentials.'
                        : 'The account and bucket are fixed once connected.'}
                    </p>
                    {['account', 'bucket', 'accessKeyId', 'secretAccessKey'].map((key, i) => (
                      <label key={key} className="block text-sm">
                        {['Account ID', 'Bucket name', 'Access key ID', 'Secret access key'][i]}
                        <input
                          required
                          name={key}
                          defaultValue={i === 0 ? storage?.account : i === 1 ? storage?.bucket : ''}
                          readOnly={!!storage && i < 2}
                          autoComplete="off"
                          type={i > 1 ? 'password' : 'text'}
                          className={field + ' mt-1 w-full'}
                        />
                      </label>
                    ))}
                  </>
                ) : (
                  <>
                    <input
                      className={field + ' w-full'}
                      placeholder="Name"
                      required
                      value={name}
                      readOnly={doc && !!selected && !copyOnly}
                      onChange={(e) => setName(e.target.value)}
                    />
                    {doc && (
                      <>
                        {copyOnly && (
                          <p className="text-sm">
                            Text-only editing. Save a copy to keep the original formatting and images in the
                            source file.
                          </p>
                        )}
                        <div className="p-3 sm:p-6 rounded-xl bg-slate-200 dark:bg-slate-800">
                          <textarea
                            aria-label="Document text"
                            className="block mx-auto w-full max-w-3xl min-h-[50vh] p-6 sm:p-12 leading-8 text-lg font-serif shadow-lg bg-white text-slate-900 outline-none"
                            value={text}
                            placeholder="Start writing…"
                            onChange={(e) => setText(e.target.value)}
                          />
                        </div>
                      </>
                    )}
                  </>
                )}
                <div className="flex gap-2 justify-end flex-wrap">
                  {doc && (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          run(async () =>
                            download(
                              (
                                await api.post('/files/pdf', text, {
                                  responseType: 'blob',
                                  headers: { 'Content-Type': 'text/plain' },
                                })
                              ).data,
                              title + '.pdf',
                            ),
                          )
                        }
                      >
                        Export PDF
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => download(makeDocx(text), title + '.docx')}
                      >
                        Export DOCX
                      </Button>
                    </>
                  )}
                  <Button type="submit" disabled={busy}>
                    {mode === 'Storage' ? 'Test & connect' : doc && copyOnly ? 'Save a copy' : 'Save'}
                  </Button>
                </div>
              </form>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
function ClientList({ search, choose }: { search: string; choose: (email: string) => void }) {
  const [clients, setClients] = useState<Client[]>([])
  useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(
      () =>
        api
          .get('/customers', { params: { search, limit: 20 }, signal: controller.signal })
          .then((r) => setClients(r.data.data))
          .catch(() => setClients([])),
      200,
    )
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [search])
  return (
    <div className="max-h-48 overflow-auto">
      {clients
        .filter((c) => c.email)
        .map((c) => (
          <button
            key={c.id}
            className="flex w-full p-2 hover:bg-slate-100 dark:hover:bg-slate-800 flex-wrap gap-2 text-sm"
            onClick={() => choose(c.email)}
          >
            <strong>{c.name}</strong>
            {c.email}
          </button>
        ))}
    </div>
  )
}
