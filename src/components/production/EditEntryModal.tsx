import { useState } from 'react'
import { Check, Pencil } from 'lucide-react'
import { useProduction } from '@/context/ProductionContext'
import { Modal } from '@/components/ui/Modal'
import { CategoryIcon } from './CategoryIcon'
import { NumberBox } from './parts'
import { batchName, type ProductionBatch, type ProductionEntry, type ProductionRole } from '@/lib/production'
import { errorMessage } from '@/lib/utils'

/** The database checks this again; here it only decides whether to show the pencil. */
export function isEditable(entry: ProductionEntry, batch: ProductionBatch | undefined, role: ProductionRole): boolean {
  if (entry.bill_id !== null) return false
  if (role === 'owner' || entry.status === 'disputed') return true
  return entry.status === 'pending' && entry.authorised_at === null && !(entry.stage === 'cutting' && !entry.remake && batch?.completed_at)
}

export function EditEntryModal({ entry, batch, onClose }: { entry: ProductionEntry; batch: ProductionBatch | undefined; onClose: () => void }) {
  const { categoryName, changeEntry } = useProduction()
  const [quantity, setQuantity] = useState(String(entry.quantity))
  const [rejected, setRejected] = useState(String(entry.rejected))
  const [missing, setMissing] = useState(String(entry.missing))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const isFirstStage = batch?.start_stage === entry.stage

  async function save(counts: number[]) {
    if (!counts.every((n) => Number.isInteger(n) && n >= 0)) return setError('Pieces must be whole numbers.')
    setBusy(true)
    setError(null)
    try {
      await changeEntry(entry.id, counts[0], counts[1], counts[2])
      onClose()
    } catch (err) {
      setError(errorMessage(err, 'Not saved. Try again.'))
      setBusy(false)
    }
  }

  const fields = [
    { label: entry.stage === 'quality' ? 'Passed' : 'Pieces', value: quantity, set: setQuantity, tone: 'cyan' as const, show: true },
    { label: 'Rejected', value: rejected, set: setRejected, tone: 'red' as const, show: entry.stage === 'quality' && !entry.recovered },
    { label: 'Held', value: missing, set: setMissing, tone: 'red' as const, show: entry.missing > 0 },
  ]

  return (
    <Modal open onClose={onClose} title={[categoryName(entry.category_id), entry.size].filter(Boolean).join(' ')} maxWidth="max-w-sm">
      <div className="space-y-5">
        <div className="flex justify-center"><CategoryIcon name={categoryName(entry.category_id)} size={64} /></div>
        {entry.dispute_note && <p className="text-center text-lg font-bold text-neon-red">{entry.verified_by_name}: {entry.dispute_note}</p>}
        {fields.filter((f) => f.show).map((f) => (
          <div key={f.label}>
            <p className="mb-1 text-center text-base font-bold text-slate-300">{f.label}</p>
            <NumberBox label={f.label} value={f.value} onChange={f.set} tone={f.tone} />
          </div>
        ))}
        {error && <p role="alert" className="text-center font-bold text-neon-red">{error}</p>}
        <div className="grid grid-cols-2 gap-3">
          <button className="btn-danger py-4 text-lg" disabled={busy} onClick={() => confirm('Delete this entry?') && save([0, 0, 0])}>Delete</button>
          <button
            className="btn-primary py-4 text-lg"
            disabled={busy}
            onClick={() => {
              // Correcting a wrong count down means those pieces were never there, so they don't come back as work.
              const short = entry.status === 'disputed' && !isFirstStage && !entry.recovered ? Math.max(0, entry.quantity - Number(quantity)) : 0
              const counts = [Number(quantity), Number(rejected), Number(missing) + short]
              if (counts.every((n) => n === 0)) setError('Write the pieces, or press Delete.')
              else save(counts)
            }}
          >
            <Check size={22} /> Save
          </button>
        </div>
      </div>
    </Modal>
  )
}

/** Counts the next department sent back. They stay on top until they are corrected. */
export function WrongCounts({ entries }: { entries: ProductionEntry[] }) {
  const { batches, categoryName } = useProduction()
  const [editing, setEditing] = useState<ProductionEntry | null>(null)
  const batchOf = (e: ProductionEntry) => batches.find((b) => b.id === e.batch_id)
  return (
    <>
      {entries.map((e) => {
        const batch = batchOf(e)
        return (
          <button key={e.id} type="button" onClick={() => setEditing(e)} className="flex w-full items-center gap-3 rounded-2xl border-2 border-neon-red bg-neon-red/10 p-3 text-left">
            <CategoryIcon name={categoryName(e.category_id)} />
            <span className="flex-1">
              <span className="block text-lg font-bold text-white">{batch && batchName(batch)}{e.size && ` · ${e.size}`}: {e.quantity}</span>
              <span className="block text-base font-bold text-neon-red">{e.dispute_note}</span>
            </span>
            <Pencil size={26} className="text-neon-red" />
          </button>
        )
      })}
      {editing && <EditEntryModal entry={editing} batch={batchOf(editing)} onClose={() => setEditing(null)} />}
    </>
  )
}
