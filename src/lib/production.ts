import type { Database, FactoryRole } from './database.types'
import { toLocalISODate } from './utils'

type Tables = Database['public']['Tables']
export type ProductionShortage = Tables['production_shortages']['Row']
export type ProductionBatch = Tables['production_batches']['Row'] & { shortages: ProductionShortage[] }
export type ProductionEntry = Tables['production_entries']['Row']
export type ProductionCategory = Tables['production_categories']['Row']
export type ProductionRate = Tables['production_rates']['Row']
export type ProductionBill = Tables['production_bills']['Row']
export type ProductionPayment = Database['public']['Functions']['production_payments']['Returns'][number]
export type ProductionStage = ProductionEntry['stage']
export type BillStage = ProductionRate['stage']
/** 'owner' is anyone who signs in to the Business Manager itself. */
export type ProductionRole = 'owner' | FactoryRole

/** The clipping department is closed for now; its rate is still paid. Mirrors production_clipping_open() in the database. */
export const CLIPPING_OPEN: boolean = false
export const STAGES: ProductionStage[] = (['sublimation', 'cutting', 'stitching', 'clipping', 'quality'] as ProductionStage[]).filter((s) => CLIPPING_OPEN || s !== 'clipping')
const BEFORE_QUALITY: ProductionStage = CLIPPING_OPEN ? 'clipping' : 'stitching'
/** Sublimation is counted but has no piece rate, so it is never in the weekly bill. */
export const BILL_STAGES: BillStage[] = ['cutting', 'stitching', 'clipping', 'quality']
export const STAGE_LABELS: Record<ProductionStage, string> = {
  sublimation: 'Sublimation',
  cutting: 'Cutting',
  stitching: 'Stitching',
  clipping: 'Clipping',
  quality: 'Quality',
}

// These mirror production_can_enter / production_can_verify in the database, which has the final say.
export function canEnter(role: ProductionRole, stage: ProductionStage): boolean {
  if (role === 'owner') return true
  if (role === 'sublimation_head') return stage === 'sublimation'
  if (role === 'cutting_head') return stage === 'cutting'
  if (role === 'stitching_head') return stage === 'stitching' || (CLIPPING_OPEN && stage === 'clipping')
  return role === 'quality_head' && stage === 'quality'
}

export function canVerify(role: ProductionRole, stage: ProductionStage): boolean {
  if (role === 'owner') return true
  if (role === 'stitching_head') return stage === 'cutting'
  if (role === 'quality_head') return stage === BEFORE_QUALITY
  return role === 'store_manager' && stage === 'quality'
}

/** What each department counts in before it starts. Cutting and clipping just start working. */
export const RECEIVES: Partial<Record<ProductionStage | 'warehouse', ProductionStage>> = { stitching: 'cutting', quality: BEFORE_QUALITY, warehouse: 'quality' }

/** As sold on protees.pk and littlepeanuts.pk. Each category keeps its own list. */
export const SIZE_LISTS = {
  men: ['S', 'M', 'L', 'XL', 'XXL'],
  kids: ['2Y', '3Y', '4Y', '5-6Y', '7-8Y', '9-10Y', '11-12Y', '13-14Y', '15-16Y'],
}

export const COLOURS: Record<string, string> = {
  Black: '#111111', White: '#ffffff', Grey: '#9ca3af', Navy: '#1e2a5a', Blue: '#2563eb', 'Sky Blue': '#7dd3fc',
  Red: '#dc2626', Maroon: '#6b1220', Pink: '#f472b6', Purple: '#7c3aed', Green: '#16a34a', Olive: '#5c6130',
  Yellow: '#facc15', Orange: '#f97316', Brown: '#78431f', Skin: '#e3c9a4',
}

