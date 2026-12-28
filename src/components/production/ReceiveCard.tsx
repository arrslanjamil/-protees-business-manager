import { useState } from 'react'
import { Check, CheckCheck, PackageOpen, Undo2 } from 'lucide-react'
import { useProduction } from '@/context/ProductionContext'
import { useToast } from '@/context/ToastContext'
import { Modal } from '@/components/ui/Modal'
import { NumberBox, PieceLabel } from './parts'
import { ReasonPicker } from './ShortPieces'
import { STAGE_LABELS, sumPieces, type ProductionBatch, type ProductionEntry } from '@/lib/production'
import { errorMessage } from '@/lib/utils'

/**
 * The receiving department writes what it counted. When stitching counts fewer pieces of a team, it keeps what came and
 * cutting makes the rest; any other difference goes back to the sender.
 */
export function ReceiveCard({ batch, entries }: { batch: ProductionBatch; entries: ProductionEntry[] }) {
  const { receivePieces } = useProduction()
  const { showToast } = useToast()
  const [counted, setCounted] = useState<Record<number, string>>({})
  const [wrong, setWrong] = useState<ProductionEntry[] | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const sender = STAGE_LABELS[entries[0].stage]
  const filled = entries.filter((e) => (counted[e.id] ?? '').trim() !== '')

  const isShort = (e: ProductionEntry) => batch.batch_type === 'team' && e.stage === 'cutting' && Number(counted[e.id]) > 0 && Number(counted[e.id]) < e.quantity

  async function send(items: { id: number; counted: number }[], done: string, reason?: string) {
    setWrong(null)
    setError(null)
    setSaving(true)
    try {
      await receivePieces(batch.id, items, reason)
      showToast('success', done)
      setCounted({})
    } catch (err) {
      setError(errorMessage(err, 'Not saved. Try again.'))
    } finally {
      setSaving(false)
    }
  }

  function save(confirmed: boolean, reason?: string) {
    const items = filled.map((e) => ({ id: e.id, counted: Number(counted[e.id]) }))
    if (items.length === 0) return setError('Write the pieces.')
    if (!items.every((i) => Number.isInteger(i.counted) && i.counted >= 0)) return setError('Pieces must be whole numbers.')
    const different = filled.filter((e) => Number(counted[e.id]) !== e.quantity)
    if (different.length > 0 && !confirmed) return setWrong(different)
    const back = different.some((e) => !isShort(e))
    return send(items, back ? `Sent back to ${sender}` : different.length > 0 ? 'Received. Cutting was told about the short pieces' : 'Received', reason)
  }

  return (
    <div className="card space-y-4 border-2 border-neon-amber/50">
      <p className="flex items-center gap-2 text-xl font-bold text-neon-amber"><PackageOpen size={28} /> Receive</p>
      <div className="space-y-3">
        <div className="grid grid-cols-[1fr_4.5rem_6.5rem] gap-2 text-center text-xs font-bold text-slate-400">
          <span />
          <span>{sender}</span>
          <span className="text-neon-amber">You counted</span>
        </div>
        {entries.map((e) => (
          <div key={e.id} className="grid grid-cols-[1fr_4.5rem_6.5rem] items-center gap-2">
            <PieceLabel piece={e} />
            <span className="text-center text-3xl font-bold text-white">{e.quantity}</span>
            <NumberBox label={`Counted ${e.size ?? e.category_id}`} tone="amber" value={counted[e.id] ?? ''} onChange={(v) => setCounted((p) => ({ ...p, [e.id]: v }))} />
          </div>
        ))}
        <div className="grid grid-cols-[1fr_4.5rem_6.5rem] items-center gap-2 border-t-2 border-white/20 pt-3">
          <span className="text-lg font-bold text-white">Total</span>
          <span className="text-center text-3xl font-bold text-neon-amber">{sumPieces(entries)}</span>
          <span className="text-center text-2xl font-bold text-neon-amber">{entries.reduce((sum, e) => sum + (Number(counted[e.id]) || 0), 0) || ''}</span>
        </div>
      </div>
      {error && <p role="alert" className="text-center text-lg font-bold text-neon-red">{error}</p>}
      {filled.length > 0 ? (
        <button className="btn-primary w-full py-5 text-xl" disabled={saving} onClick={() => save(false)}>
          <Check size={26} /> {saving ? 'Saving…' : 'Save'}
        </button>
      ) : (
        <button
          className="flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-neon-green/60 bg-neon-green/15 py-5 text-xl font-bold text-neon-green disabled:opacity-40"
          disabled={saving}
          onClick={() => send(entries.map((e) => ({ id: e.id, counted: e.quantity })), 'Received')}
        >
          <CheckCheck size={28} /> {saving ? 'Saving…' : 'All correct'}
        </button>
      )}
      <Modal open={wrong !== null} onClose={() => setWrong(null)} title="Not the same" maxWidth="max-w-sm">
        <div className="space-y-5">
          {wrong?.map((e) => (
            <div key={e.id} className="flex items-center justify-center gap-5">
              <PieceLabel piece={e} />
              <span className="text-3xl font-bold text-slate-500 line-through">{e.quantity}</span>
              <span className="text-4xl font-bold text-neon-red">{Number(counted[e.id])}</span>
            </div>
          ))}
          {wrong?.some((e) => isShort(e) && !e.remake) ? (
            <ReasonPicker at="stitching" saving={saving} onSend={(reason) => save(true, reason)} />
          ) : wrong?.every(isShort) ? (
            // Pieces made again already have their reason; the rest just stays short.
            <button className="btn-primary w-full py-5 text-lg" onClick={() => save(true, 'Came less')}><Check size={24} /> Take these, the rest is still short</button>
          ) : (
            <button className="btn-danger w-full py-5 text-lg" onClick={() => save(true, 'Came less')}><Undo2 size={24} /> Send back to {sender}</button>
          )}
        </div>
      </Modal>
    </div>
  )
}
