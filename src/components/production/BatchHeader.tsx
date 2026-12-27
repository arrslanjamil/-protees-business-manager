import { useEffect, useState } from 'react'
import { Flame } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useProduction } from '@/context/ProductionContext'
import { CategoryIcon } from './CategoryIcon'
import { batchName, COLOURS, fabricName, type ProductionBatch } from '@/lib/production'
import { classNames, formatDate } from '@/lib/utils'

const urlCache = new Map<string, string>()

/** The team's photo; without one, the drawing of what is being made (a flame for urgent work). */
export function BatchPicture({ batch, className }: { batch: ProductionBatch; className: string }) {
  const { entriesByBatch, categoryName } = useProduction()
  const path = batch.picture_path
  const [url, setUrl] = useState<string | null>(null)

  useEffect(() => {
    if (!path) return
    const cached = urlCache.get(path)
    if (cached) return setUrl(cached)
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

  if (path && url) return <img src={url} alt={batchName(batch)} loading="lazy" className={classNames('object-cover', className)} />
  const first = entriesByBatch.get(batch.id)?.at(-1)
  return (
    <div className={classNames('flex items-center justify-center', batch.batch_type === 'urgent' ? 'bg-neon-red/10 text-neon-red' : 'bg-white/5', className)}>
      {batch.batch_type === 'urgent' ? <Flame className="h-1/2 w-1/2" /> : !path && first && <CategoryIcon name={categoryName(first.category_id)} size={56} />}
    </div>
  )
}

export function ColourDot({ colour }: { colour: string }) {
  return <span className="inline-block h-4 w-4 shrink-0 rounded-full border border-white/40" style={{ background: COLOURS[colour] ?? 'transparent' }} aria-hidden />
}

/** What the batch is made of, e.g. "Men's T-Shirt". */
export function useArticle(batch: ProductionBatch): string {
  const { entriesByBatch, categoryName } = useProduction()
  return [...new Set((entriesByBatch.get(batch.id) ?? []).map((e) => e.category_id))].map(categoryName).join(', ')
}

export function BatchHeader({ batch }: { batch: ProductionBatch }) {
  const article = useArticle(batch)
  const urgent = batch.batch_type === 'urgent'
  return (
    <div className="flex min-w-0 items-center gap-3">
      <BatchPicture batch={batch} className="h-16 w-16 shrink-0 rounded-2xl" />
      <div className="min-w-0">
        <p className={`text-2xl font-bold ${urgent ? 'text-neon-red' : 'text-white'}`}>{batchName(batch)}</p>
        <p className="flex items-center gap-2 text-sm text-slate-400">
          {batch.colour && <ColourDot colour={batch.colour} />}
          {urgent ? formatDate(batch.cut_date) : [article, fabricName(batch)].filter(Boolean).join(' · ')}
        </p>
      </div>
    </div>
  )
}
