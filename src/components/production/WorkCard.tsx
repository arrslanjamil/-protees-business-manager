import { useState } from 'react'
import { Check, Clock, PackageX } from 'lucide-react'
import { useProduction, type PieceInput } from '@/context/ProductionContext'
import { useToast } from '@/context/ToastContext'
import { Modal } from '@/components/ui/Modal'
import { BatchHeader } from './BatchHeader'
import { CategoryIcon } from './CategoryIcon'
import { NumberBox } from './parts'
import { STAGE_LABELS, STAGES, type ProductionBatch, type ProductionStage } from '@/lib/production'
import { errorMessage } from '@/lib/utils'

interface Props {
  batch: ProductionBatch
  stage: ProductionStage
  available: Map<number, number>
  date: string
  canEnter: boolean
}

/** One batch waiting in a department: what came in on the left, boxes for what was really done on the right. */
export function WorkCard({ batch, stage, available, date, canEnter }: Props) {
  const { categoryName, addPieces } = useProduction()
  const { showToast } = useToast()
  const [done, setDone] = useState<Record<number, string>>({})
  const [rejected, setRejected] = useState<Record<number, string>>({})
  const [leftover, setLeftover] = useState<PieceInput[] | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const isQuality = stage === 'quality'
  const rows = [...available]
  const left = (i: PieceInput) => (available.get(i.category_id) ?? 0) - i.quantity - (i.rejected ?? 0)

  function check() {
    setError(null)
    const items = rows
      .filter(([id]) => (done[id] ?? '').trim() !== '' || (rejected[id] ?? '').trim() !== '')
      .map(([id]) => ({ category_id: id, quantity: Number(done[id] || 0), rejected: isQuality ? Number(rejected[id] || 0) : 0 }))
    if (items.length === 0) return setError('Write the pieces.')
    if (items.some((i) => ![i.quantity, i.rejected].every((n) => Number.isInteger(n) && n >= 0))) return setError('Pieces must be whole numbers.')
    const over = items.find((i) => left(i) < 0)
    if (over) return setError(`${categoryName(over.category_id)}: only ${available.get(over.category_id)} pieces came.`)
    if (items.some((i) => left(i) > 0)) return setLeftover(items)
    return save(items)
  }

  async function save(items: PieceInput[]) {
    const real = items.filter((i) => i.quantity + (i.rejected ?? 0) + (i.missing ?? 0) > 0)
    setLeftover(null)
    if (real.length === 0) return setError('Write the pieces.')
    setSaving(true)
    try {
      await addPieces(batch.id, stage, date, real)
      showToast('success', `Saved: ${real.reduce((sum, i) => sum + i.quantity, 0)} pieces`)
      setDone({})
      setRejected({})
    } catch (err) {
      setError(errorMessage(err, 'Not saved. Try again.'))
    } finally {
      setSaving(false)
    }
  }

  const columns = !canEnter ? 'grid-cols-[1fr_4.5rem]' : isQuality ? 'grid-cols-[1fr_3rem_4.5rem_4.5rem]' : 'grid-cols-[1fr_4.5rem_6.5rem]'

  return (
    <div className={`card space-y-4 ${batch.batch_type === 'urgent' ? 'border-2 border-neon-red/50' : ''}`}>
      <BatchHeader batch={batch} />
      <div className="space-y-3">
        <div className={`grid items-end gap-2 text-center text-xs font-bold text-slate-400 ${columns}`}>
          <span />
          <span>{stage === 'cutting' ? 'Printed' : STAGE_LABELS[STAGES[STAGES.indexOf(stage) - 1]]}</span>
          {canEnter && (isQuality ? (
            <>
              <Check size={26} className="mx-auto text-neon-green" aria-label="Passed" />
              <span className="mx-auto text-neon-red">Reject</span>
            </>
          ) : (
            <span className="text-neon-cyan">{STAGE_LABELS[stage]}</span>
          ))}
        </div>
        {rows.map(([id, qty]) => (
          <div key={id} className={`grid items-center gap-2 ${columns}`}>
            <div className="flex min-w-0 flex-col items-start">
              <CategoryIcon name={categoryName(id)} />
              <span className="text-sm font-bold leading-tight text-white">{categoryName(id)}</span>
            </div>
            <span className={`text-center font-bold text-white ${isQuality ? 'text-xl' : 'text-3xl'}`}>{qty}</span>
            {canEnter && (
              <NumberBox label={`${categoryName(id)} ${isQuality ? 'passed' : 'done'}`} tone={isQuality ? 'green' : 'cyan'} value={done[id] ?? ''} onChange={(v) => setDone((p) => ({ ...p, [id]: v }))} />
            )}
            {canEnter && isQuality && (
              <NumberBox label={`${categoryName(id)} rejected`} tone="red" value={rejected[id] ?? ''} onChange={(v) => setRejected((p) => ({ ...p, [id]: v }))} />
            )}
          </div>
        ))}
      </div>
      {error && <p role="alert" className="text-center text-lg font-bold text-neon-red">{error}</p>}
      {canEnter && (
        <div className="grid grid-cols-[1fr_2fr] gap-3">
          <button
            className="btn-secondary py-4 text-lg"
            disabled={saving}
            onClick={() => setDone(Object.fromEntries(rows.map(([id, qty]) => [id, String(Math.max(0, qty - (Number(rejected[id]) || 0)))])))}
          >
            All
          </button>
          <button className="btn-primary py-4 text-xl" disabled={saving} onClick={check}>
            <Check size={26} /> {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      )}

      <Modal open={leftover !== null} onClose={() => setLeftover(null)} title="Some pieces are left" maxWidth="max-w-sm">
        {leftover && (
          <div className="space-y-5">
            {leftover.filter((i) => left(i) > 0).map((i) => (
              <div key={i.category_id} className="flex items-center justify-center gap-4">
                <CategoryIcon name={categoryName(i.category_id)} size={56} />
                <span className="text-4xl font-bold text-neon-amber">{left(i)}</span>
              </div>
            ))}
            <button className="btn-primary w-full py-5 text-lg" onClick={() => save(leftover)}>
              <Clock size={26} /> I will do them later
            </button>
            <button className="btn-danger w-full py-5 text-lg" onClick={() => save(leftover.map((i) => ({ ...i, missing: left(i) })))}>
              <PackageX size={26} /> They are missing
            </button>
          </div>
        )}
      </Modal>
    </div>
  )
}
