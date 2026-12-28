import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Check, ClipboardCheck, Clock, Flame, ListChecks, LockOpen, PackageOpen, PackageSearch, PackageX, Pencil, Plus, Printer, Shirt, Users, Wallet, X } from 'lucide-react'
import { useProduction } from '@/context/ProductionContext'
import { CategoryIcon } from './CategoryIcon'
import { EditEntryModal, isEditable, WrongCounts } from './EditEntryModal'
import { TeamForm, UrgentForm } from './NewBatchForm'
import { BigTabs, Empty, type BigTab } from './parts'
import { PaymentsPanel } from './PaymentsPanel'
import { ShortCard, ShortTeams } from './ShortPieces'
import { TeamBoard, TileStatus, type Tile } from './TeamBoard'
import { TeamPage } from './TeamPage'
import { WorkCard } from './WorkCard'
import { availableFor, batchName, canEnter, heldPieces, isClosed, RECEIVES, STAGE_LABELS, shortPieces, sumPieces, toReceive, type ProductionEntry, type ProductionStage } from '@/lib/production'
import { formatDate, todayISO } from '@/lib/utils'

const RECENT = 40
const CLOSED_SHOWN = 12

const STATUS = {
  verified: { icon: Check, label: 'Received', color: 'bg-neon-green/15 text-neon-green' },
  pending: { icon: Clock, label: 'Waiting', color: 'bg-neon-amber/15 text-neon-amber' },
  disputed: { icon: X, label: 'Wrong count', color: 'bg-neon-red/15 text-neon-red' },
}

/** The open team lives in the address, so the phone's own back button closes it. */
export function useOpenTeam() {
  const { batches } = useProduction()
  const [params, setParams] = useSearchParams()
  const id = Number(params.get('team'))
  return {
    openBatch: batches.find((b) => b.id === id),
    openTeam: (batchId: number | null) => setParams(batchId === null ? {} : { team: String(batchId) }),
  }
}

