import { useEffect, useState } from 'react'
import { ArrowLeft, Check, CheckCheck, LockOpen, PackagePlus, Plus } from 'lucide-react'
import { useProduction } from '@/context/ProductionContext'
import { useToast } from '@/context/ToastContext'
import { Modal } from '@/components/ui/Modal'
import { BatchPicture, ColourDot, useArticle } from './BatchHeader'
import { WrongCounts } from './EditEntryModal'
import { NumberBox, PieceLabel } from './parts'
import { PaymentLine } from './PaymentsPanel'
import { PictureButtons } from './PictureButtons'
import { ReceiveCard } from './ReceiveCard'
import { countError, SizeBoxes, sizeItems, type SizeCounts } from './SizeBoxes'
import { WorkCard } from './WorkCard'
import {
  availableFor, batchFlow, batchName, canEnter, heldPieces, pieceKey, RECEIVES, sumPieces, toReceive,
  type Piece, type ProductionBatch, type ProductionStage,
} from '@/lib/production'
import { errorMessage, formatDate, todayISO } from '@/lib/utils'

/** Where every size of the batch is, with the pieces that are not made yet on the right. */
function FlowTable({ batch }: { batch: ProductionBatch }) {
  const { entriesByBatch, categories, categoryName } = useProduction()
  const rows = batchFlow(batch, entriesByBatch.get(batch.id) ?? [], categories)
  const columns: { key: ProductionStage | 'warehouse'; label: string }[] = [
    ...(batch.start_stage === 'sublimation' ? [{ key: 'sublimation' as const, label: 'Print' }] : []),
    { key: 'cutting', label: 'Cut' },
    { key: 'stitching', label: 'Stitch' },
    { key: 'clipping', label: 'Clip' },
    { key: 'quality', label: 'Pass' },
    { key: 'warehouse', label: 'Store' },
  ]
  return (
    <div className="card overflow-x-auto p-2">
      <table className="w-full text-center">
        <thead>
          <tr className="text-xs text-slate-400">
            <th />
            {columns.map((c) => <th key={c.key} className="px-1 py-2 font-bold">{c.label}</th>)}
            <th className="px-1 py-2 font-bold text-neon-red">Left</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={pieceKey(r)} className="border-t border-white/5 text-base text-slate-300">
              <th className="py-2 pr-1 text-left text-sm font-bold text-white">{r.size ?? categoryName(r.category_id)}</th>
              {columns.map((c) => <td key={c.key} className="px-1">{r.out[c.key] || '–'}</td>)}
              <td className={`px-1 font-bold ${r.remaining > 0 ? 'text-neon-red' : 'text-neon-green'}`}>{r.remaining > 0 ? r.remaining : '✓'}</td>
            </tr>
          ))}
          <tr className="border-t-2 border-white/20 text-lg font-bold text-white">
            <th className="py-2 text-left text-sm">Total</th>
            {columns.map((c) => <td key={c.key} className="px-1">{rows.reduce((sum, r) => sum + r.out[c.key], 0) || '–'}</td>)}
            <td className="px-1 text-neon-red">{rows.reduce((sum, r) => sum + r.remaining, 0)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}

