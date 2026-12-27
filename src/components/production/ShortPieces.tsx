import { useState } from 'react'
import { CheckCheck, Megaphone, PackageSearch, Printer, Scissors, SkipForward } from 'lucide-react'
import { useProduction } from '@/context/ProductionContext'
import { useToast } from '@/context/ToastContext'
import { BatchHeader } from './BatchHeader'
import { NumberBox, PieceLabel } from './parts'
import { countError } from './SizeBoxes'
import { batchName, MAKES_AGAIN, pieceKey, shortPieces, STAGE_LABELS, sumPieces, type ProductionBatch, type ProductionShortage } from '@/lib/production'
import { errorMessage, formatDate, todayISO } from '@/lib/utils'

type ShortAt = ProductionShortage['stage']

const REASONS: Record<ShortAt, string[]> = {
  cutting: ['Front missing', 'Back missing', 'Bad print', 'Torn', 'Lost'],
  stitching: ['Came less', 'Torn', 'Cut wrong', 'Stain', 'Lost'],
}

/** One tap for the usual reasons, or a few words of their own. */
export function ReasonPicker({ at, saving, onSend }: { at: ShortAt; saving: boolean; onSend: (reason: string) => void }) {
  const [picked, setPicked] = useState<string | null>(null)
  const [other, setOther] = useState('')
  const reason = other.trim() || picked
  return (
    <div className="space-y-4">
      <p className="text-center text-xl font-bold text-white">Why?</p>
      <div className="grid grid-cols-2 gap-3">
        {REASONS[at].map((r) => (
          <button
            key={r}
            type="button"
            aria-pressed={reason === r}
            onClick={() => { setPicked(r); setOther('') }}
            className={`rounded-2xl border-2 py-4 text-lg font-bold ${reason === r ? 'border-neon-cyan bg-neon-cyan/10 text-neon-cyan' : 'border-white/10 text-white'}`}
          >
            {r}
          </button>
        ))}
        <input aria-label="Other reason" className="input-field text-center" placeholder="Other" maxLength={80} value={other} onChange={(e) => setOther(e.target.value)} />
      </div>
      <button className="btn-primary w-full py-5 text-xl" disabled={!reason || saving} onClick={() => reason && onSend(reason)}>
        <Megaphone size={26} /> {saving ? 'Saving…' : at === 'cutting' ? 'Send back to sublimation' : 'Tell cutting'}
      </button>
    </div>
  )
}

/** "M 2, L 1", for one line of text. */
export function shortText(short: { size: string | null; quantity: number }[]): string {
  return short.map((p) => [p.size, p.quantity].filter(Boolean).join(' ')).join(', ')
}

/** Cutting's reminder on top of every tab: teams that wait in stitching for pieces made again. */
export function ShortTeams({ onOpen }: { onOpen: (id: number) => void }) {
  const { batches, entriesByBatch, categories } = useProduction()
  return (
    <>
      {batches.map((batch) => {
        const short = shortPieces(batch, entriesByBatch.get(batch.id) ?? [], categories, 'stitching')
        if (short.length === 0) return null
        return (
          <button key={batch.id} type="button" onClick={() => onOpen(batch.id)} className="flex w-full items-center gap-3 rounded-2xl border-2 border-neon-red bg-neon-red/10 p-4 text-left">
            <PackageSearch size={36} className="shrink-0 text-neon-red" />
            <span className="flex-1">
              <span className="block text-lg font-bold text-white">{batchName(batch)}: {sumPieces(short)} short</span>
              <span className="block text-base font-bold text-neon-red">{shortText(short)} · {[...new Set(short.flatMap((s) => s.reasons))].join(', ')}</span>
            </span>
            <Scissors size={26} className="shrink-0 text-neon-red" />
          </button>
        )
      })}
    </>
  )
}

/**
 * What one department is short of in a batch. The department before makes the pieces again, the one that reported them
 * can say they were found, and the owner can go on without them.
 */
