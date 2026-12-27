import { useEffect, useMemo, useState } from 'react'
import { Check, Pencil, Printer, Shirt } from 'lucide-react'
import { useProduction } from '@/context/ProductionContext'
import { useToast } from '@/context/ToastContext'
import { CategoryIcon } from './CategoryIcon'
import { NumberBox } from './parts'
import { PictureButtons } from './PictureButtons'
import { countError, SizeBoxes, sizeItems, type SizeCounts } from './SizeBoxes'
import { COLOURS, sumPieces, type ProductionBatch } from '@/lib/production'
import { errorMessage, todayISO } from '@/lib/utils'

function SaveButton({ total, saving, error, onSave }: { total: number; saving: boolean; error: string | null; onSave: () => void }) {
  return (
    <>
      {error && <p role="alert" className="text-center text-lg font-bold text-neon-red">{error}</p>}
      <button className="btn-primary w-full py-5 text-xl" onClick={onSave} disabled={saving}>
        <Check size={26} /> {saving ? 'Saving…' : `Save${total > 0 ? ` ${total}` : ''}`}
      </button>
    </>
  )
}

/** Sublimation's urgent pieces: one number per category. Everything of one day is cut together. */
export function UrgentForm({ onSaved }: { onSaved: () => void }) {
  const { categories, createBatch } = useProduction()
  const { showToast } = useToast()
  const [date, setDate] = useState(todayISO())
  const [pieces, setPieces] = useState<Record<number, string>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const items = categories.map((c) => ({ category_id: c.id, size: null, quantity: Number(pieces[c.id]) || 0 })).filter((i) => i.quantity !== 0)

  async function save() {
    const problem = countError(items)
    setError(problem)
    if (problem) return
    setSaving(true)
    try {
      await createBatch({ type: 'urgent', startStage: 'sublimation', teamNumber: null, fabric: null, colour: null, picture: null, notes: '', cutDate: date, items })
      showToast('success', `Saved: ${sumPieces(items)} pieces`)
      onSaved()
    } catch (err) {
      setError(errorMessage(err, 'Not saved. Try again.'))
      setSaving(false)
    }
  }

  return (
    <div className="space-y-5">
      <input type="date" aria-label="Date" className="input-field" max={todayISO()} value={date} onChange={(e) => setDate(e.target.value)} />
      <div className="grid grid-cols-2 gap-3">
        {categories.filter((c) => c.is_active).map((c) => (
          <div key={c.id} className="rounded-2xl border border-white/10 bg-white/[0.02] p-3">
            <div className="mb-2 flex flex-col items-center gap-1 text-center">
              <CategoryIcon name={c.name} size={56} />
              <span className="text-base font-bold text-white">{c.name}</span>
            </div>
            <NumberBox label={`${c.name} pieces`} value={pieces[c.id] ?? ''} onChange={(v) => setPieces((prev) => ({ ...prev, [c.id]: v }))} />
          </div>
        ))}
      </div>
      <SaveButton total={sumPieces(items)} saving={saving} error={error} onSave={save} />
    </div>
  )
}

const FABRICS = [
  { key: 'cotton' as const, label: 'Cotton', icon: Shirt },
  { key: 'polyester' as const, label: 'Polyester', icon: Printer },
]

