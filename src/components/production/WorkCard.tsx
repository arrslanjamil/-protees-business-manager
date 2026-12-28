import { useState } from 'react'
import { Check, Clock, PackageSearch, PackageX, Undo2 } from 'lucide-react'
import { useProduction, type PieceInput } from '@/context/ProductionContext'
import { useToast } from '@/context/ToastContext'
import { Modal } from '@/components/ui/Modal'
import { BatchHeader } from './BatchHeader'
import { NumberBox, PieceLabel } from './parts'
import { ReasonPicker } from './ShortPieces'
import { CLIPPING_OPEN, MAKES_AGAIN, canEnter, pieceKey, STAGE_LABELS, STAGES, sumPieces, type Piece, type ProductionBatch, type ProductionStage } from '@/lib/production'
import { errorMessage, todayISO } from '@/lib/utils'

interface Props {
  batch: ProductionBatch
  stage: ProductionStage
  available: Piece[]
  /** Set where the card stands on its own instead of on the team's page. */
  showHeader?: boolean
  /** Called once every piece that came in is accounted for. */
  onAllDone?: () => void
}

const SENT_TO: Partial<Record<ProductionStage, string>> = { stitching: CLIPPING_OPEN ? 'clipping' : 'quality', clipping: 'quality', quality: 'warehouse' }

