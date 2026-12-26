import { useProduction } from '@/context/ProductionContext'
import { BatchHeader } from './BatchHeader'
import type { ProductionEntry, ProductionStage } from '@/lib/production'

const SHOWN = 50

export function OverviewPanel() {
  const { batches, entriesByBatch } = useProduction()
  if (batches.length === 0) return <p className="text-sm text-slate-500">Nothing cut yet. The first cutting entry shows up here.</p>

  const sum = (list: ProductionEntry[], stage: ProductionStage, pick: (e: ProductionEntry) => number = (e) => e.quantity) =>
    list.filter((e) => e.stage === stage).reduce((total, e) => total + pick(e), 0)

  return (
    <div className="space-y-3">
      {batches.slice(0, SHOWN).map((batch) => {
        const list = entriesByBatch.get(batch.id) ?? []
        const cells: [string, number][] = [
          ...(batch.batch_type === 'urgent' ? [['Printed', sum(list, 'sublimation')] as [string, number]] : []),
          ['Cut', sum(list, 'cutting')],
          ['Stitched', sum(list, 'stitching')],
          ['Clipped', sum(list, 'clipping')],
          ['Passed', sum(list, 'quality')],
          ['Rejected', sum(list, 'quality', (e) => e.rejected)],
          ['Warehouse', sum(list, 'quality', (e) => (e.status === 'verified' ? e.quantity : 0))],
          ['Missing', list.reduce((total, e) => total + e.missing, 0)],
        ]
        return (
          <div key={batch.id} className="card space-y-3">
            <BatchHeader batch={batch} />
            <div className="grid grid-cols-4 gap-2 text-center sm:grid-cols-8">
              {cells.map(([label, qty]) => (
                <div key={label} className="rounded-xl bg-white/[0.02] py-2">
                  <p className="text-lg font-bold text-white">{qty}</p>
                  <p className="text-[11px] text-slate-500">{label}</p>
                </div>
              ))}
            </div>
          </div>
        )
      })}
      {batches.length > SHOWN && <p className="text-center text-xs text-slate-500">Showing the latest {SHOWN} of {batches.length} batches.</p>}
    </div>
  )
}
