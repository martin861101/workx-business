import React, { useEffect, useState } from 'react'
import { Send } from 'lucide-react'
import { api } from '../api/client'
import { useToast } from '../context/ToastContext'
import { Button, Input, Modal, Textarea } from './ui/Primitives'

export function SendDocumentModal({
  open,
  onClose,
  type,
  documentId,
  onSent,
}: {
  open: boolean
  onClose: () => void
  type: 'invoices' | 'estimates' | 'payments'
  documentId: number | null
  onSent?: () => void
}) {
  const toast = useToast()
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [recipients, setRecipients] = useState('')
  const [attachPdf, setAttachPdf] = useState(false)
  const [sending, setSending] = useState(false)

  useEffect(() => {
    if (!open || !documentId) return
    api
      .get(`/${type}/${documentId}/send/preview`)
      .then((res) => {
        setSubject(res.data.subject || '')
        setBody(res.data.body || '')
        const list = Array.isArray(res.data.to) ? res.data.to : []
        setRecipients(list.join(', '))
      })
      .catch(() => {})
  }, [open, documentId, type])

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!documentId) return
    setSending(true)
    try {
      const toList = recipients
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      await api.post(`/${type}/${documentId}/send`, {
        to: toList,
        subject,
        body,
        attach_pdf: attachPdf,
      })
      toast.success('Email sent successfully', `Delivered to ${toList.join(', ')}`)
      onSent?.()
      onClose()
    } catch (err: any) {
      toast.error('Failed to send email', err?.response?.data?.message || err.message)
    } finally {
      setSending(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Send Document by Email" maxWidth="max-w-xl">
      <form onSubmit={handleSend} className="space-y-4">
        <Input
          label="Recipients (comma-separated)"
          value={recipients}
          onChange={(e) => setRecipients(e.target.value)}
          placeholder="client@example.com, billing@example.com"
          required
        />
        <Input
          label="Subject"
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          required
        />
        <Textarea
          label="Message Body (HTML supported)"
          rows={6}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          required
        />
        <label className="flex items-center gap-2.5 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer py-1">
          <input
            type="checkbox"
            checked={attachPdf}
            onChange={(e) => setAttachPdf(e.target.checked)}
            className="w-4 h-4 rounded border-slate-300 dark:border-slate-600"
          />
          Attach PDF file to email
        </label>
        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={sending}>
            <Send className="w-4 h-4" />
            {sending ? 'Sending...' : 'Send Email'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
