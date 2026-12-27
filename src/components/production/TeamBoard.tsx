import type { ReactNode } from 'react'
import { BatchPicture, ColourDot, useArticle } from './BatchHeader'
import { batchName, fabricName, type ProductionBatch } from '@/lib/production'

export interface Tile {
  batch: ProductionBatch
  /** Short status under the name, e.g. "Receive 40". */
  status?: ReactNode
}

function TeamTile({ batch, status, onOpen }: Tile & { onOpen: (id: number) => void }) {
  const article = useArticle(batch)
  const urgent = batch.batch_type === 'urgent'
  return (
    <button type="button" onClick={() => onOpen(batch.id)} className={`overflow-hidden rounded-2xl border-2 bg-base-900/60 text-left ${urgent ? 'border-neon-red/50' : 'border-white/10'}`}>
      <BatchPicture batch={batch} className="h-32 w-full" />
      <span className="block space-y-1 p-3">
        <span className={`block text-xl font-bold leading-tight ${urgent ? 'text-neon-red' : 'text-white'}`}>{batchName(batch)}</span>
        {!urgent && (
          <span className="flex items-center gap-1.5 text-sm text-slate-400">
            {batch.colour && <ColourDot colour={batch.colour} />}
            {[article, fabricName(batch)].filter(Boolean).join(' · ')}
          </span>
        )}
        {status}
      </span>
    </button>
  )
}

/** Teams as photos: operators find their work by looking, then tap it. */
export function TeamBoard({ tiles, onOpen }: { tiles: Tile[]; onOpen: (id: number) => void }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {tiles.map((t) => <TeamTile key={t.batch.id} {...t} onOpen={onOpen} />)}
    </div>
  )
}

export function TileStatus({ tone, children }: { tone: 'amber' | 'cyan' | 'red' | 'green'; children: ReactNode }) {
  const color = { amber: 'text-neon-amber', cyan: 'text-neon-cyan', red: 'text-neon-red', green: 'text-neon-green' }[tone]
  return <span className={`flex items-center gap-1.5 text-base font-bold ${color}`}>{children}</span>
}
