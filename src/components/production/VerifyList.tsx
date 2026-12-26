import { useState } from 'react'
import { Check, TriangleAlert } from 'lucide-react'
import { useProduction } from '@/context/ProductionContext'
import { useToast } from '@/context/ToastContext'
import { Modal } from '@/components/ui/Modal'
import { BatchHeader } from './BatchHeader'
import { STAGE_LABELS, type ProductionEntry, type ProductionStage } from '@/lib/production'
import { errorMessage, formatDate } from '@/lib/utils'

/** Pieces sent by `stages` that the receiving department still has to count and confirm. */
export function VerifyList({ stages }: { stages: ProductionStage[] }) {
  const { batches, entriesByBatch, categoryName, verifyEntry } = useProduction()
  const { showToast } = useToast()
  const [busyId, setBusyId] = useState<number | null>(null)
  const [disputing, setDisputing] = useState<ProductionEntry | null>(null)
  const [note, setNote] = useState('')

  const groups = batches
    .map((batch) => ({ batch, waiting: (entriesByBatch.get(batch.id) ?? []).filter((e) => stages.includes(e.stage) && e.status === 'pending') }))
    .filter((g) => g.waiting.length > 0)

  async function decide(entry: ProductionEntry, ok: boolean) {
    setBusyId(entry.id)
    try {
      await verifyEntry(entry.id, ok, ok ? undefined : note)
      setDisputing(null)
    } catch (err) {
      showToast('error', errorMessage(err, 'Could not save.'))
    } finally {
      setBusyId(null)
    }
  }

  return (
    <section>
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-400">Count and confirm</h2>
      {groups.length === 0 ? (
        <p className="text-sm text-slate-500">Nothing waiting to be confirmed.</p>
      ) : (
        <div className="space-y-3">
          {groups.map(({ batch, waiting }) => (
            <div key={batch.id} className="card space-y-3">
              <BatchHeader batch={batch} />
              {waiting.map((e) => (
                <div key={e.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white/[0.02] px-3 py-2.5">
                  <div className="text-sm">
                    <p className="text-white">
                      {categoryName(e.category_id)}: <strong>{e.quantity}</strong>
                      {e.rejected > 0 && <span className="text-neon-red"> · {e.rejected} rejected</span>}
                    </p>
                    <p className="text-xs text-slate-500">{STAGE_LABELS[e.stage]} · {formatDate(e.entry_date)} · {e.created_by_name}</p>
                  </div>
                  <div className="flex gap-2">
                    <button className="btn-secondary px-3 py-2 text-xs" disabled={busyId === e.id} onClick={() => { setNote(''); setDisputing(e) }}>
                      <TriangleAlert size={14} /> Wrong count
                    </button>
                    <button className="btn-primary px-3 py-2 text-xs" disabled={busyId === e.id} onClick={() => decide(e, true)}>
                      <Check size={14} /> Confirm
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
      <Modal open={disputing !== null} onClose={() => setDisputing(null)} title="Wrong count" maxWidth="max-w-sm">
        <div className="space-y-4">
          <p className="text-sm text-slate-300">
            {disputing && `${STAGE_LABELS[disputing.stage]} entered ${disputing.quantity} pieces. It goes back to them to correct.`}
          </p>
          <div>
            <label className="label-field" htmlFor="dispute-note">What is wrong?</label>
            <input id="dispute-note" className="input-field" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. I counted 95" />
          </div>
          <button className="btn-primary w-full" disabled={!note.trim() || busyId !== null} onClick={() => disputing && decide(disputing, false)}>
            Send back
          </button>
        </div>
      </Modal>
    </section>
  )
}