function EntryList({ stage }: { stage: ProductionStage }) {
  const { role, batches, entries, categoryName } = useProduction()
  const [editing, setEditing] = useState<ProductionEntry | null>(null)
  const batchById = useMemo(() => new Map(batches.map((b) => [b.id, b])), [batches])
  const own = useMemo(() => entries.filter((e) => e.stage === stage), [entries, stage])
  if (own.length === 0) return <Empty icon={ListChecks} text={`No ${STAGE_LABELS[stage].toLowerCase()} yet`} />

  return (
    <div className="space-y-2">
      {own.slice(0, RECENT).map((e) => {
        const status = STATUS[e.status]
        const batch = batchById.get(e.batch_id)
        return (
          <div key={e.id} className="card flex items-center gap-3 p-3">
            <CategoryIcon name={categoryName(e.category_id)} size={38} />
            <div className="min-w-0 flex-1">
              <p className="text-base text-slate-300">
                <strong className="text-2xl text-white">{e.quantity}</strong> {categoryName(e.category_id)} {e.size && <strong className="text-neon-cyan">{e.size}</strong>}
              </p>
              <p className="text-sm text-slate-400">
                {batch && batchName(batch)} · {formatDate(e.entry_date)}{role === 'owner' && ` · ${e.created_by_name}`}
              </p>
              {(e.rejected > 0 || e.missing > 0) && (
                <p className="text-sm font-bold text-neon-red">{[e.rejected > 0 && `${e.rejected} rejected`, e.missing > 0 && `${e.missing} held`].filter(Boolean).join(' · ')}</p>
              )}
              {e.remake && <p className="text-sm font-bold text-neon-green">{stage === 'sublimation' ? 'Printed again' : 'Made again'}</p>}
              {e.recovered && <p className="text-sm font-bold text-neon-green">Held pieces added</p>}
            </div>
            <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${status.color}`} title={status.label} role="img" aria-label={status.label}>
              <status.icon size={22} />
            </span>
            {canEnter(role, stage) && isEditable(e, batch, role) && (
              <button className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-white/10 text-slate-300" aria-label="Change this entry" onClick={() => setEditing(e)}>
                <Pencil size={20} />
              </button>
            )}
          </div>
        )
      })}
      {editing && <EditEntryModal entry={editing} batch={batchById.get(editing.batch_id)} onClose={() => setEditing(null)} />}
    </div>
  )
}

export function StagePanel({ stage }: { stage: ProductionStage }) {
  const { role, batches, entries, entriesByBatch, categories } = useProduction()
  const { openBatch, openTeam } = useOpenTeam()
  const [formKey, setFormKey] = useState(0)
  const [adding, setAdding] = useState(false)
  const [justAdded, setJustAdded] = useState<number | null>(null)
  const mayEnter = canEnter(role, stage)

  const board = useMemo(
    () =>
      batches
        .map((batch) => {
          const own = entriesByBatch.get(batch.id) ?? []
          return {
            batch,
            available: availableFor(batch, own, categories, stage),
            receive: sumPieces(toReceive(batch, own, RECEIVES[stage])),
            held: sumPieces(heldPieces(batch, own, categories)),
            short: sumPieces(shortPieces(batch, own, categories, 'stitching')),
            printing: sumPieces(shortPieces(batch, own, categories, 'cutting')),
            done: sumPieces(own.filter((e) => e.stage === stage)),
            closed: batch.batch_type === 'team' && isClosed(batch, own, stage),
          }
        })
        .sort((a, b) => Number(b.batch.batch_type === 'urgent') - Number(a.batch.batch_type === 'urgent') || a.batch.id - b.batch.id),
    [batches, entriesByBatch, categories, stage]
  )
  const todo = board.filter((r) => r.receive > 0 || r.available.length > 0 || (stage === 'stitching' && r.short > 0))
  const urgentCuts = board.filter((r) => r.batch.batch_type === 'urgent' && r.available.length > 0)
  const openTeams = board.filter((r) => r.batch.batch_type === 'team' && !r.closed)
  const closedTeams = board.filter((r) => r.closed).reverse()
  const printAgain = (type: 'urgent' | 'team') => board.filter((r) => r.printing > 0 && r.batch.batch_type === type)
  const held = board.filter((r) => r.held > 0)

  const list: BigTab = { key: 'list', label: 'List', icon: ListChecks }
  const payments: BigTab = { key: 'payments', label: 'Payments', icon: Wallet }
  const tabs: BigTab[] = {
    sublimation: [{ key: 'urgent-form', label: 'Urgent', icon: Flame, count: printAgain('urgent').length }, { key: 'team-form', label: 'Team', icon: Users, count: printAgain('team').length }, list],
    cutting: [{ key: 'urgent', label: 'Urgent', icon: Flame, count: urgentCuts.length }, { key: 'teams', label: 'Teams', icon: Users, count: openTeams.length + board.filter((r) => r.short > 0).length }, list],
    stitching: [{ key: 'work', label: 'Work', icon: Shirt, count: todo.length }, payments, list],
    clipping: [{ key: 'work', label: 'Work', icon: Shirt, count: todo.length }, list],
    quality: [{ key: 'work', label: 'Work', icon: ClipboardCheck, count: todo.length }, { key: 'held', label: 'Held', icon: PackageX, count: held.length }, payments, list],
  }[stage]
  const [tab, setTab] = useState(tabs[0].key)

  if (openBatch) return <TeamPage key={openBatch.id} batch={openBatch} stage={stage} askToClose={justAdded === openBatch.id} onBack={() => { setJustAdded(null); openTeam(null) }} />

  const workTiles: Tile[] = todo.map((r) => ({
    batch: r.batch,
    status: (
      <>
        {r.receive > 0 && <TileStatus tone="amber"><PackageOpen size={20} /> Receive {r.receive}</TileStatus>}
        {r.available.length > 0 && <TileStatus tone="cyan"><Shirt size={20} /> {sumPieces(r.available)} to do</TileStatus>}
        {stage === 'stitching' && r.short > 0 && <TileStatus tone="red"><PackageSearch size={20} /> {r.short} short</TileStatus>}
      </>
    ),
  }))

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {mayEnter && <WrongCounts entries={entries.filter((e) => e.stage === stage && e.status === 'disputed')} />}
      {stage === 'cutting' && <ShortTeams onOpen={openTeam} />}
      <BigTabs tabs={tabs} active={tab} onChange={(key) => { setTab(key); setAdding(false) }} />

      {(tab === 'urgent-form' || tab === 'team-form') && printAgain(tab === 'urgent-form' ? 'urgent' : 'team').map(({ batch }) => (
        <ShortCard key={batch.id} batch={batch} at="cutting" view={mayEnter ? 'make' : 'look'} showHeader />
      ))}
      {tab === 'urgent-form' && <UrgentForm key={formKey} onSaved={() => { setFormKey((k) => k + 1); setTab('list') }} />}
      {tab === 'team-form' && <TeamForm startStage="sublimation" onSaved={openTeam} />}

      {tab === 'urgent' && (
        urgentCuts.length + printAgain('urgent').length === 0 ? <Empty icon={Check} text="No urgent work" /> : urgentCuts.map(({ batch, available }) => (
          <div key={batch.id} className="space-y-2">
            {batch.cut_date < todayISO() && <p className="flex items-center gap-2 text-lg font-bold text-neon-red"><Clock size={22} /> Late</p>}
            <WorkCard batch={batch} stage={stage} available={available} showHeader />
          </div>
        ))
      )}

      {tab === 'urgent' && urgentCuts.length > 1 && (
        <p className="card flex items-center justify-between text-2xl font-bold text-white">
          All urgent <span className="text-4xl text-neon-amber">{urgentCuts.reduce((sum, r) => sum + sumPieces(r.available), 0)}</span>
        </p>
      )}

      {tab === 'urgent' && printAgain('urgent').map(({ batch }) => (
        <ShortCard key={batch.id} batch={batch} at="cutting" view={mayEnter ? 'report' : 'look'} showHeader />
      ))}

      {tab === 'teams' && (adding ? (
        <TeamForm startStage="cutting" onSaved={(id) => { setAdding(false); setJustAdded(id); openTeam(id) }} />
      ) : (
        <>
          {mayEnter && <button className="btn-primary w-full py-5 text-xl" onClick={() => setAdding(true)}><Plus size={28} /> Add team</button>}
          <TeamBoard
            onOpen={openTeam}
            tiles={openTeams.map((r) => ({
              batch: r.batch,
              status: r.printing > 0
                ? <TileStatus tone="red"><Printer size={20} /> {r.printing} printing again</TileStatus>
                : r.available.length > 0
                ? <TileStatus tone="cyan"><Shirt size={20} /> {sumPieces(r.available)} to cut</TileStatus>
                : <TileStatus tone="amber"><LockOpen size={20} /> {r.done} cut, not sent</TileStatus>,
            }))}
          />
        </>
      ))}

      {tab === 'work' && (workTiles.length === 0 ? <Empty icon={Check} text="No work waiting" /> : <TeamBoard tiles={workTiles} onOpen={openTeam} />)}
      {((tab === 'teams' && !adding) || tab === 'work') && closedTeams.length > 0 && (
        <>
          <h2 className="flex items-center gap-2 pt-3 text-xl font-bold text-neon-green"><Check size={26} /> Closed</h2>
          <TeamBoard
            onOpen={openTeam}
            tiles={closedTeams.slice(0, CLOSED_SHOWN).map((r) => ({ batch: r.batch, status: <TileStatus tone="green"><Check size={20} /> {r.done} {stage === 'quality' ? 'passed' : 'done'}</TileStatus> }))}
          />
        </>
      )}
      {tab === 'held' && (
        held.length === 0 ? <Empty icon={Check} text="No held pieces" /> : (
          <TeamBoard onOpen={openTeam} tiles={held.map((r) => ({ batch: r.batch, status: <TileStatus tone="red"><PackageX size={20} /> {r.held} held</TileStatus> }))} />
        )
      )}
      {tab === 'payments' && <PaymentsPanel view="department" mayAuthorise={stage === 'quality' && mayEnter} />}
      {tab === 'list' && <EntryList stage={stage} />}
    </div>
  )
}
