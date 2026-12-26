import { useMemo, useState } from 'react'
import { Check, ClipboardCheck, Clock, Flame, ListChecks, PackageOpen, Pencil, Plus, Shirt, Users, X } from 'lucide-react'
import { useProduction } from '@/context/ProductionContext'
import { Modal } from '@/components/ui/Modal'
import { CategoryIcon } from './CategoryIcon'
import { NewBatchForm } from './NewBatchForm'
import { BigTabs, Empty, NumberBox, type BigTab } from './parts'
import { VerifyList } from './VerifyList'
import { WorkCard } from './WorkCard'
import { availableFor, batchName, canEnter, STAGE_LABELS, type ProductionEntry, type ProductionStage } from '@/lib/production'
import { errorMessage, formatDate, todayISO } from '@/lib/utils'

const RECENT = 40
/** What each department counts in before it starts. Cutting and clipping just start working. */
const RECEIVES: Partial<Record<ProductionStage, ProductionStage[]>> = { stitching: ['cutting'], quality: ['stitching', 'clipping'] }

function EditEntryModal({ entry, isFirstStage, onClose }: { entry: ProductionEntry; isFirstStage: boolean; onClose: () => void }) {
  const { categoryName, changeEntry } = useProduction()
  const [quantity, setQuantity] = useState(String(entry.quantity))
  const [rejected, setRejected] = useState(String(entry.rejected))
  const [missing, setMissing] = useState(String(entry.missing))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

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
    { label: 'Rejected', value: rejected, set: setRejected, tone: 'red' as const, show: entry.stage === 'quality' },
    { label: 'Missing', value: missing, set: setMissing, tone: 'red' as const, show: entry.missing > 0 },
  ]

  return (
    <Modal open onClose={onClose} title={categoryName(entry.category_id)} maxWidth="max-w-sm">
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
              const short = entry.status === 'disputed' && !isFirstStage ? Math.max(0, entry.quantity - Number(quantity)) : 0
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

const STATUS = {
  verified: { icon: Check, label: 'Received', color: 'bg-neon-green/15 text-neon-green' },
  pending: { icon: Clock, label: 'Waiting', color: 'bg-neon-amber/15 text-neon-amber' },
  disputed: { icon: X, label: 'Wrong count', color: 'bg-neon-red/15 text-neon-red' },
}

export function StagePanel({ stage }: { stage: ProductionStage }) {
  const { role, batches, entries, entriesByBatch, categoryName } = useProduction()
  const [editing, setEditing] = useState<ProductionEntry | null>(null)
  const [date, setDate] = useState(todayISO())
  const [formKey, setFormKey] = useState(0)
  const mayEnter = canEnter(role, stage)
  const receives = RECEIVES[stage]

  const work = useMemo(
    () =>
      batches
        .map((batch) => ({ batch, available: availableFor(entriesByBatch.get(batch.id) ?? [], stage) }))
        .filter((r) => r.available.size > 0)
        .sort((a, b) => Number(b.batch.batch_type === 'urgent') - Number(a.batch.batch_type === 'urgent') || a.batch.id - b.batch.id),
    [batches, entriesByBatch, stage]
  )
  const own = useMemo(() => entries.filter((e) => e.stage === stage), [entries, stage])
  const wrong = own.filter((e) => e.status === 'disputed')
  const batchById = useMemo(() => new Map(batches.map((b) => [b.id, b])), [batches])
  const toReceive = receives ? entries.filter((e) => receives.includes(e.stage) && e.status === 'pending' && e.quantity > 0).length : 0

  const list: BigTab = { key: 'list', label: 'List', icon: ListChecks }
  const tabs: BigTab[] =
    stage === 'sublimation'
      ? [{ key: 'new', label: 'New', icon: Plus }, list]
      : stage === 'cutting'
        ? [{ key: 'work', label: 'Urgent', icon: Flame, count: work.length }, { key: 'new', label: 'Team', icon: Users }, list]
        : [
            ...(receives ? [{ key: 'receive', label: 'Receive', icon: PackageOpen, count: toReceive }] : []),
            { key: 'work', label: 'Work', icon: stage === 'quality' ? ClipboardCheck : Shirt, count: work.length },
            list,
          ]
  const [tab, setTab] = useState(() => (stage === 'sublimation' ? 'new' : receives && toReceive > 0 ? 'receive' : 'work'))

  function entryName(e: ProductionEntry) {
    const batch = batchById.get(e.batch_id)
    return batch ? batchName(batch) : '—'
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {mayEnter && wrong.map((e) => (
        <button key={e.id} type="button" onClick={() => setEditing(e)} className="flex w-full items-center gap-3 rounded-2xl border-2 border-neon-red bg-neon-red/10 p-3 text-left">
          <CategoryIcon name={categoryName(e.category_id)} />
          <span className="flex-1">
            <span className="block text-lg font-bold text-white">{entryName(e)}: {e.quantity}</span>
            <span className="block text-base font-bold text-neon-red">{e.dispute_note}</span>
          </span>
          <Pencil size={26} className="text-neon-red" />
        </button>
      ))}

      <BigTabs tabs={tabs} active={tab} onChange={setTab} />

      {tab === 'receive' && receives && <VerifyList stages={receives} />}

      {tab === 'new' && (
        <NewBatchForm key={formKey} type={stage === 'sublimation' ? 'urgent' : 'team'} onSaved={() => { setFormKey((k) => k + 1); setTab('list') }} />
      )}

      {tab === 'work' && (
        work.length === 0 ? (
          <Empty icon={Check} text="No work waiting" />
        ) : (
          <div className="space-y-4">
            {mayEnter && <input type="date" aria-label="Date of this work" className="input-field" max={todayISO()} value={date} onChange={(e) => setDate(e.target.value)} />}
            {work.map(({ batch, available }) => (
              <WorkCard key={batch.id} batch={batch} stage={stage} available={available} date={date} canEnter={mayEnter} />
            ))}
          </div>
        )
      )}

      {tab === 'list' && (
        own.length === 0 ? (
          <Empty icon={ListChecks} text={`No ${STAGE_LABELS[stage].toLowerCase()} yet`} />
        ) : (
          <div className="space-y-2">
            {own.slice(0, RECENT).map((e) => {
              const status = STATUS[e.status]
              const editable = mayEnter && e.bill_id === null && (e.status !== 'verified' || role === 'owner')
              return (
                <div key={e.id} className="card flex items-center gap-3 p-3">
                  <CategoryIcon name={categoryName(e.category_id)} size={38} />
                  <div className="min-w-0 flex-1">
                    <p className="text-base text-slate-300"><strong className="text-2xl text-white">{e.quantity}</strong> {categoryName(e.category_id)}</p>
                    <p className="text-sm text-slate-400">
                      {entryName(e)} · {formatDate(e.entry_date)}{role === 'owner' && ` · ${e.created_by_name}`}
                    </p>
                    {(e.rejected > 0 || e.missing > 0) && (
                      <p className="text-sm font-bold text-neon-red">{[e.rejected > 0 && `${e.rejected} rejected`, e.missing > 0 && `${e.missing} missing`].filter(Boolean).join(' · ')}</p>
                    )}
                  </div>
                  <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${status.color}`} title={status.label} role="img" aria-label={status.label}>
                    <status.icon size={22} />
                  </span>
                  {editable && (
                    <button className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-white/10 text-slate-300" aria-label="Change this entry" onClick={() => setEditing(e)}>
                      <Pencil size={20} />
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        )
      )}

      {editing && (
        <EditEntryModal
          entry={editing}
          isFirstStage={stage === 'sublimation' || (stage === 'cutting' && batchById.get(editing.batch_id)?.batch_type === 'team')}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  )
}
