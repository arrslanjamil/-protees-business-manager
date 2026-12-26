import { useState } from 'react'
import { Check, PackageCheck, X } from 'lucide-react'
import { useProduction } from '@/context/ProductionContext'
import { useToast } from '@/context/ToastContext'
import { Modal } from '@/components/ui/Modal'
import { BatchHeader } from './BatchHeader'
import { CategoryIcon } from './CategoryIcon'
import { Empty, NumberBox } from './parts'
import { STAGE_LABELS, type ProductionEntry, type ProductionStage } from '@/lib/production'
import { errorMessage } from '@/lib/utils'

/** Pieces sent by `stages` that the receiving department still has to count: tick if right, cross if not. */
export function VerifyList({ stages }: { stages: ProductionStage[] }) {
  const { batches, entriesByBatch, categoryName, verifyEntry } = useProduction()
  const { showToast } = useToast()
  const [busyId, setBusyId] = useState<number | null>(null)
  const [disputing, setDisputing] = useState<ProductionEntry | null>(null)
  const [counted, setCounted] = useState('')

  const groups = batches
    .map((batch) => ({ batch, waiting: (entriesByBatch.get(batch.id) ?? []).filter((e) => stages.includes(e.stage) && e.status === 'pending' && e.quantity > 0) }))
    .filter((g) => g.waiting.length > 0)
    .sort((a, b) => Number(b.batch.batch_type === 'urgent') - Number(a.batch.batch_type === 'urgent') || a.batch.id - b.batch.id)

  async function decide(entry: ProductionEntry, ok: boolean) {
    setBusyId(entry.id)
    try {
      await verifyEntry(entry.id, ok, ok ? undefined : `Counted ${Number(counted)}`)
      showToast('success', ok ? 'Received' : `Sent back to ${STAGE_LABELS[entry.stage]}`)
      setDisputing(null)
    } catch (err) {
      showToast('error', errorMessage(err, 'Not saved. Try again.'))
    } finally {
      setBusyId(null)
    }
  }

  if (groups.length === 0) return <Empty icon={PackageCheck} text="Nothing to receive" />

  return (
    <div className="space-y-4">
      {groups.map(({ batch, waiting }) => (
        <div key={batch.id} className={`card space-y-3 ${batch.batch_type === 'urgent' ? 'border-2 border-neon-red/50' : ''}`}>
          <BatchHeader batch={batch} />
          {waiting.map((e) => (
            <div key={e.id} className="flex items-center gap-3 rounded-2xl bg-white/[0.03] p-3">
              <CategoryIcon name={categoryName(e.category_id)} />
              <div className="min-w-0 flex-1">
                <p className="text-3xl font-bold text-white">{e.quantity}</p>
                <p className="text-sm text-slate-300">{categoryName(e.category_id)}</p>
                <p className="text-xs text-slate-500">{STAGE_LABELS[e.stage]}</p>
              </div>
              <button
                aria-label={`Wrong count, ${categoryName(e.category_id)} ${STAGE_LABELS[e.stage]}`}
                disabled={busyId === e.id}
                onClick={() => { setCounted(''); setDisputing(e) }}
                className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border-2 border-neon-red/50 bg-neon-red/10 text-neon-red disabled:opacity-40"
              >
                <X size={34} />
              </button>
              <button
                aria-label={`Correct count, ${categoryName(e.category_id)} ${STAGE_LABELS[e.stage]}`}
                disabled={busyId === e.id}
                onClick={() => decide(e, true)}
                className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border-2 border-neon-green/60 bg-neon-green/15 text-neon-green disabled:opacity-40"
              >
                <Check size={34} />
              </button>
            </div>
          ))}
        </div>
      ))}
      <Modal open={disputing !== null} onClose={() => setDisputing(null)} title="Wrong count" maxWidth="max-w-sm">
        {disputing && (
          <div className="space-y-5">
            <div className="flex items-center justify-center gap-4">
              <CategoryIcon name={categoryName(disputing.category_id)} size={56} />
              <span className="text-4xl font-bold text-slate-500 line-through">{disputing.quantity}</span>
            </div>
            <div>
              <p className="mb-2 text-center text-lg font-bold text-white">How many did you count?</p>
              <NumberBox label="Pieces you counted" value={counted} onChange={setCounted} tone="red" />
            </div>
            <button
              className="btn-primary w-full py-4 text-lg"
              disabled={counted.trim() === '' || Number(counted) < 0 || Number(counted) === disputing.quantity || busyId !== null}
              onClick={() => decide(disputing, false)}
            >
              Send back
            </button>
          </div>
        )}
      </Modal>
    </div>
  )
}