/** One batch waiting in a department: what came in on the left, boxes for what was really done on the right. */
export function WorkCard({ batch, stage, available, showHeader, onAllDone }: Props) {
  const { role, categoryName, addPieces } = useProduction()
  const { showToast } = useToast()
  const [done, setDone] = useState<Record<string, string>>({})
  const [rejected, setRejected] = useState<Record<string, string>>({})
  const [leftover, setLeftover] = useState<PieceInput[] | null>(null)
  const [askReason, setAskReason] = useState(false)
  const [date, setDate] = useState(todayISO())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const mayEnter = canEnter(role, stage)
  const isTeam = batch.batch_type === 'team'
  // Pieces that cannot be used go back to the department that makes them again; elsewhere they are held.
  const shortAt = stage === 'cutting' && batch.start_stage === 'sublimation' ? 'cutting' : stage === 'stitching' && isTeam ? 'stitching' : null
  const isQuality = stage === 'quality'
  const came = new Map(available.map((p) => [pieceKey(p), p.quantity]))
  const left = (i: PieceInput) => (came.get(pieceKey(i)) ?? 0) - i.quantity - (i.rejected ?? 0)
  const nameOf = (p: Pick<Piece, 'category_id' | 'size'>) => (p.size ? `Size ${p.size}` : categoryName(p.category_id))

  const typed = (boxes: Record<string, string>) => available.reduce((sum, p) => sum + (Number(boxes[pieceKey(p)]) || 0), 0)

  function check() {
    setError(null)
    const items = available
      .filter((p) => (done[pieceKey(p)] ?? '').trim() !== '' || (rejected[pieceKey(p)] ?? '').trim() !== '')
      .map((p) => ({
        category_id: p.category_id,
        size: p.size,
        quantity: Number(done[pieceKey(p)] || 0),
        rejected: isQuality ? Number(rejected[pieceKey(p)] || 0) : 0,
      }))
    if (items.length === 0) return setError('Write the pieces.')
    if (items.some((i) => ![i.quantity, i.rejected].every((n) => Number.isInteger(n) && n >= 0))) return setError('Pieces must be whole numbers.')
    const over = items.find((i) => left(i) < 0)
    if (over) return setError(`${nameOf(over)}: only ${came.get(pieceKey(over))} pieces came.`)
    if (items.some((i) => left(i) > 0)) return setLeftover(items)
    return save(items)
  }

  function closeLeftover() {
    setLeftover(null)
    setAskReason(false)
  }

  async function save(items: PieceInput[], reason?: string) {
    const real = items.filter((i) => i.quantity + (i.rejected ?? 0) + (i.missing ?? 0) + (i.short ?? 0) > 0)
    closeLeftover()
    if (real.length === 0) return setError('Write the pieces.')
    setSaving(true)
    try {
      await addPieces(batch.id, stage, date, real, reason)
      const open = sumPieces(available) - real.reduce((sum, i) => sum + i.quantity + (i.rejected ?? 0) + (i.missing ?? 0), 0)
      const short = real.reduce((sum, i) => sum + (i.short ?? 0), 0)
      if (short > 0 && shortAt) showToast('success', `Saved. ${STAGE_LABELS[MAKES_AGAIN[shortAt]]} was told: ${short} pieces`)
      else if (!isTeam || stage === 'cutting') showToast('success', `Saved: ${sumPieces(real)} pieces`)
      else showToast('success', open > 0 ? `Saved. Still open: ${open} pieces left` : `Closed. Sent to ${SENT_TO[stage]}`)
      if (open === 0) onAllDone?.()
      setDone({})
      setRejected({})
    } catch (err) {
      setError(errorMessage(err, 'Not saved. Try again.'))
    } finally {
      setSaving(false)
    }
  }

  const columns = !mayEnter ? 'grid-cols-[1fr_4.5rem]' : isQuality ? 'grid-cols-[1fr_3rem_4.5rem_4.5rem]' : 'grid-cols-[1fr_4.5rem_6.5rem]'

  return (
    <div className={`card space-y-4 border-2 ${batch.batch_type === 'urgent' ? 'border-neon-red/50' : 'border-neon-cyan/40'}`}>
      {showHeader && <BatchHeader batch={batch} />}
      <div className="space-y-3">
        <div className={`grid items-end gap-2 text-center text-xs font-bold text-slate-400 ${columns}`}>
          <span />
          <span>{stage === 'cutting' ? 'Printed' : STAGE_LABELS[STAGES[STAGES.indexOf(stage) - 1]]}</span>
          {mayEnter && (isQuality ? (
            <>
              <Check size={26} className="mx-auto text-neon-green" aria-label="Passed" />
              <span className="mx-auto text-neon-red">Reject</span>
            </>
          ) : (
            <span className="text-neon-cyan">{STAGE_LABELS[stage]}</span>
          ))}
        </div>
        {available.map((p) => {
          const key = pieceKey(p)
          return (
            <div key={key} className={`grid items-center gap-2 ${columns}`}>
              <PieceLabel piece={p} />
              <span className={`text-center font-bold text-white ${isQuality ? 'text-xl' : 'text-3xl'}`}>{p.quantity}</span>
              {mayEnter && (
                <NumberBox label={`${nameOf(p)} ${isQuality ? 'passed' : 'done'}`} tone={isQuality ? 'green' : 'cyan'} value={done[key] ?? ''} onChange={(v) => setDone((d) => ({ ...d, [key]: v }))} />
              )}
              {mayEnter && isQuality && (
                <NumberBox label={`${nameOf(p)} rejected`} tone="red" value={rejected[key] ?? ''} onChange={(v) => setRejected((d) => ({ ...d, [key]: v }))} />
              )}
            </div>
          )
        })}
        <div className={`grid items-center gap-2 border-t-2 border-white/20 pt-3 ${columns}`}>
          <span className="text-lg font-bold text-white">Total</span>
          <span className={`text-center font-bold text-neon-amber ${isQuality ? 'text-xl' : 'text-3xl'}`}>{sumPieces(available)}</span>
          {mayEnter && <span className={`text-center text-2xl font-bold ${isQuality ? 'text-neon-green' : 'text-neon-cyan'}`}>{typed(done) || ''}</span>}
          {mayEnter && isQuality && <span className="text-center text-2xl font-bold text-neon-red">{typed(rejected) || ''}</span>}
        </div>
      </div>
      {role === 'owner' && <input type="date" aria-label="Date of this work" className="input-field" max={todayISO()} value={date} onChange={(e) => setDate(e.target.value)} />}
      {error && <p role="alert" className="text-center text-lg font-bold text-neon-red">{error}</p>}
      {mayEnter && (
        <div className="grid grid-cols-[1fr_2fr] gap-3">
          <button
            className="btn-secondary py-4 text-lg"
            disabled={saving}
            onClick={() => setDone(Object.fromEntries(available.map((p) => [pieceKey(p), String(Math.max(0, p.quantity - (Number(rejected[pieceKey(p)]) || 0)))])))}
          >
            All
          </button>
          <button className="btn-primary py-4 text-xl" disabled={saving} onClick={check}>
            <Check size={26} /> {saving ? 'Saving…' : isTeam ? 'Done' : 'Save'}
          </button>
        </div>
      )}

      <Modal open={leftover !== null} onClose={closeLeftover} title="Some pieces are left" maxWidth="max-w-sm">
        {leftover && (
          <div className="space-y-5">
            <div className="flex flex-wrap justify-center gap-x-8 gap-y-3">
              {leftover.filter((i) => left(i) > 0).map((i) => (
                <div key={pieceKey(i)} className="flex items-center gap-3">
                  <PieceLabel piece={i} />
                  <span className="text-4xl font-bold text-neon-amber">{left(i)}</span>
                </div>
              ))}
            </div>
            {askReason && shortAt ? (
              <ReasonPicker at={shortAt} saving={saving} onSend={(reason) => save(leftover.map((i) => ({ ...i, short: left(i) })), reason)} />
            ) : (
              <>
                <button className="btn-primary w-full py-5 text-lg" onClick={() => save(leftover)}>
                  <Clock size={26} /> {isTeam ? 'Keep open, do them later' : 'I will do them later'}
                </button>
                {shortAt ? (
                  <button className="btn-danger w-full py-5 text-lg" onClick={() => setAskReason(true)}>
                    {shortAt === 'cutting' ? <Undo2 size={26} /> : <PackageSearch size={26} />} {shortAt === 'cutting' ? 'Send back to sublimation' : 'They are short'}
                  </button>
                ) : (
                  <button className="btn-danger w-full py-5 text-lg" onClick={() => save(leftover.map((i) => ({ ...i, missing: left(i) })))}>
                    <PackageX size={26} /> They are held
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}