export function batchName(batch: ProductionBatch): string {
  if (batch.batch_type === 'team') return `Team ${batch.team_number}`
  return `Urgent ${new Date(`${batch.cut_date}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`
}

/** What tells one team from another: the colour of cotton, or that it is printed polyester. */
export function fabricName(batch: ProductionBatch): string {
  return batch.fabric === 'cotton' ? (batch.colour ?? 'Cotton') : batch.fabric === 'polyester' ? 'Polyester' : ''
}

/** A count for one category, and one size of it when the work is a team. */
export interface Piece {
  category_id: number
  size: string | null
  quantity: number
}

export const pieceKey = (p: { category_id: number; size: string | null }) => `${p.category_id}|${p.size ?? ''}`
export const sumPieces = (pieces: { quantity: number }[]) => pieces.reduce((sum, p) => sum + p.quantity, 0)

/** Adds up `count` per category and size, in the order of the size chart, leaving out what comes to nothing. */
export function countPieces<T extends { category_id: number; size: string | null }>(entries: T[], categories: ProductionCategory[], count: (e: T) => number): Piece[] {
  const map = new Map<string, Piece>()
  for (const e of entries) {
    const key = pieceKey(e)
    const piece = map.get(key) ?? { category_id: e.category_id, size: e.size, quantity: 0 }
    piece.quantity += count(e)
    map.set(key, piece)
  }
  const place = (p: Piece) => {
    const i = categories.findIndex((c) => c.id === p.category_id)
    return i * 100 + (p.size ? (categories[i]?.sizes.indexOf(p.size) ?? 0) : 0)
  }
  return [...map.values()].filter((p) => p.quantity > 0).sort((a, b) => place(a) - place(b))
}

/** Pieces that came into `stage` and are not written as done, rejected or held yet. */
function piecesLeft(batch: ProductionBatch, entries: ProductionEntry[], categories: ProductionCategory[], stage: ProductionStage): Piece[] {
  const previous = STAGES[STAGES.indexOf(stage) - 1]
  return countPieces([...entries, ...batch.shortages], categories, (e) => {
    // Pieces that came but could not be used.
    if ('came_less' in e) return e.stage === stage && !e.came_less ? -e.quantity : 0
    // Cutting's own count confirms sublimation, and stitching and clipping share a login: neither waits.
    if (e.stage === previous) return e.status === 'verified' || stage === 'cutting' || stage === 'clipping' ? e.quantity : 0
    return e.stage === stage && !e.recovered ? -(e.quantity + e.rejected + e.missing) : 0
  })
}

/** Who makes up for the pieces a department is short of. */
export const MAKES_AGAIN: Record<ProductionShortage['stage'], 'sublimation' | 'cutting'> = { cutting: 'sublimation', stitching: 'cutting' }

/** Pieces the department `at` (or any) reported short that are not made again yet, with the reasons. */
export function shortPieces(batch: ProductionBatch, entries: ProductionEntry[], categories: ProductionCategory[], at?: ProductionShortage['stage']): (Piece & { reasons: string[] })[] {
  const reported = batch.shortages.filter((s) => !at || s.stage === at)
  if (reported.length === 0) return []
  return countPieces([...reported, ...entries.filter((e) => e.remake && (!at || e.stage === MAKES_AGAIN[at]))], categories, (r) => ('came_less' in r ? r.quantity - r.waived : -r.quantity)).map((p) => ({
    ...p,
    reasons: [...new Set(reported.filter((s) => pieceKey(s) === pieceKey(p)).map((s) => s.reason))],
  }))
}

/**
 * Whether `stage` is finished with a team, so the next department gets it: cutting says so itself, every other
 * department closes once all its pieces are accounted for, and stitching once no piece is short. Urgent work never waits. Mirrors production_stage_closed.
 */
export function isClosed(batch: ProductionBatch, entries: ProductionEntry[], stage: ProductionStage): boolean {
  if (batch.batch_type === 'urgent' || stage === 'sublimation') return true
  if (stage === 'cutting') return batch.completed_at !== null
  const previous = STAGES[STAGES.indexOf(stage) - 1]
  if (!isClosed(batch, entries, previous)) return false
  if (stage !== 'clipping' && entries.some((e) => e.stage === previous && e.quantity > 0 && e.status !== 'verified')) return false
  if (stage === 'stitching' && shortPieces(batch, entries, [], 'stitching').length > 0) return false
  return piecesLeft(batch, entries, [], stage).length === 0
}

/** The department a team is in now, or null once the warehouse has everything. */
export function currentStage(batch: ProductionBatch, entries: ProductionEntry[]): ProductionStage | 'warehouse' | null {
  const open = STAGES.find((s) => !isClosed(batch, entries, s))
  return open ?? (toReceive(batch, entries, 'quality').length > 0 || entries.some((e) => e.stage === 'quality' && e.status === 'disputed') ? 'warehouse' : null)
}

/** Pieces `stage` can work on in one batch. */
export function availableFor(batch: ProductionBatch, entries: ProductionEntry[], categories: ProductionCategory[], stage: ProductionStage): Piece[] {
  if (stage === 'sublimation' || (stage === 'cutting' && batch.completed_at)) return []
  return isClosed(batch, entries, STAGES[STAGES.indexOf(stage) - 1]) ? piecesLeft(batch, entries, categories, stage) : []
}

/** Rejected, held or gone on without after cutting, and not added back yet. Only quality can add them back. */
export function heldPieces(batch: ProductionBatch, entries: ProductionEntry[], categories: ProductionCategory[]): Piece[] {
  return countPieces([...entries, ...batch.shortages], categories, (e) =>
    'came_less' in e ? e.waived : e.recovered ? -e.quantity : e.stage === 'sublimation' || e.stage === 'cutting' ? 0 : e.rejected + e.missing
  )
}

/** Entries the receiving department still has to count. A team only arrives once the department before closes it. */
export function toReceive(batch: ProductionBatch, entries: ProductionEntry[], from: ProductionStage | undefined): ProductionEntry[] {
  if (!from || !isClosed(batch, entries, from)) return []
  return entries.filter((e) => e.stage === from && e.status === 'pending' && e.quantity > 0).sort((x, y) => x.id - y.id)
}

export interface FlowRow extends Piece {
  /** Pieces that came out of each department; `quantity` is what the batch started with. */
  out: Record<ProductionStage | 'warehouse', number>
  remaining: number
}

/** How far every size has come, and how many of the started pieces are not made. */
export function batchFlow(batch: ProductionBatch, entries: ProductionEntry[], categories: ProductionCategory[]): FlowRow[] {
  // Pieces made again replace started ones, and pieces that never came were still started.
  const started = countPieces([...entries, ...batch.shortages], categories, (e) =>
    'came_less' in e ? (e.came_less && batch.start_stage === 'cutting' ? e.quantity : 0) : e.stage === batch.start_stage && !e.remake ? e.quantity : 0
  )
  return started.map((piece) => {
    const own = entries.filter((e) => pieceKey(e) === pieceKey(piece))
    const at = (stage: ProductionStage, only: (e: ProductionEntry) => boolean = () => true) => sumPieces(own.filter((e) => e.stage === stage && only(e)))
    const spoiled = (stage: ProductionShortage['stage']) => sumPieces(batch.shortages.filter((s) => s.stage === stage && !s.came_less && pieceKey(s) === pieceKey(piece)))
    const out = {
      sublimation: at('sublimation') - spoiled('cutting'),
      cutting: at('cutting') - spoiled('stitching'),
      stitching: at('stitching'),
      clipping: at('clipping'),
      quality: at('quality'),
      warehouse: at('quality', (e) => e.status === 'verified'),
    }
    return { ...piece, out, remaining: piece.quantity - out.quality }
  })
}

/** What goes into a bill: received cutting, and quality's pieces once the payment is authorised. */
export function isPayable(e: ProductionEntry): boolean {
  if (e.quantity === 0) return false
  return e.stage === 'cutting' ? e.status === 'verified' : e.stage === 'quality' && e.authorised_at !== null && e.status !== 'disputed'
}

export type EntryRates = Map<number, Partial<Record<BillStage, number>>>

export interface BillLine {
  stage: BillStage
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

/** Stitching and clipping are paid for the pieces quality passed. */
export function summariseBill(entries: ProductionEntry[], entryRates: EntryRates): BillSummary {
  const lines = new Map<string, BillLine>()
  for (const e of entries) {
    const stages: BillStage[] = e.stage === 'cutting' ? ['cutting'] : e.stage === 'quality' ? ['stitching', 'clipping', 'quality'] : []
    for (const stage of stages) {
      const rate = entryRates.get(e.id)?.[stage] ?? null
      const key = `${stage}-${e.category_id}-${rate}`
      const line = lines.get(key) ?? { stage, categoryId: e.category_id, rate, pieces: 0, amount: 0 }
      line.pieces += e.quantity
      line.amount += e.quantity * (rate ?? 0)
      lines.set(key, line)
    }
  }
  const list = [...lines.values()].sort(
    (a, b) => BILL_STAGES.indexOf(a.stage) - BILL_STAGES.indexOf(b.stage) || a.categoryId - b.categoryId || (a.rate ?? 0) - (b.rate ?? 0)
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
