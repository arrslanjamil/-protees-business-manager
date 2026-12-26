import { useMemo, useState } from 'react'
import { useProduction } from '@/context/ProductionContext'
import { VerifyList } from './VerifyList'
import { batchName } from '@/lib/production'
import { formatDate } from '@/lib/utils'

export function WarehousePanel() {
  const { entries, batches, categories, categoryName } = useProduction()
  const [showAll, setShowAll] = useState(false)
  const received = useMemo(() => entries.filter((e) => e.stage === 'quality' && e.status === 'verified' && e.quantity > 0), [entries])
  const totals = categories
    .map((c) => ({ id: c.id, qty: received.filter((e) => e.category_id === c.id).reduce((sum, e) => sum + e.quantity, 0) }))
    .filter((t) => t.qty > 0)
  const batchById = new Map(batches.map((b) => [b.id, b]))

  return (
    <div className="space-y-8">
      <VerifyList stages={['quality']} />
      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-400">Received in warehouse</h2>
        {received.length === 0 ? (
          <p className="text-sm text-slate-500">Nothing received yet.</p>
        ) : (
          <>
            <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
              {totals.map((t) => (
                <div key={t.id} className="card py-3">
                  <p className="text-xs text-slate-400">{categoryName(t.id)}</p>
                  <p className="font-display text-xl font-bold text-white">{t.qty}</p>
                </div>
              ))}
            </div>
            <div className="card divide-y divide-white/5 p-0">
              {(showAll ? received : received.slice(0, 30)).map((e) => {
                const batch = batchById.get(e.batch_id)
                return (
                  <div key={e.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                    <span className="text-white">{batch ? batchName(batch) : '—'} · {categoryName(e.category_id)}: <strong>{e.quantity}</strong></span>
                    <span className="text-right text-xs text-slate-500">{e.verified_at && formatDate(e.verified_at)} · {e.verified_by_name}</span>
                  </div>
                )
              })}
            </div>
            {!showAll && received.length > 30 && (
              <button className="btn-secondary mt-3 w-full" onClick={() => setShowAll(true)}>Show all {received.length}</button>
            )}
          </>
        )}
      </section>
    </div>
  )
}
