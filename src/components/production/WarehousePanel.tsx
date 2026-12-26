import { useMemo, useState } from 'react'
import { PackageOpen, Warehouse } from 'lucide-react'
import { useProduction } from '@/context/ProductionContext'
import { CategoryIcon } from './CategoryIcon'
import { BigTabs, Empty } from './parts'
import { VerifyList } from './VerifyList'
import { batchName } from '@/lib/production'
import { formatDate } from '@/lib/utils'

const RECENT = 30

export function WarehousePanel() {
  const { entries, batches, categories, categoryName } = useProduction()
  const [tab, setTab] = useState('receive')
  const [showAll, setShowAll] = useState(false)
  const received = useMemo(() => entries.filter((e) => e.stage === 'quality' && e.status === 'verified' && e.quantity > 0), [entries])
  const waiting = entries.filter((e) => e.stage === 'quality' && e.status === 'pending' && e.quantity > 0).length
  const totals = categories
    .map((c) => ({ id: c.id, qty: received.filter((e) => e.category_id === c.id).reduce((sum, e) => sum + e.quantity, 0) }))
    .filter((t) => t.qty > 0)
  const batchById = new Map(batches.map((b) => [b.id, b]))

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <BigTabs
        tabs={[{ key: 'receive', label: 'Receive', icon: PackageOpen, count: waiting }, { key: 'stock', label: 'Received', icon: Warehouse }]}
        active={tab}
        onChange={setTab}
      />
      {tab === 'receive' ? (
        <VerifyList stages={['quality']} />
      ) : received.length === 0 ? (
        <Empty icon={Warehouse} text="Nothing received yet" />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3">
            {totals.map((t) => (
              <div key={t.id} className="card flex flex-col items-center gap-1 py-4 text-center">
                <CategoryIcon name={categoryName(t.id)} size={52} />
                <p className="text-3xl font-bold text-white">{t.qty}</p>
                <p className="text-sm text-slate-300">{categoryName(t.id)}</p>
              </div>
            ))}
          </div>
          <div className="space-y-2">
            {(showAll ? received : received.slice(0, RECENT)).map((e) => {
              const batch = batchById.get(e.batch_id)
              return (
                <div key={e.id} className="card flex items-center gap-3 p-3">
                  <CategoryIcon name={categoryName(e.category_id)} size={38} />
                  <p className="flex-1 text-base text-slate-300"><strong className="text-2xl text-white">{e.quantity}</strong> {batch ? batchName(batch) : ''}</p>
                  <p className="text-sm text-slate-400">{e.verified_at && formatDate(e.verified_at)}</p>
                </div>
              )
            })}
          </div>
          {!showAll && received.length > RECENT && <button className="btn-secondary w-full" onClick={() => setShowAll(true)}>Show all {received.length}</button>}
        </>
      )}
    </div>
  )
}
