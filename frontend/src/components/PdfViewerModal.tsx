import React from 'react'
import { ExternalLink, Download } from 'lucide-react'
import { Button, Modal } from './ui/Primitives'

export function PdfViewerModal({
  open,
  onClose,
  title,
  pdfUrl,
}: {
  open: boolean
  onClose: () => void
  title: string
  pdfUrl: string
}) {
  return (
    <Modal open={open} onClose={onClose} title={title} maxWidth="max-w-4xl">
      <div className="space-y-3">
        <div className="flex flex-wrap justify-end gap-2">
          <a href={pdfUrl} target="_blank" rel="noreferrer">
            <Button variant="outline" size="sm">
              <ExternalLink className="w-3.5 h-3.5" /> Open in New Tab
            </Button>
          </a>
          <a href={pdfUrl} download>
            <Button size="sm">
              <Download className="w-3.5 h-3.5" /> Download PDF
            </Button>
          </a>
        </div>
        <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 h-[62dvh] sm:h-[70vh]">
          <iframe src={pdfUrl} title={title} className="w-full h-full border-0" />
        </div>
      </div>
    </Modal>
  )
}