/** A new team: the article, then cotton with a colour or polyester with a picture, then the sizes. Sublimation is always polyester. */
export function TeamForm({ startStage, onSaved }: { startStage: 'sublimation' | 'cutting'; onSaved: (id: number) => void }) {
  const { role, categories, batches, createBatch } = useProduction()
  const { showToast } = useToast()
  const nextNumber = Math.max(0, ...batches.map((b) => b.team_number ?? 0)) + 1
  const [teamNumber, setTeamNumber] = useState('')
  const [categoryId, setCategoryId] = useState<number | null>(null)
  const [counts, setCounts] = useState<SizeCounts>({})
  const [fabric, setFabric] = useState<ProductionBatch['fabric']>(startStage === 'sublimation' ? 'polyester' : null)
  const [colour, setColour] = useState<string | null>(null)
  const [picture, setPicture] = useState<File | null>(null)
  const [date, setDate] = useState(todayISO())
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const preview = useMemo(() => (picture ? URL.createObjectURL(picture) : null), [picture])
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])

  const category = categories.find((c) => c.id === categoryId)
  if (!category) {
    return (
      <div className="space-y-4">
        <p className="text-center text-xl font-bold text-white">What are you making?</p>
        <div className="grid grid-cols-2 gap-3">
          {categories.filter((c) => c.is_active).map((c) => (
            <button key={c.id} type="button" onClick={() => setCategoryId(c.id)} className="flex flex-col items-center gap-2 rounded-2xl border-2 border-white/10 bg-white/[0.02] px-2 py-5 text-base font-bold text-white active:border-neon-cyan">
              <CategoryIcon name={c.name} size={64} />
              {c.name}
            </button>
          ))}
        </div>
      </div>
    )
  }

  const items = sizeItems(category.id, counts)
  const sizes = <SizeBoxes sizes={category.sizes} counts={counts} onChange={setCounts} />

  async function save() {
    const number = teamNumber.trim() === '' ? null : Number(teamNumber)
    const problem = number !== null && (!Number.isInteger(number) || number <= 0) ? 'The team number must be a whole number.' : countError(items)
    setError(problem)
    if (problem) return
    setSaving(true)
    try {
      const id = await createBatch({ type: 'team', startStage, teamNumber: number, fabric, colour: fabric === 'cotton' ? colour : null, picture: fabric === 'polyester' ? picture : null, notes, cutDate: date, items })
      showToast('success', `Saved: ${sumPieces(items)} pieces`)
      onSaved(id)
    } catch (err) {
      setError(errorMessage(err, 'Not saved. Try again.'))
      setSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <button type="button" onClick={() => { setCategoryId(null); setCounts({}) }} className="flex w-full items-center gap-4 rounded-2xl border-2 border-neon-cyan bg-neon-cyan/10 p-3 text-left">
        <CategoryIcon name={category.name} size={56} />
        <span className="flex-1">
          <span className="block text-2xl font-bold text-white">Team {teamNumber || nextNumber}</span>
          <span className="block text-base text-slate-300">{category.name}</span>
        </span>
        <Pencil size={24} className="text-neon-cyan" aria-label="Change the article" />
      </button>

      {startStage === 'cutting' && (
        <div className="grid grid-cols-2 gap-3">
          {FABRICS.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              aria-pressed={fabric === key}
              onClick={() => setFabric(key)}
              className={`flex flex-col items-center gap-2 rounded-2xl border-2 py-5 text-xl font-bold ${fabric === key ? 'border-neon-cyan bg-neon-cyan/10 text-neon-cyan' : 'border-white/10 bg-white/[0.02] text-white'}`}
            >
              <Icon size={40} /> {label}
            </button>
          ))}
        </div>
      )}

      {fabric === 'cotton' && (
        <div className="grid grid-cols-4 gap-2">
          {Object.entries(COLOURS).map(([name, hex]) => (
            <button
              key={name}
              type="button"
              aria-pressed={colour === name}
              onClick={() => setColour(colour === name ? null : name)}
              className={`flex flex-col items-center gap-1 rounded-xl border-2 py-2 text-xs font-bold ${colour === name ? 'border-neon-cyan text-white' : 'border-transparent text-slate-400'}`}
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-full border border-white/40" style={{ background: hex }}>
                {colour === name && <Check size={22} className="text-white mix-blend-difference" />}
              </span>
              {name}
            </button>
          ))}
        </div>
      )}

      {fabric && (
        <>
          {startStage === 'sublimation' && sizes}
          {fabric === 'polyester' && (
            <>
              {preview && <img src={preview} alt="Chosen team" className="h-52 w-full rounded-2xl object-cover" />}
              <PictureButtons onPick={setPicture} />
            </>
          )}
          {startStage === 'cutting' && sizes}

          <div className="grid grid-cols-2 gap-3">
            <input type="date" aria-label="Date" className="input-field" max={todayISO()} value={date} onChange={(e) => setDate(e.target.value)} />
            <input aria-label="Note" className="input-field" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Note" />
          </div>
          {role === 'owner' && (
            <label className="flex items-center justify-between gap-4 text-sm text-slate-400">
              Team number (leave empty for {nextNumber})
              <input type="number" min={1} aria-label="Team number" className="input-field w-28" value={teamNumber} onChange={(e) => setTeamNumber(e.target.value)} />
            </label>
          )}
          <SaveButton total={sumPieces(items)} saving={saving} error={error} onSave={save} />
        </>
      )}
    </div>
  )
}
