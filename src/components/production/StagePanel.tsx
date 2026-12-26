import { useMemo, useState } from 'react'
import { Pencil, Plus } from 'lucide-react'
import { useProduction } from '@/context/ProductionContext'
import { Badge } from '@/components/ui/Badge'
import { Modal } from '@/components/ui/Modal'
import { BatchHeader } from './BatchHeader'
import { NewBatchModal } from './NewBatchModal'
import { PiecesModal } from './PiecesModal'
import { VerifyList } from './VerifyList'
import { availableFor, batchName, canEnter, canVerify, STAGE_LABELS, STAGES, type ProductionBatch, type ProductionEntry, type ProductionStage } from '@/lib/production'
import { errorMessage, formatDate } from '@/lib/utils'

const RECENT = 40

function EditEntryModal({ entry, onClose }: { entry: ProductionEntry; onClose: () => void }) {
  const { categoryName, changeEntry } = useProduction()
  const [quantity, setQuantity] = useState(String(entry.quantity))
  const [rejected, setRejected] = useState(String(entry.rejected))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save(q: number, r: number) {
    if (![q, r].every((n) => Number.isInteger(n) && n >= 0)) return setError('Pieces must be whole numbers.')
    setBusy(true)
    setError(null)
    try {
      await changeEntry(entry.id, q, r)
      onClose()
    } catch (err) {
      setError(errorMessage(err, 'Could not change this entry.'))
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={onClose} title={`${STAGE_LABELS[entry.stage]} — ${categoryName(entry.category_id)}`} maxWidth="max-w-sm">
      <div className="space-y-4">
        <label className="block text-xs text-slate-400">
          {entry.stage === 'quality' ? 'Passed' : 'Pieces'}
          <input type="number" inputMode="numeric" min={0} className="input-field mt-1" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
        </label>
        {entry.stage === 'quality' && (
          <label className="block text-xs text-slate-400">
            Rejected
            <input type="number" inputMode="numeric" min={0} className="input-field mt-1" value={rejected} onChange={(e) => setRejected(e.target.value)} />
          </label>
        )}
        {error && <p role="alert" className="text-xs text-neon-red">{error}</p>}
        <div className="flex gap-3">
          <button className="btn-danger flex-1" disabled={busy} onClick={() => confirm('Delete this entry?') && save(0, 0)}>Delete</button>
          <button
            className="btn-primary flex-1"
            disabled={busy}
            onClick={() => (Number(quantity) || Number(rejected) ? save(Number(quantity), Number(rejected)) : setError('Enter the pieces, or use Delete.'))}
          >
            Save
          </button>
        </div>
      </div>
    </Modal>
  )
}

function StatusBadge({ entry }: { entry: ProductionEntry }) {
  if (entry.status === 'verified') return <Badge color="green">Confirmed</Badge>
  if (entry.status === 'disputed') return <Badge color="red">Wrong count</Badge>
  return <Badge color="amber">Waiting</Badge>
}

export function StagePanel({ stage }: { stage: ProductionStage }) {
  const { role, batches, entries, entriesByBatch, categoryName } = useProduction()
  const [adding, setAdding] = useState(false)
  const [working, setWorking] = useState<{ batch: ProductionBatch; available: Map<number, number> } | null>(null)
  const [editing, setEditing] = useState<ProductionEntry | null>(null)

  const previous = STAGES[STAGES.indexOf(stage) - 1]
  const mayEnter = canEnter(role, stage)
  // Quality receives stitched and clipped pieces together, so it confirms both on its own screen.
  const verifyStages = STAGES.filter((s) => (stage === 'quality' ? s === 'stitching' || s === 'clipping' : stage === 'stitching' && s === 'cutting') && canVerify(role, s))

  const ready = useMemo(
    () =>
      previous
        ? batches
            .map((batch) => ({ batch, available: availableFor(entriesByBatch.get(batch.id) ?? [], stage) }))
            .filter((r) => r.available.size > 0)
            .sort((a, b) => Number(b.batch.batch_type === 'urgent') - Number(a.batch.batch_type === 'urgent') || a.batch.id - b.batch.id)
        : [],
    [batches, entriesByBatch, previous, stage]
  )
  const recent = useMemo(() => {
    const own = entries.filter((e) => e.stage === stage)
    return [...own.filter((e) => e.status === 'disputed'), ...own.filter((e) => e.status !== 'disputed').slice(0, RECENT)]
  }, [entries, stage])
  const batchById = useMemo(() => new Map(batches.map((b) => [b.id, b])), [batches])

  return (
    <div className="space-y-8">
      {stage === 'cutting' && mayEnter && (
        <button className="btn-primary w-full py-4 text-base" onClick={() => setAdding(true)}>
          <Plus size={18} /> New Cutting
        </button>
      )}

      {verifyStages.length > 0 && <VerifyList stages={verifyStages} />}

      {previous && (
        <section>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-400">Pieces in {STAGE_LABELS[stage]}</h2>
          {ready.length === 0 ? (
            <p className="text-sm text-slate-500">No pieces waiting here.</p>
          ) : (
            <div className="space-y-3">
              {ready.map(({ batch, available }) => (
                <div key={batch.id} className="card space-y-3">
                  <BatchHeader batch={batch} />
                  <div className="flex flex-wrap gap-2">
                    {[...available].map(([id, qty]) => (
                      <Badge key={id} color="cyan">{categoryName(id)}: {qty}</Badge>
                    ))}
                  </div>
                  {mayEnter && (
                    <button className="btn-primary w-full" onClick={() => setWorking({ batch, available })}>
                      Enter {STAGE_LABELS[stage]} pieces
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-400">{STAGE_LABELS[stage]} entries</h2>
        {recent.length === 0 ? (
          <p className="text-sm text-slate-500">No entries yet.</p>
        ) : (
          <div className="card divide-y divide-white/5 p-0">
            {recent.map((e) => {
              const batch = batchById.get(e.batch_id)
              const editable = mayEnter && e.bill_id === null && (e.status !== 'verified' || role === 'owner')
              return (
                <div key={e.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0 text-sm">
                    <p className="text-white">
                      {batch ? batchName(batch) : '—'} · {categoryName(e.category_id)}: <strong>{e.quantity}</strong>
                      {e.rejected > 0 && <span className="text-neon-red"> · {e.rejected} rejected</span>}
                    </p>
                    <p className="text-xs text-slate-500">{formatDate(e.entry_date)} · {e.created_by_name}</p>
                    {e.dispute_note && <p className="mt-0.5 text-xs text-neon-red">{e.verified_by_name}: {e.dispute_note}</p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <StatusBadge entry={e} />
                    {editable && (
                      <button className="rounded-lg p-2 text-slate-400 hover:bg-white/5 hover:text-white" aria-label="Change this entry" onClick={() => setEditing(e)}>
                        <Pencil size={15} />
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </section>

      {adding && <NewBatchModal onClose={() => setAdding(false)} />}
      {working && <PiecesModal batch={working.batch} stage={stage} available={working.available} onClose={() => setWorking(null)} />}
      {editing && <EditEntryModal entry={editing} onClose={() => setEditing(null)} />}
    </div>
  )
}
