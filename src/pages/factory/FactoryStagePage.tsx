import { Loader2, RefreshCw } from 'lucide-react'
import { useProduction } from '@/context/ProductionContext'
import { RequireFactoryRole } from '@/components/factory/RequireFactoryRole'
import { StagePanel } from '@/components/production/StagePanel'
import { WarehousePanel } from '@/components/production/WarehousePanel'
import type { FactoryRole } from '@/lib/factoryTypes'
import { STAGE_LABELS, type ProductionStage } from '@/lib/production'

const STAGE_ROLE: Record<ProductionStage | 'warehouse', FactoryRole> = {
  sublimation: 'sublimation_head',
  cutting: 'cutting_head',
  stitching: 'stitching_head',
  clipping: 'stitching_head',
  quality: 'quality_head',
  warehouse: 'store_manager',
}

export function FactoryStagePage({ stage }: { stage: ProductionStage | 'warehouse' }) {
  const { loading, error, refresh } = useProduction()
  return (
    <RequireFactoryRole role={['admin', STAGE_ROLE[stage]]}>
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-4">
          <h1 className="font-display text-2xl font-bold text-white">{stage === 'warehouse' ? 'Warehouse' : STAGE_LABELS[stage]}</h1>
          <button className="btn-secondary p-3" onClick={refresh} aria-label="Refresh"><RefreshCw size={20} /></button>
        </div>
        {error && <p role="alert" className="text-sm text-neon-red">{error}</p>}
        {loading ? (
          <Loader2 size={24} className="mx-auto animate-spin text-neon-cyan" />
        ) : stage === 'warehouse' ? (
          <WarehousePanel />
        ) : (
          <StagePanel key={stage} stage={stage} />
        )}
      </div>
    </RequireFactoryRole>
  )
}
