import type { Database, FactoryRole } from './database.types'
import { toLocalISODate } from './utils'

type Tables = Database['public']['Tables']
export type ProductionBatch = Tables['production_batches']['Row']
export type ProductionEntry = Tables['production_entries']['Row']
export type ProductionCategory = Tables['production_categories']['Row']
export type ProductionRate = Tables['production_rates']['Row']
export type ProductionBill = Tables['production_bills']['Row']
export type ProductionStage = ProductionEntry['stage']
/** 'owner' is anyone who signs in to the Business Manager itself. */
export type ProductionRole = 'owner' | FactoryRole

export const STAGES: ProductionStage[] = ['cutting', 'stitching', 'clipping', 'quality']
export const STAGE_LABELS: Record<ProductionStage, string> = {
  cutting: 'Cutting',
  stitching: 'Stitching',
  clipping: 'Clipping',
  quality: 'Quality',
}

// These mirror production_can_enter / production_can_verify in the database, which has the final say.
export function canEnter(role: ProductionRole, stage: ProductionStage): boolean {
  if (role === 'owner') return true
  if (role === 'cutting_head') return stage === 'cutting'
  if (role === 'stitching_head') return stage === 'stitching' || stage === 'clipping'
  return role === 'quality_head' && stage === 'quality'
}

export function canVerify(role: ProductionRole, stage: ProductionStage): boolean {
  if (role === 'owner') return true
  if (role === 'stitching_head') return stage === 'cutting'
  if (role === 'quality_head') return stage === 'stitching' || stage === 'clipping'
  return role === 'store_manager' && stage === 'quality'
}

export function batchName(batch: ProductionBatch): string {
  return batch.batch_type === 'team' ? `Team ${batch.team_number}` : `Urgent #${batch.id}`
}

/** Pieces each category still has waiting for `stage` in one batch. */
export function availableFor(batchEntries: ProductionEntry[], stage: ProductionStage): Map<number, number> {
  const left = new Map<number, number>()
  const previous = STAGES[STAGES.indexOf(stage) - 1]
  if (!previous) return left
  for (const e of batchEntries) {
    // Stitching and clipping share a login, so clipping doesn't wait for a confirmation.
    if (e.stage === previous && (e.status === 'verified' || stage === 'clipping')) {
      left.set(e.category_id, (left.get(e.category_id) ?? 0) + e.quantity)
    } else if (e.stage === stage) {
      left.set(e.category_id, (left.get(e.category_id) ?? 0) - e.quantity - e.rejected)
    }
  }
  for (const [id, qty] of left) if (qty <= 0) left.delete(id)
  return left
}

export interface BillLine {
  stage: ProductionStage
  categoryId: number
  /** null when no rate has been set yet. */
  rate: number | null
  pieces: number
  amount: number
}

export interface BillSummary {
  lines: BillLine[]
  pieces: number
  amount: number
  missingRates: boolean
}

export function summariseBill(entries: ProductionEntry[], entryRates: Map<number, number>): BillSummary {
  const lines = new Map<string, BillLine>()
  for (const e of entries) {
    const rate = entryRates.get(e.id) ?? null
    const key = `${e.stage}-${e.category_id}-${rate}`
    const line = lines.get(key) ?? { stage: e.stage, categoryId: e.category_id, rate, pieces: 0, amount: 0 }
    line.pieces += e.quantity
    line.amount += e.quantity * (rate ?? 0)
    lines.set(key, line)
  }
  const list = [...lines.values()].sort(
    (a, b) => STAGES.indexOf(a.stage) - STAGES.indexOf(b.stage) || a.categoryId - b.categoryId || (a.rate ?? 0) - (b.rate ?? 0)
  )
  return {
    lines: list,
    pieces: list.reduce((sum, l) => sum + l.pieces, 0),
    amount: list.reduce((sum, l) => sum + l.amount, 0),
    missingRates: list.some((l) => l.rate === null),
  }
}

/** The latest Friday on or before `today`. */
export function lastFriday(today = new Date()): string {
  const d = new Date(today)
  d.setDate(d.getDate() - ((d.getDay() + 2) % 7))
  return toLocalISODate(d)
}
