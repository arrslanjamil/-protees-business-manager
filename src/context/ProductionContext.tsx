import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import { compressImage } from '@/lib/invoiceStorage'
import { errorMessage } from '@/lib/utils'
import type {
  BillStage,
  ProductionBatch,
  ProductionBill,
  ProductionCategory,
  ProductionEntry,
  ProductionRate,
  ProductionRole,
  ProductionStage,
} from '@/lib/production'

export interface PieceInput {
  category_id: number
  quantity: number
  rejected?: number
  missing?: number
}

interface NewBatch {
  type: ProductionBatch['batch_type']
  teamNumber: number | null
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
  entryRates: Map<number, number>
  bills: ProductionBill[]
  categoryName: (id: number) => string
  refresh: () => Promise<void>
  createBatch: (input: NewBatch) => Promise<void>
  addPieces: (batchId: number, stage: ProductionStage, date: string, items: PieceInput[]) => Promise<void>
  verifyEntry: (id: number, ok: boolean, note?: string) => Promise<void>
  changeEntry: (id: number, quantity: number, rejected: number, missing: number) => Promise<void>
  addCategory: (name: string) => Promise<void>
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
  const [entryRates, setEntryRates] = useState<Map<number, number>>(new Map())
  const [bills, setBills] = useState<ProductionBill[]>([])

  const refresh = useCallback(async () => {
    try {
      const isOwner = role === 'owner'
      const [c, b, e, r, er, bl] = await Promise.all([
        fetchAll<ProductionCategory>((f, t) => supabase.from('production_categories').select('*').order('sort_order').order('id').range(f, t)),
        fetchAll<ProductionBatch>((f, t) => supabase.from('production_batches').select('*').order('id', { ascending: false }).range(f, t)),
        fetchAll<ProductionEntry>((f, t) => supabase.from('production_entries').select('*').order('id', { ascending: false }).range(f, t)),
        isOwner ? fetchAll<ProductionRate>((f, t) => supabase.from('production_rates').select('*').order('category_id').order('stage').range(f, t)) : [],
        isOwner
          ? fetchAll<{ entry_id: number; rate: number }>((f, t) => supabase.from('production_entry_rates').select('*').order('entry_id').range(f, t))
          : [],
        isOwner ? fetchAll<ProductionBill>((f, t) => supabase.from('production_bills').select('*').order('id', { ascending: false }).range(f, t)) : [],
      ])
      setCategories(c)
      setBatches(b)
      setEntries(e)
      setRates(r)
      setEntryRates(new Map<number, number>(er.map((x): [number, number] => [x.entry_id, Number(x.rate)])))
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
    categoryName: (id) => categories.find((c) => c.id === id)?.name ?? '—',
    refresh,
    createBatch: async ({ type, teamNumber, picture, notes, cutDate, items }) => {
      let picturePath: string | null = null
      if (picture) {
        const file = await compressImage(picture)
        picturePath = `${crypto.randomUUID()}.${file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg'}`
        const { error: upErr } = await supabase.storage.from('production-pictures').upload(picturePath, file, { contentType: file.type })
        if (upErr) throw new Error(`Picture upload failed: ${upErr.message}`)
      }
      await run(
        supabase.rpc('create_production_batch', {
          p_type: type,
          p_team_number: teamNumber,
          p_picture_path: picturePath,
          p_notes: notes,
          p_cut_date: cutDate,
          p_items: items as never,
        })
      )
    },
    addPieces: (batchId, stage, date, items) =>
      run(supabase.rpc('add_production_entries', { p_batch_id: batchId, p_stage: stage, p_entry_date: date, p_items: items as never })),
    verifyEntry: (id, ok, note) => run(supabase.rpc('verify_production_entry', { p_entry_id: id, p_ok: ok, p_note: note ?? null })),
    changeEntry: (id, quantity, rejected, missing) =>
      run(supabase.rpc('change_production_entry', { p_entry_id: id, p_quantity: quantity, p_rejected: rejected, p_missing: missing })),
    addCategory: (name) =>
      run(supabase.from('production_categories').insert({ name, sort_order: Math.max(0, ...categories.map((c) => c.sort_order)) + 1 })),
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
