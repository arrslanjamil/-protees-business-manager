import { useState } from 'react'
import { useProduction } from '@/context/ProductionContext'
import { Modal } from '@/components/ui/Modal'
import { batchName, STAGE_LABELS, type ProductionBatch, type ProductionStage } from '@/lib/production'
import { errorMessage, todayISO } from '@/lib/utils'

interface Props {
  batch: ProductionBatch
  stage: ProductionStage
  available: Map<number, number>
  onClose: () => void
}

export function PiecesModal({ batch, stage, available, onClose }: Props) {
  const { categoryName, addPieces } = useProduction()
  const [date, setDate] = useState(todayISO())
  const [done, setDone] = useState<Record<number, string>>({})
  const [rejected, setRejected] = useState<Record<number, string>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const isQuality = stage === 'quality'

  async function save() {
    const items = [...available.keys()]
      .map((id) => ({ category_id: id, quantity: Number(done[id]) || 0, rejected: isQuality ? Number(rejected[id]) || 0 : 0 }))
      .filter((i) => i.quantity !== 0 || i.rejected !== 0)
    if (items.length === 0) return setError('Enter the pieces for at least one category.')
    for (const i of items) {
      if (![i.quantity, i.rejected].every((n) => Number.isInteger(n) && n >= 0)) return setError('Pieces must be whole numbers.')
      const max = available.get(i.category_id) ?? 0
      if (i.quantity + i.rejected > max) return setError(`${categoryName(i.category_id)}: only ${max} pieces are available.`)
    }
    setSaving(true)
    setError(null)
    try {
      await addPieces(batch.id, stage, date, items)
      onClose()
    } catch (err) {
      setError(errorMessage(err, 'Could not save these pieces.'))
      setSaving(false)
    }
  }

  return (
    <Modal open onClose={onClose} title={`${STAGE_LABELS[stage]} — ${batchName(batch)}`}>
      <div className="space-y-4">
        <div>
          <label className="label-field" htmlFor="work-date">Date</label>
          <input id="work-date" type="date" className="input-field" max={todayISO()} value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        {[...available].map(([id, max]) => (
          <div key={id} className="rounded-xl border border-white/10 bg-base-900/60 p-3">
            <div className="mb-2 flex items-center justify-between text-sm">
              <span className="font-medium text-white">{categoryName(id)}</span>
              <button type="button" className="text-xs font-semibold text-neon-cyan" onClick={() => setDone((prev) => ({ ...prev, [id]: String(max - (Number(rejected[id]) || 0)) }))}>
                All {max}
              </button>
            </div>
            <div className={isQuality ? 'grid grid-cols-2 gap-3' : ''}>
              <label className="block text-xs text-slate-400">
                {isQuality ? 'Passed' : 'Pieces done'}
                <input type="number" inputMode="numeric" min={0} className="input-field mt-1" value={done[id] ?? ''} onChange={(e) => setDone((prev) => ({ ...prev, [id]: e.target.value }))} placeholder="0" />
              </label>
              {isQuality && (
                <label className="block text-xs text-slate-400">
                  Rejected
                  <input type="number" inputMode="numeric" min={0} className="input-field mt-1" value={rejected[id] ?? ''} onChange={(e) => setRejected((prev) => ({ ...prev, [id]: e.target.value }))} placeholder="0" />
                </label>
              )}
            </div>
          </div>
        ))}
        {error && <p role="alert" className="text-xs text-neon-red">{error}</p>}
        <div className="flex gap-3 pt-2">
          <button className="btn-secondary flex-1" onClick={onClose}>Cancel</button>
          <button className="btn-primary flex-1" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </Modal>
  )
}
