import { useState } from 'react'
import { useProduction } from '@/context/ProductionContext'
import { useToast } from '@/context/ToastContext'
import { STAGE_LABELS, BILL_STAGES, SIZE_LISTS } from '@/lib/production'
import { errorMessage } from '@/lib/utils'

export function RatesPanel() {
  const { categories, rates, saveRates, addCategory } = useProduction()
  const { showToast } = useToast()
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [applyToUnbilled, setApplyToUnbilled] = useState(false)
  const [newCategory, setNewCategory] = useState('')
  const [newSizes, setNewSizes] = useState<keyof typeof SIZE_LISTS>('men')
  const [busy, setBusy] = useState(false)

  const saved = new Map(rates.map((r) => [`${r.category_id}-${r.stage}`, String(Number(r.rate))]))

  async function act(action: () => Promise<void>, done: string) {
    setBusy(true)
    try {
      await action()
      showToast('success', done)
    } catch (err) {
      showToast('error', errorMessage(err, 'Could not save.'))
    } finally {
      setBusy(false)
    }
  }

  function save() {
    const changed = categories.flatMap((c) =>
      BILL_STAGES.map((stage) => ({ category_id: c.id, stage, text: edits[`${c.id}-${stage}`] })).filter(
        (x) => x.text !== undefined && x.text.trim() !== (saved.get(`${x.category_id}-${x.stage}`) ?? '')
      )
    )
    const set = changed.filter((x) => x.text.trim() !== '').map((x) => ({ category_id: x.category_id, stage: x.stage, rate: Number(x.text) }))
    if (set.some((r) => !Number.isFinite(r.rate) || r.rate < 0)) return showToast('error', 'Rates must be numbers.')
    const cleared = changed.filter((x) => x.text.trim() === '').map(({ category_id, stage }) => ({ category_id, stage }))
    return act(async () => {
      await saveRates(set, cleared, applyToUnbilled)
      setEdits({})
      setApplyToUnbilled(false)
    }, 'Rates saved.')
  }

  return (
    <div className="space-y-6">
      <p className="text-sm text-slate-400">Rs per piece. Stitching, clipping and quality are paid for the pieces quality passes. Only you can see or change this table; stitching and quality see the payment it makes for each team. A new rate counts for work entered after you save it.</p>
      <div className="card overflow-x-auto p-0">
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr className="border-b border-white/5 text-left text-xs uppercase tracking-wider text-slate-500">
              <th className="px-4 py-3">Category</th>
              {BILL_STAGES.map((s) => <th key={s} className="px-2 py-3">{STAGE_LABELS[s]}</th>)}
            </tr>
          </thead>
          <tbody>
            {categories.map((c) => (
              <tr key={c.id} className="border-b border-white/5 last:border-0">
                <td className="px-4 py-2 font-medium text-white">{c.name}</td>
                {BILL_STAGES.map((s) => {
                  const key = `${c.id}-${s}`
                  return (
                    <td key={s} className="px-2 py-2">
                      <input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        step="0.01"
                        className="input-field w-24"
                        aria-label={`${c.name} ${STAGE_LABELS[s]} rate`}
                        value={edits[key] ?? saved.get(key) ?? ''}
                        onChange={(e) => setEdits((prev) => ({ ...prev, [key]: e.target.value }))}
                      />
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <label className="flex items-center gap-2 text-sm text-slate-300">
        <input type="checkbox" checked={applyToUnbilled} onChange={(e) => setApplyToUnbilled(e.target.checked)} />
        Also use these rates for work already entered but not billed (to fix a mistake)
      </label>
      <button className="btn-primary w-full" disabled={busy || (Object.keys(edits).length === 0 && !applyToUnbilled)} onClick={save}>Save Rates</button>
      <form
        className="flex gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (newCategory.trim()) act(async () => { await addCategory(newCategory.trim(), SIZE_LISTS[newSizes]); setNewCategory('') }, 'Category added.')
        }}
      >
        <input className="input-field" aria-label="New category name" value={newCategory} onChange={(e) => setNewCategory(e.target.value)} placeholder="Add another category" />
        <select className="input-field w-auto" aria-label="Sizes" value={newSizes} onChange={(e) => setNewSizes(e.target.value as keyof typeof SIZE_LISTS)}>
          <option value="men">Men's sizes</option>
          <option value="kids">Kids' sizes</option>
        </select>
        <button className="btn-secondary shrink-0" disabled={busy || !newCategory.trim()}>Add</button>
      </form>
    </div>
  )
}
