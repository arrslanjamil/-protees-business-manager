import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Loader2, RefreshCw } from 'lucide-react'
import { ProductionProvider, useProduction } from '@/context/ProductionContext'
import { BillPanel } from '@/components/production/BillPanel'
import { LoginsPanel } from '@/components/production/LoginsPanel'
import { OverviewPanel } from '@/components/production/OverviewPanel'
import { PaymentsPanel } from '@/components/production/PaymentsPanel'
import { RatesPanel } from '@/components/production/RatesPanel'
import { StagePanel } from '@/components/production/StagePanel'
import { WarehousePanel } from '@/components/production/WarehousePanel'
import { classNames } from '@/lib/utils'
import { CLIPPING_OPEN } from '@/lib/production'

const TABS = [
  { key: 'overview', label: 'Overview', render: () => <OverviewPanel /> },
  { key: 'sublimation', label: 'Sublimation', render: () => <StagePanel key="sublimation" stage="sublimation" /> },
  { key: 'cutting', label: 'Cutting', render: () => <StagePanel key="cutting" stage="cutting" /> },
  { key: 'stitching', label: 'Stitching', render: () => <StagePanel key="stitching" stage="stitching" /> },
  { key: 'clipping', label: 'Clipping', render: () => <StagePanel key="clipping" stage="clipping" /> },
  { key: 'quality', label: 'Quality', render: () => <StagePanel key="quality" stage="quality" /> },
  { key: 'warehouse', label: 'Warehouse', render: () => <WarehousePanel /> },
  { key: 'payments', label: 'Payments', render: () => <PaymentsPanel view="owner" /> },
  { key: 'bill', label: 'Weekly Bill', render: () => <BillPanel /> },
  { key: 'rates', label: 'Rates', render: () => <RatesPanel /> },
  { key: 'logins', label: 'Logins', render: () => <LoginsPanel /> },
]

const OPEN_TABS = TABS.filter((t) => CLIPPING_OPEN || t.key !== 'clipping')

function ProductionContent() {
  const { loading, error, refresh } = useProduction()
  const [tab, setTab] = useState('overview')
  const [, setParams] = useSearchParams()

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <Link to="/protees-unit" className="mb-2 inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white">
            <ArrowLeft size={13} /> Protees Unit
          </Link>
          <h1 className="font-display text-2xl font-bold text-white">Unit Production</h1>
        </div>
        <button className="btn-secondary" onClick={refresh}><RefreshCw size={15} /> Refresh</button>
      </div>
      <div className="flex flex-wrap gap-2">
        {OPEN_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => { setTab(t.key); setParams({}, { replace: true }) }}
            className={classNames(
              'shrink-0 rounded-xl border px-3 py-2 text-xs font-semibold transition',
              tab === t.key ? 'border-neon-cyan/50 bg-neon-cyan/10 text-neon-cyan' : 'border-white/10 bg-base-900/60 text-slate-400 hover:text-slate-200'
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      {error && <p role="alert" className="text-sm text-neon-red">{error}</p>}
      {loading ? <Loader2 size={24} className="mx-auto animate-spin text-neon-cyan" /> : OPEN_TABS.find((t) => t.key === tab)?.render()}
    </div>
  )
}

export function ProductionPage() {
  return (
    <ProductionProvider role="owner">
      <ProductionContent />
    </ProductionProvider>
  )
}