/** Cotton teams have no printed count to work against, so cutting adds pieces per size while the team is open. */
function AddCutPieces({ batch }: { batch: ProductionBatch }) {
  const { categories, entriesByBatch, addPieces } = useProduction()
  const { showToast } = useToast()
  const [counts, setCounts] = useState<SizeCounts>({})
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const category = categories.find((c) => c.id === entriesByBatch.get(batch.id)?.[0]?.category_id)
  if (!category) return null
  if (!open) return <button className="btn-secondary w-full py-5 text-lg" onClick={() => setOpen(true)}><Plus size={26} /> Add more pieces</button>

  const items = sizeItems(category.id, counts)
  async function save() {
    const problem = countError(items)
    setError(problem)
    if (problem) return
    setSaving(true)
    try {
      await addPieces(batch.id, 'cutting', todayISO(), items)
      showToast('success', `Saved: ${sumPieces(items)} pieces`)
      setCounts({})
      setOpen(false)
    } catch (err) {
      setError(errorMessage(err, 'Not saved. Try again.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="card space-y-4 border-2 border-neon-cyan/40">
      <SizeBoxes sizes={category.sizes} counts={counts} onChange={setCounts} />
      {error && <p role="alert" className="text-center text-lg font-bold text-neon-red">{error}</p>}
      <button className="btn-primary w-full py-4 text-xl" disabled={saving} onClick={save}><Check size={26} /> {saving ? 'Saving…' : 'Save'}</button>
    </div>
  )
}

/** Quality's own box for held pieces that turned out fine after all. */
function HeldCard({ batch, held }: { batch: ProductionBatch; held: Piece[] }) {
  const { addPieces } = useProduction()
  const { showToast } = useToast()
  const [counts, setCounts] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save() {
    const items = held
      .map((p) => ({ category_id: p.category_id, size: p.size, quantity: Number(counts[pieceKey(p)]) || 0, recovered: true, max: p.quantity }))
      .filter((i) => i.quantity !== 0)
    const problem = countError(items) ?? (items.some((i) => i.quantity > i.max) ? 'That is more than the held pieces.' : null)
    setError(problem)
    if (problem) return
    setSaving(true)
    try {
      await addPieces(batch.id, 'quality', todayISO(), items.map(({ max: _max, ...item }) => item))
      showToast('success', `Added: ${sumPieces(items)} pieces`)
      setCounts({})
    } catch (err) {
      setError(errorMessage(err, 'Not saved. Try again.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="card space-y-4 border-2 border-neon-red/40">
      <p className="flex items-center gap-2 text-xl font-bold text-neon-red"><PackagePlus size={28} /> Held pieces</p>
      <div className="grid grid-cols-[1fr_4.5rem_6.5rem] gap-2 text-center text-xs font-bold text-slate-400">
        <span />
        <span>Held</span>
        <span className="text-neon-green">Now OK</span>
      </div>
      {held.map((p) => (
        <div key={pieceKey(p)} className="grid grid-cols-[1fr_4.5rem_6.5rem] items-center gap-2">
          <PieceLabel piece={p} />
          <span className="text-center text-3xl font-bold text-white">{p.quantity}</span>
          <NumberBox label={`Held ${p.size ?? p.category_id} now OK`} tone="green" value={counts[pieceKey(p)] ?? ''} onChange={(v) => setCounts((c) => ({ ...c, [pieceKey(p)]: v }))} />
        </div>
      ))}
      {error && <p role="alert" className="text-center text-lg font-bold text-neon-red">{error}</p>}
      <button className="btn-primary w-full py-4 text-xl" disabled={saving} onClick={save}><Plus size={26} /> {saving ? 'Saving…' : 'Add to team'}</button>
    </div>
  )
}

/** Everything about one team, with only the actions `stage` is responsible for. Without a stage it is the owner's view. */
export function TeamPage({ batch, stage, onBack }: { batch: ProductionBatch; stage?: ProductionStage | 'warehouse'; onBack: () => void }) {
  const { role, entriesByBatch, categories, payments, completeTeam, setPicture } = useProduction()
  const { showToast } = useToast()
  const article = useArticle(batch)
  const [completing, setCompleting] = useState(false)
  const [busy, setBusy] = useState(false)
  // The braces matter: newer browsers return a promise from scrollTo, which React would take for a clean-up.
  useEffect(() => { window.scrollTo(0, 0) }, [])

  const entries = entriesByBatch.get(batch.id) ?? []
  const work = stage && stage !== 'warehouse' ? stage : null
  const mayWork = work !== null && canEnter(role, work)
  const receive = stage ? toReceive(batch, entries, RECEIVES[stage]) : []
  const available = work ? availableFor(batch, entries, categories, work) : []
  const held = heldPieces(entries, categories)
  const isTeam = batch.batch_type === 'team'
  const cutPieces = sumPieces(entries.filter((e) => e.stage === 'cutting'))
  const uncut = work === 'cutting' ? sumPieces(available) : 0
  const payment = payments.find((p) => p.batch_id === batch.id)
  const mayReopen = role === 'owner' && !stage && batch.completed_at && !entries.some((e) => e.stage === 'cutting' && e.status === 'verified')

  async function act(action: () => Promise<void>, done: string) {
    setBusy(true)
    try {
      await action()
      showToast('success', done)
      setCompleting(false)
    } catch (err) {
      showToast('error', errorMessage(err, 'Not saved. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <button type="button" className="btn-secondary px-5 py-3 text-lg" onClick={onBack}><ArrowLeft size={24} /> Back</button>

      <div className={`overflow-hidden rounded-2xl border-2 bg-base-900/60 ${isTeam ? 'border-white/10' : 'border-neon-red/50'}`}>
        <BatchPicture batch={batch} className={batch.picture_path ? 'h-64 w-full' : 'h-28 w-full'} />
        <div className="flex items-start justify-between gap-3 p-4">
          <div>
            <h2 className={`text-3xl font-bold ${isTeam ? 'text-white' : 'text-neon-red'}`}>{batchName(batch)}</h2>
            <p className="mt-1 flex items-center gap-2 text-base text-slate-300">
              {batch.colour && <ColourDot colour={batch.colour} />}
              {isTeam ? [article, batch.colour].filter(Boolean).join(' · ') : 'Urgent work'}
            </p>
            <p className="text-sm text-slate-400">{formatDate(batch.cut_date)}{batch.notes && ` · ${batch.notes}`}</p>
          </div>
          {isTeam && (
            <span className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-bold ${batch.completed_at ? 'bg-neon-green/15 text-neon-green' : 'bg-neon-amber/15 text-neon-amber'}`}>
              {batch.completed_at ? 'Complete' : 'Open'}
            </span>
          )}
        </div>
      </div>

      {isTeam && !batch.picture_path && mayWork && (work === 'sublimation' || work === 'cutting') && (
        <PictureButtons disabled={busy} onPick={(file) => act(() => setPicture(batch.id, file), 'Picture saved')} />
      )}

      {mayWork && <WrongCounts entries={entries.filter((e) => e.stage === work && e.status === 'disputed')} />}
      {receive.length > 0 && <ReceiveCard batch={batch} entries={receive} />}
      {work && available.length > 0 && <WorkCard batch={batch} stage={work} available={available} />}
      {work === 'cutting' && mayWork && isTeam && batch.start_stage === 'cutting' && !batch.completed_at && <AddCutPieces batch={batch} />}
      {work === 'quality' && mayWork && held.length > 0 && <HeldCard batch={batch} held={held} />}

      {work === 'cutting' && mayWork && isTeam && !batch.completed_at && cutPieces > 0 && (
        <button
          className="flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-neon-green/60 bg-neon-green/15 py-5 text-xl font-bold text-neon-green"
          onClick={() => setCompleting(true)}
        >
          <CheckCheck size={28} /> Team complete
        </button>
      )}

      <FlowTable batch={batch} />
      {payment && (stage === undefined || stage === 'stitching' || stage === 'clipping' || stage === 'quality') && (
        <PaymentLine payment={payment} view={role === 'owner' ? 'owner' : 'department'} />
      )}

      {mayReopen && (
        <button className="btn-secondary w-full" disabled={busy} onClick={() => act(() => completeTeam(batch.id, false), `${batchName(batch)} is open again`)}>
          <LockOpen size={16} /> Open this team again for cutting
        </button>
      )}

      <Modal open={completing} onClose={() => setCompleting(false)} title={`${batchName(batch)} complete?`} maxWidth="max-w-sm">
        <div className="space-y-5 text-center">
          <p className="text-5xl font-bold text-white">{cutPieces}</p>
          <p className="text-lg text-slate-300">Pieces, border and thread are all here?</p>
          {uncut > 0 && <p className="text-lg font-bold text-neon-red">{uncut} printed pieces are not cut.</p>}
          <button className="btn-primary w-full py-5 text-xl" disabled={busy} onClick={() => act(() => completeTeam(batch.id, true), 'Sent to stitching')}>
            <CheckCheck size={26} /> Yes, send to stitching
          </button>
          <button className="btn-secondary w-full py-4 text-lg" onClick={() => setCompleting(false)}>Not yet</button>
        </div>
      </Modal>
    </div>
  )
}
