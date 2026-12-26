import { Navigate } from 'react-router-dom'
import { useFactoryAuth } from '@/context/FactoryAuthContext'
import { FactoryDashboardPage } from './FactoryDashboardPage'

/** Department staff go straight to their own screen. */
export function FactoryHome() {
  const { profile } = useFactoryAuth()
  switch (profile?.role) {
    case 'sublimation_head':
      return <Navigate to="/factory/sublimation" replace />
    case 'cutting_head':
      return <Navigate to="/factory/cutting" replace />
    case 'stitching_head':
      return <Navigate to="/factory/stitching" replace />
    case 'quality_head':
      return <Navigate to="/factory/quality" replace />
    case 'store_manager':
      return <Navigate to="/factory/store" replace />
    default:
      return <FactoryDashboardPage />
  }
}
