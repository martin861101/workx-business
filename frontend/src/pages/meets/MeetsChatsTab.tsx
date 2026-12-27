import React, { useEffect, useState } from 'react'
import {
  AlertCircle,
  ArrowLeft,
  Hash,
  MessageSquare,
  Search,
  User,
  Video,
} from 'lucide-react'
import { api } from '../../api/client'
import { useToast } from '../../context/ToastContext'
import { ZoomCapabilityStatus, ZoomChatChannel, ZoomChatMessage } from '../../types'
import { Card } from '../../components/ui/Primitives'

export function MeetsChatsTab({
  chatCapability,
  onSelectMeeting,
}: {
  chatCapability?: ZoomCapabilityStatus
  onSelectMeeting: (meetingId: number) => void
}) {
  const toast = useToast()
  const [channels, setChannels] = useState<ZoomChatChannel[]>([])
  const [loading, setLoading] = useState(true)
  const [kindFilter, setKindFilter] = useState<'all' | 'channel' | 'dm' | 'meeting_chat'>('all')
  const [search, setSearch] = useState('')
  const [activeChannelId, setActiveChannelId] = useState<number | null>(null)
  const [messages, setMessages] = useState<ZoomChatMessage[]>([])
  const [loadingMsgs, setLoadingMsgs] = useState(false)

  const loadChannels = async () => {
    setLoading(true)
    try {
      const res = await api.get('/zoom/chats', {
        params: {
          kind: kindFilter,
          search: search.trim() || undefined,
        },
      })
      const list: ZoomChatChannel[] = res.data.data || []
      setChannels(list)
      if (!activeChannelId && list.length > 0 && window.innerWidth >= 1024) {
        setActiveChannelId(list[0].id)
      }
    } catch (err: any) {
      toast.error('Failed to load Zoom chats', err?.response?.data?.message || err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    const timer = setTimeout(() => void loadChannels(), 150)
    return () => clearTimeout(timer)
  }, [kindFilter, search])

  useEffect(() => {
    if (!activeChannelId) {
      setMessages([])
      return
    }
    setLoadingMsgs(true)
    api
      .get(`/zoom/chats/${activeChannelId}/messages`)
      .then((res) => setMessages(res.data.data || []))
      .catch((err: any) => {
        toast.error('Failed to load messages', err?.response?.data?.message || err.message)
      })
      .finally(() => setLoadingMsgs(false))
  }, [activeChannelId])

  const activeChannel = channels.find((c) => c.id === activeChannelId) || null

  const channelIcon = (kind: string) => {
    if (kind === 'meeting_chat') return <Video className="w-4 h-4 text-brand shrink-0" />
    if (kind === 'dm') return <User className="w-4 h-4 text-emerald-500 shrink-0" />
    return <Hash className="w-4 h-4 text-sky-500 shrink-0" />
  }

  return (
    <div className="space-y-4">
      {chatCapability && !chatCapability.available && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-800/80 bg-amber-50/75 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <strong>Zoom Team Chat scope unavailable:</strong> {chatCapability.reason || 'Add Team Chat read scopes in Zoom Marketplace to sync channels.'} In-meeting chats synced from cloud recordings still appear below.
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Channel List */}
        <Card
          className={`lg:col-span-4 p-3.5 space-y-3 ${
            activeChannelId ? 'hidden lg:block' : 'block'
          }`}
        >
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search channels or meeting chats..."
              className="w-full min-h-[36px] pl-9 pr-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
          </div>

          <div className="flex flex-wrap gap-1">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'channel', label: 'Channels' },
                { id: 'dm', label: 'Direct' },
                { id: 'meeting_chat', label: 'Meeting Chats' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setKindFilter(f.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                  kindFilter === f.id
                    ? 'bg-brand text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[520px] overflow-y-auto">
            {loading ? (
              <div className="py-8 text-center text-xs text-slate-400">Loading chats...</div>
            ) : channels.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">
                No synced Zoom chats yet.
              </div>
            ) : (
              channels.map((ch) => {
                const selected = ch.id === activeChannelId
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => setActiveChannelId(ch.id)}
                    className={`w-full text-left p-2.5 rounded-xl transition cursor-pointer flex items-start gap-2.5 ${
                      selected
                        ? 'bg-brand-soft text-brand-soft'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <span className="mt-0.5">{channelIcon(ch.channel_kind)}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {ch.name}
                        </span>
                        <span className="text-[10px] text-slate-400 tabular-nums shrink-0">
                          {ch.message_count || 0}
                        </span>
                      </div>
                      {ch.last_message_preview && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {ch.last_message_preview}
                        </div>
                      )}
                    </div>
                  </button>
                )
              })
            )}
          </div>
        </Card>

        {/* Message Pane */}
        <Card
          className={`lg:col-span-8 p-4 sm:p-5 flex flex-col min-h-[420px] ${
            activeChannelId ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {!activeChannel ? (
            <div className="flex-1 flex flex-col items-center justify-center text-slate-400 text-xs gap-2 py-12">
              <MessageSquare className="w-7 h-7 opacity-40" />
              <span>Select a Zoom channel or meeting chat to inspect messages.</span>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => setActiveChannelId(null)}
                    className="lg:hidden p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  {channelIcon(activeChannel.channel_kind)}
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                      {activeChannel.name}
                    </div>
                    <div className="text-[11px] text-slate-400 capitalize">
                      {activeChannel.channel_kind.replace(/_/g, ' ')}
                      {activeChannel.customer_name ? ` · Client: ${activeChannel.customer_name}` : ''}
                    </div>
                  </div>
                </div>
                {activeChannel.meeting_id && (
                  <button
                    type="button"
                    onClick={() => onSelectMeeting(activeChannel.meeting_id!)}
                    className="text-xs font-semibold text-brand hover:underline cursor-pointer"
                  >
                    Open Linked Meeting →
                  </button>
                )}
              </div>

              <div className="flex-1 space-y-2.5 max-h-[480px] overflow-y-auto pr-1">
                {loadingMsgs ? (
                  <div className="py-10 text-center text-xs text-slate-400">
                    Loading messages...
                  </div>
                ) : messages.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-400">
                    No messages synced in this conversation yet.
                  </div>
                ) : (
                  messages.map((m) => (
                    <div
                      key={m.id}
                      className="p-3 rounded-xl border border-slate-200/75 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900 dark:text-white">
                          {m.sender_name || m.sender_email || 'Unknown'}
                        </span>
                        <span className="text-[11px] text-slate-400 tabular-nums">
                          {new Date(m.sent_at).toLocaleString()}
                        </span>
                      </div>
                      <div className="text-slate-700 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                        {m.message_text || '(Attachment)'}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  )
}
