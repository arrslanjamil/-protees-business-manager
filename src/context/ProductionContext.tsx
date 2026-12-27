import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import { compressImage } from '@/lib/invoiceStorage'
import { errorMessage } from '@/lib/utils'
import type {
  BillStage,
  EntryRates,
  ProductionBatch,
  ProductionBill,
  ProductionCategory,
  ProductionEntry,
  ProductionPayment,
  ProductionRate,
  ProductionRole,
  ProductionShortage,
  ProductionStage,
} from '@/lib/production'

export interface PieceInput {
  category_id: number
  size: string | null
  quantity: number
  rejected?: number
  missing?: number
  /** Held pieces that quality adds back. */
  recovered?: boolean
  /** Pieces cutting or stitching cannot use; needs a reason. */
  short?: number
  /** Made again because they were short. */
  remake?: boolean
}

interface NewBatch {
  type: ProductionBatch['batch_type']
  startStage: ProductionBatch['start_stage']
  /** Only the owner chooses a number; otherwise the next one is used. */
  teamNumber: number | null
  /** null for urgent work. */
  fabric: ProductionBatch['fabric']
  colour: string | null
  picture: File | null
  notes: string
  cutDate: string
  items: PieceInput[]
}

interface ProductionContextValue {
  role: ProductionRole
  loading: boolean
  error: string | null
  categories: ProductionCategory[]
  batches: ProductionBatch[]
  entries: ProductionEntry[]
  entriesByBatch: Map<number, ProductionEntry[]>
  rates: ProductionRate[]
  entryRates: EntryRates
  payments: ProductionPayment[]
  bills: ProductionBill[]
  categoryName: (id: number) => string
  refresh: () => Promise<void>
  /** Returns the id of the batch the pieces went into. */
  createBatch: (input: NewBatch) => Promise<number>
  addPieces: (batchId: number, stage: ProductionStage, date: string, items: PieceInput[], reason?: string) => Promise<void>
  receivePieces: (batchId: number, items: { id: number; counted: number }[], reason?: string) => Promise<void>
  /** Without a piece it settles everything the department `stage` is short of. */
  settleShortage: (batchId: number, action: 'found' | 'waive', stage: ProductionShortage['stage'], piece?: { category_id: number; size: string | null }) => Promise<void>
  completeTeam: (batchId: number, complete: boolean) => Promise<void>
  setPicture: (batchId: number, picture: File) => Promise<void>
  authorisePayment: (batchId: number, pieces: number) => Promise<void>
  changeEntry: (id: number, quantity: number, rejected: number, missing: number) => Promise<void>
  addCategory: (name: string, sizes: string[]) => Promise<void>
  saveRates: (set: { category_id: number; stage: BillStage; rate: number }[], cleared: { category_id: number; stage: BillStage }[], applyToUnbilled: boolean) => Promise<void>
  createBill: (cutoff: string) => Promise<void>
  deleteBill: (id: number) => Promise<void>
}

const ProductionContext = createContext<ProductionContextValue | null>(null)
const PAGE = 1000

/** The API returns at most 1000 rows per request, so read page by page. */
async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const rows: T[] = []
  for (;;) {
    const { data, error } = await page(rows.length, rows.length + PAGE - 1)
    if (error) throw error
    rows.push(...(data ?? []))
    if (!data || data.length < PAGE) return rows
  }
}

