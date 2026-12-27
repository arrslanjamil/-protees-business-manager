import type { LucideIcon } from 'lucide-react'
import { useProduction } from '@/context/ProductionContext'
import { CategoryIcon } from './CategoryIcon'
import { classNames } from '@/lib/utils'

export interface BigTab {
  key: string
  label: string
  icon: LucideIcon
  count?: number
}

export function BigTabs({ tabs, active, onChange }: { tabs: BigTab[]; active: string; onChange: (key: string) => void }) {
  return (
    <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
      {tabs.map(({ key, label, icon: Icon, count }) => (
        <button
          key={key}
          type="button"
          aria-pressed={active === key}
          onClick={() => onChange(key)}
          className={classNames(
            'relative flex flex-col items-center gap-1.5 rounded-2xl border-2 px-1 py-4 font-bold transition',
            tabs.length > 3 ? 'text-sm' : 'text-base',
            active === key ? 'border-neon-cyan bg-neon-cyan/10 text-neon-cyan' : 'border-white/10 bg-base-900/60 text-slate-400'
          )}
        >
          <Icon size={30} />
          {label}
          {Boolean(count) && (
            <span className="absolute -right-1 -top-2 flex h-7 min-w-7 items-center justify-center rounded-full bg-neon-red px-1.5 text-sm font-bold text-base-950">{count}</span>
          )}
        </button>
      ))}
    </div>
  )
}

export function NumberBox({ label, value, onChange, tone = 'cyan' }: { label: string; value: string; onChange: (v: string) => void; tone?: 'cyan' | 'green' | 'red' | 'amber' }) {
  const border = { cyan: 'border-neon-cyan/50', green: 'border-neon-green/60', red: 'border-neon-red/60', amber: 'border-neon-amber/60' }[tone]
  return (
    <input
      type="number"
      inputMode="numeric"
      min={0}
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`h-16 w-full rounded-2xl border-2 bg-base-900/60 text-center text-2xl font-bold text-white outline-none focus:border-white ${border}`}
    />
  )
}

/** A size is enough on a team's page, where the article is shown at the top; urgent work shows the article. */
export function PieceLabel({ piece }: { piece: { category_id: number; size: string | null } }) {
  const { categoryName } = useProduction()
  if (piece.size) return <span className="text-2xl font-bold text-neon-cyan">{piece.size}</span>
  return (
    <span className="flex min-w-0 flex-col items-start">
      <CategoryIcon name={categoryName(piece.category_id)} />
      <span className="text-sm font-bold leading-tight text-white">{categoryName(piece.category_id)}</span>
    </span>
  )
}

export function Empty({ icon: Icon, text }: { icon: LucideIcon; text: string }) {
  return (
    <div className="flex flex-col items-center gap-3 py-14 text-slate-500">
      <Icon size={48} />
      <p className="text-lg">{text}</p>
    </div>
  )
}
