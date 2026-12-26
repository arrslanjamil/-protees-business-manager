import { useEffect, useState } from 'react'
import { Image as ImageIcon } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { Badge } from '@/components/ui/Badge'
import { Modal } from '@/components/ui/Modal'
import { batchName, type ProductionBatch } from '@/lib/production'
import { formatDate } from '@/lib/utils'

const urlCache = new Map<string, string>()

function BatchPicture({ path, title }: { path: string; title: string }) {
  const [url, setUrl] = useState(urlCache.get(path) ?? null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (urlCache.has(path)) return
    let active = true
    supabase.storage
      .from('production-pictures')
      .createSignedUrl(path, 60 * 60 * 24)
      .then(({ data }) => {
        if (!data) return
        urlCache.set(path, data.signedUrl)
        if (active) setUrl(data.signedUrl)
      })
    return () => {
      active = false
    }
  }, [path])

  if (!url) return <div className="h-14 w-14 shrink-0 rounded-xl bg-white/5" />
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={`Open picture of ${title}`} className="shrink-0">
        <img src={url} alt={title} loading="lazy" className="h-14 w-14 rounded-xl object-cover" />
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={title}>
        <img src={url} alt={title} className="w-full rounded-xl" />
      </Modal>
    </>
  )
}

export function BatchHeader({ batch }: { batch: ProductionBatch }) {
  const name = batchName(batch)
  return (
    <div className="flex min-w-0 items-center gap-3">
      {batch.picture_path ? (
        <BatchPicture path={batch.picture_path} title={name} />
      ) : (
        <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-white/5 text-slate-500">
          <ImageIcon size={18} />
        </div>
      )}
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-white">{name}</span>
          {batch.batch_type === 'urgent' && <Badge color="red">Urgent</Badge>}
        </div>
        <p className="mt-0.5 text-xs text-slate-500">Cut {formatDate(batch.cut_date)}</p>
        {batch.notes && <p className="mt-0.5 break-words text-xs text-slate-400">{batch.notes}</p>}
      </div>
    </div>
  )
}