export function ProductionProvider({ role, children }: { role: ProductionRole; children: ReactNode }) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [categories, setCategories] = useState<ProductionCategory[]>([])
  const [batches, setBatches] = useState<ProductionBatch[]>([])
  const [entries, setEntries] = useState<ProductionEntry[]>([])
  const [rates, setRates] = useState<ProductionRate[]>([])
  const [entryRates, setEntryRates] = useState<EntryRates>(new Map())
  const [payments, setPayments] = useState<ProductionPayment[]>([])
  const [bills, setBills] = useState<ProductionBill[]>([])

  const refresh = useCallback(async () => {
    try {
      const isOwner = role === 'owner'
      const [c, b, sh, e, r, er, bl, pay] = await Promise.all([
        fetchAll<ProductionCategory>((f, t) => supabase.from('production_categories').select('*').order('sort_order').order('id').range(f, t)),
        fetchAll<Omit<ProductionBatch, 'shortages'>>((f, t) => supabase.from('production_batches').select('*').order('id', { ascending: false }).range(f, t)),
        fetchAll<ProductionShortage>((f, t) => supabase.from('production_shortages').select('*').order('id').range(f, t)),
        fetchAll<ProductionEntry>((f, t) => supabase.from('production_entries').select('*').order('id', { ascending: false }).range(f, t)),
        isOwner ? fetchAll<ProductionRate>((f, t) => supabase.from('production_rates').select('*').order('category_id').order('stage').range(f, t)) : [],
        isOwner
          ? fetchAll<{ entry_id: number; stage: BillStage; rate: number }>((f, t) => supabase.from('production_entry_rates').select('*').order('entry_id').order('stage').range(f, t))
          : [],
        isOwner ? fetchAll<ProductionBill>((f, t) => supabase.from('production_bills').select('*').order('id', { ascending: false }).range(f, t)) : [],
        isOwner || role === 'stitching_head' || role === 'quality_head' ? fetchAll<ProductionPayment>((f, t) => supabase.rpc('production_payments').range(f, t)) : [],
      ])
      setCategories(c)
      const shortages = new Map<number, ProductionShortage[]>()
      for (const s of sh) shortages.set(s.batch_id, [...(shortages.get(s.batch_id) ?? []), s])
      setBatches(b.map((x) => ({ ...x, shortages: shortages.get(x.id) ?? [] })))
      setEntries(e)
      setRates(r)
      const frozen: EntryRates = new Map()
      for (const x of er) frozen.set(x.entry_id, { ...frozen.get(x.entry_id), [x.stage]: Number(x.rate) })
      setEntryRates(frozen)
      setPayments(pay)
      setBills(bl)
      setError(null)
    } catch (err) {
      setError(errorMessage(err, 'Could not load production.'))
    } finally {
      setLoading(false)
    }
  }, [role])

  // Other departments enter pieces from their own phones, so reload whenever this screen is reopened.
  useEffect(() => {
    refresh()
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [refresh])

  const entriesByBatch = useMemo(() => {
    const map = new Map<number, ProductionEntry[]>()
    for (const e of entries) {
      const list = map.get(e.batch_id)
      if (list) list.push(e)
      else map.set(e.batch_id, [e])
    }
    return map
  }, [entries])

  async function uploadPicture(picture: File): Promise<string> {
    const file = await compressImage(picture)
    const path = `${crypto.randomUUID()}.${file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg'}`
    const { error: upErr } = await supabase.storage.from('production-pictures').upload(path, file, { contentType: file.type })
    if (upErr) throw new Error(`Picture upload failed: ${upErr.message}`)
    return path
  }

  async function run(request: PromiseLike<{ error: unknown }>) {
    const { error: err } = await request
    if (err) throw err
    await refresh()
  }

  const value: ProductionContextValue = {
    role,
    loading,
    error,
    categories,
    batches,
    entries,
    entriesByBatch,
    rates,
    entryRates,
    bills,
    payments,
    categoryName: (id) => categories.find((c) => c.id === id)?.name ?? '—',
    refresh,
    createBatch: async ({ type, startStage, teamNumber, fabric, colour, picture, notes, cutDate, items }) => {
      const picturePath = picture ? await uploadPicture(picture) : null
      const { data, error: err } = await supabase.rpc('create_production_batch', {
        p_type: type,
        p_start_stage: startStage,
        p_colour: colour,
        p_picture_path: picturePath,
        p_notes: notes,
        p_cut_date: cutDate,
        p_items: items as never,
        p_team_number: teamNumber,
        p_fabric: fabric,
      })
      if (err) throw err
      await refresh()
      return data
    },
    addPieces: (batchId, stage, date, items, reason) =>
      run(supabase.rpc('add_production_entries', { p_batch_id: batchId, p_stage: stage, p_entry_date: date, p_items: items as never, p_reason: reason })),
    receivePieces: (batchId, items, reason) => run(supabase.rpc('receive_production_entries', { p_batch_id: batchId, p_items: items as never, p_reason: reason })),
    settleShortage: (batchId, action, stage, piece) =>
      run(supabase.rpc('settle_production_shortage', { p_batch_id: batchId, p_action: action, p_category_id: piece?.category_id, p_size: piece?.size, p_stage: stage })),
    completeTeam: (batchId, complete) => run(supabase.rpc('complete_production_team', { p_batch_id: batchId, p_complete: complete })),
    setPicture: async (batchId, picture) => run(supabase.rpc('set_production_picture', { p_batch_id: batchId, p_picture_path: await uploadPicture(picture) })),
    authorisePayment: (batchId, pieces) => run(supabase.rpc('authorise_production_payment', { p_batch_id: batchId, p_pieces: pieces })),
    changeEntry: (id, quantity, rejected, missing) =>
      run(supabase.rpc('change_production_entry', { p_entry_id: id, p_quantity: quantity, p_rejected: rejected, p_missing: missing })),
    addCategory: (name, sizes) =>
      run(supabase.from('production_categories').insert({ name, sizes, sort_order: Math.max(0, ...categories.map((c) => c.sort_order)) + 1 })),
    saveRates: async (set, cleared, applyToUnbilled) => {
      for (const c of cleared) {
        const { error: delErr } = await supabase.from('production_rates').delete().eq('category_id', c.category_id).eq('stage', c.stage)
        if (delErr) throw delErr
      }
      if (set.length > 0) {
        const { error: setErr } = await supabase.from('production_rates').upsert(set.map((r) => ({ ...r, updated_at: new Date().toISOString() })))
        if (setErr) throw setErr
      }
      if (applyToUnbilled) {
        const { error: applyErr } = await supabase.rpc('apply_production_rates_to_unbilled')
        if (applyErr) throw applyErr
      }
      await refresh()
    },
    createBill: (cutoff) => run(supabase.rpc('create_production_bill', { p_cutoff: cutoff })),
    deleteBill: (id) => run(supabase.rpc('delete_production_bill', { p_bill_id: id })),
  }

  return <ProductionContext.Provider value={value}>{children}</ProductionContext.Provider>
}

export function useProduction(): ProductionContextValue {
  const ctx = useContext(ProductionContext)
  if (!ctx) throw new Error('useProduction must be used within a ProductionProvider')
  return ctx
}
