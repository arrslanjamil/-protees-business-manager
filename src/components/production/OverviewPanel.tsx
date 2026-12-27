import { useMemo } from 'react'
import { Check, Flame, LockOpen, PackageSearch, Printer, Users } from 'lucide-react'
import { useProduction } from '@/context/ProductionContext'
import { useOpenTeam } from './StagePanel'
import { TeamBoard, TileStatus } from './TeamBoard'
import { TeamPage } from './TeamPage'
import { batchFlow, currentStage, shortPieces, STAGE_LABELS, sumPieces } from '@/lib/production'
import { todayISO } from '@/lib/utils'

const SHOWN = 60

/** The owner's view: how much was started, how much is made, and what is stuck in between. */
export function OverviewPanel() {
  const { batches, entriesByBatch, categories } = useProduction()
  const { openBatch, openTeam } = useOpenTeam()
  const rows = useMemo(
    () =>
      batches.map((batch) => {
        const flow = batchFlow(batch, entriesByBatch.get(batch.id) ?? [], categories)
        const stage = batch.batch_type === 'team' ? currentStage(batch, entriesByBatch.get(batch.id) ?? []) : null
        const own = entriesByBatch.get(batch.id) ?? []
        const printing = sumPieces(shortPieces(batch, own, categories, 'cutting'))
        const short = sumPieces(shortPieces(batch, own, categories, 'stitching'))
        return { batch, printing, short, place: stage && (stage === 'warehouse' ? 'Warehouse' : STAGE_LABELS[stage]), started: sumPieces(flow), left: flow.reduce((sum, r) => sum + r.remaining, 0) }
      }),
    [batches, entriesByBatch, categories]
  )

  if (openBatch) return <TeamPage key={openBatch.id} batch={openBatch} onBack={() => openTeam(null)} />
  if (batches.length === 0) return <p className="text-sm text-slate-500">Nothing started yet. The first sublimation or cutting entry shows up here.</p>

  const today = todayISO()
  const groups = [
    { label: 'Urgent today', icon: Flame, color: 'text-neon-red', rows: rows.filter((r) => r.batch.batch_type === 'urgent' && r.batch.cut_date === today) },
    { label: 'Urgent, earlier days', icon: Flame, color: 'text-neon-amber', rows: rows.filter((r) => r.batch.batch_type === 'urgent' && r.batch.cut_date !== today && r.left > 0) },
    { label: 'Teams not finished', icon: Users, color: 'text-neon-cyan', rows: rows.filter((r) => r.batch.batch_type === 'team' && r.left > 0) },
  ]

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        {groups.map(({ label, icon: Icon, color, rows: group }) => {
          const started = group.reduce((sum, r) => sum + r.started, 0)
          const left = group.reduce((sum, r) => sum + r.left, 0)
          return (
            <div key={label} className="card space-y-3">
              <p className={`flex items-center gap-2 text-sm font-bold ${color}`}><Icon size={18} /> {label}</p>
              <div className="grid grid-cols-3 text-center">
                {[['Started', started, 'text-white'], ['Made', started - left, 'text-neon-green'], ['Left', left, left > 0 ? 'text-neon-red' : 'text-white']].map(([name, qty, tone]) => (
                  <div key={name}>
                    <p className={`text-2xl font-bold ${tone}`}>{qty}</p>
                    <p className="text-xs text-slate-500">{name}</p>
                  </div>
                ))}
              </div>
            </div>
          )
        })}
      </div>
      <TeamBoard
        onOpen={openTeam}
        tiles={rows.slice(0, SHOWN).map(({ batch, printing, short, place, started, left }) => ({
          batch,
          status: (
            <>
              {place && <TileStatus tone="amber"><LockOpen size={18} /> In {place.toLowerCase()}</TileStatus>}
              {printing > 0 && <TileStatus tone="red"><Printer size={18} /> {printing} printing again</TileStatus>}
              {short > 0 && <TileStatus tone="red"><PackageSearch size={18} /> {short} short</TileStatus>}
              {left > 0 ? <TileStatus tone="red">{left} of {started} left</TileStatus> : <TileStatus tone="green"><Check size={20} /> {started} made</TileStatus>}
            </>
          ),
        }))}
      />
      {rows.length > SHOWN && <p className="text-center text-xs text-slate-500">Showing the latest {SHOWN} of {rows.length}.</p>}
    </div>
  )
}