export function ShortCard({ batch, at, view, showHeader }: { batch: ProductionBatch; at: ShortAt; view: 'make' | 'report' | 'owner' | 'look'; showHeader?: boolean }) {
  const { entriesByBatch, categories, addPieces, settleShortage } = useProduction()
  const { showToast } = useToast()
  const [counts, setCounts] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const short = shortPieces(batch, entriesByBatch.get(batch.id) ?? [], categories, at)
  const maker = MAKES_AGAIN[at]
  const prints = maker === 'sublimation'
  const goesTo = at === 'cutting' ? 'cutting' : 'stitching'

  async function act(action: () => Promise<void>, done: string) {
    setError(null)
    setSaving(true)
    try {
      await action()
      showToast('success', done)
      setCounts({})
    } catch (err) {
      setError(errorMessage(err, 'Not saved. Try again.'))
    } finally {
      setSaving(false)
    }
  }

  function send(quantityOf: (p: (typeof short)[number]) => number) {
    const items = short.map((p) => ({ category_id: p.category_id, size: p.size, quantity: quantityOf(p), remake: true, max: p.quantity })).filter((i) => i.quantity !== 0)
    const problem = countError(items) ?? (items.some((i) => i.quantity > i.max) ? 'That is more than the short pieces.' : null)
    if (problem) return setError(problem)
    return act(() => addPieces(batch.id, maker, todayISO(), items.map(({ max: _max, ...item }) => item)), `${sumPieces(items)} pieces sent to ${goesTo}`)
  }

  if (short.length === 0) return null
  const typed = short.some((p) => (counts[pieceKey(p)] ?? '').trim() !== '')
  return (
    <div className="card space-y-4 border-2 border-neon-red/60">
      {showHeader && <BatchHeader batch={batch} />}
      <p className="flex items-center gap-2 text-xl font-bold text-neon-red">{prints ? <Printer size={28} /> : <PackageSearch size={28} />} {sumPieces(short)} {prints ? 'remaining, print again' : 'short'}</p>
      {view === 'make' && (
        <div className="grid grid-cols-[1fr_4.5rem_6.5rem] gap-2 text-center text-xs font-bold text-slate-400">
          <span />
          <span className="text-neon-red">{prints ? 'Print' : 'Short'}</span>
          <span className="text-neon-cyan">{prints ? 'Printed' : 'Made again'}</span>
        </div>
      )}
      {short.map((p) => (
        <div key={pieceKey(p)} className={`grid items-center gap-2 ${view === 'make' ? 'grid-cols-[1fr_4.5rem_6.5rem]' : view === 'report' ? 'grid-cols-[1fr_4.5rem_7.5rem]' : 'grid-cols-[1fr_4.5rem]'}`}>
          <span>
            <PieceLabel piece={p} />
            <span className="block text-sm font-bold text-neon-red">{p.reasons.join(', ')}</span>
          </span>
          <span className="text-center text-3xl font-bold text-white">{p.quantity}</span>
          {view === 'make' && (
            <NumberBox label={`Made again ${p.size ?? p.category_id}`} value={counts[pieceKey(p)] ?? ''} onChange={(v) => setCounts((c) => ({ ...c, [pieceKey(p)]: v }))} />
          )}
          {view === 'report' && (
            <button className="btn-secondary px-2 py-3 text-base" disabled={saving} onClick={() => act(() => settleShortage(batch.id, 'found', at, p), 'They are back')}>Found it</button>
          )}
        </div>
      ))}
      {error && <p role="alert" className="text-center text-lg font-bold text-neon-red">{error}</p>}
      {view === 'make' ? (
        <button className="btn-primary w-full py-5 text-xl" disabled={saving} onClick={() => send((p) => (typed ? Number(counts[pieceKey(p)]) || 0 : p.quantity))}>
          <CheckCheck size={26} /> {saving ? 'Saving…' : typed ? `Send to ${goesTo}` : `All ${prints ? 'printed' : 'made'}, send to ${goesTo}`}
        </button>
      ) : (
        <p className="text-center text-base text-slate-300">{prints ? 'Sublimation prints these again, then they come back to cutting.' : 'Cutting is making these again. The team stays open in stitching until they come.'}</p>
      )}
      {view === 'owner' && (
        <button
          className="btn-secondary w-full"
          disabled={saving}
          onClick={() => confirm('Go on without these pieces? Quality can still add them later.') && act(() => settleShortage(batch.id, 'waive', at), 'It goes on without them')}
        >
          <SkipForward size={18} /> Go on without these pieces
        </button>
      )}
    </div>
  )
}

/** Every shortage the batch ever had, for the owner. */
export function ShortHistory({ batch }: { batch: ProductionBatch }) {
  const { categoryName } = useProduction()
  if (batch.shortages.length === 0) return null
  return (
    <div className="card space-y-1 p-3 text-sm text-slate-300">
      <p className="font-bold text-white">Short pieces reported</p>
      {batch.shortages.map((s) => (
        <p key={s.id}>
          <strong className="text-neon-cyan">{s.size ?? categoryName(s.category_id)}</strong> {s.quantity} · {s.reason} · {STAGE_LABELS[s.stage]}, {s.created_by_name} · {formatDate(s.created_at)}{s.waived > 0 && ` · went on without ${s.waived}`}
        </p>
      ))}
    </div>
  )
}
