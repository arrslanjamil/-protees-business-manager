import { useEffect, useMemo, useState } from 'react'
import { Camera, Check, Images, Users } from 'lucide-react'
import { useProduction } from '@/context/ProductionContext'
import { useToast } from '@/context/ToastContext'
import { CategoryIcon } from './CategoryIcon'
import { NumberBox } from './parts'
import { errorMessage, todayISO } from '@/lib/utils'

/** Sublimation starts urgent work; cutting starts a team. */
export function NewBatchForm({ type, onSaved }: { type: 'team' | 'urgent'; onSaved: () => void }) {
  const { categories, batches, createBatch } = useProduction()
  const { showToast } = useToast()
  const nextTeam = String(Math.max(0, ...batches.map((b) => b.team_number ?? 0)) + 1)
  const [teamNumber, setTeamNumber] = useState(nextTeam)
  const [picture, setPicture] = useState<File | null>(null)
  const [date, setDate] = useState(todayISO())
  const [notes, setNotes] = useState('')
  const [pieces, setPieces] = useState<Record<number, string>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const preview = useMemo(() => (picture ? URL.createObjectURL(picture) : null), [picture])
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])

  const items = categories.map((c) => ({ category_id: c.id, quantity: Number(pieces[c.id]) || 0 })).filter((i) => i.quantity !== 0)
  const total = items.reduce((sum, i) => sum + i.quantity, 0)

  async function save() {
    const team = Number(teamNumber)
    if (type === 'team' && (!Number.isInteger(team) || team <= 0)) return setError('Write the team number.')
    if (items.length === 0) return setError('Write the pieces.')
    if (items.some((i) => !Number.isInteger(i.quantity) || i.quantity < 0)) return setError('Pieces must be whole numbers.')
    setSaving(true)
    setError(null)
    try {
      await createBatch({ type, teamNumber: type === 'team' ? team : null, picture, notes, cutDate: date, items })
      showToast('success', `Saved: ${total} pieces`)
      onSaved()
    } catch (err) {
      setError(errorMessage(err, 'Not saved. Try again.'))
      setSaving(false)
    }
  }

  return (
    <div className="space-y-5">
      {type === 'team' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-2 text-xl font-bold text-white"><Users size={28} /> Team</span>
            <div className="w-36"><NumberBox label="Team number" value={teamNumber} onChange={setTeamNumber} /></div>
          </div>
          {preview && <img src={preview} alt="Chosen team" className="h-52 w-full rounded-2xl object-cover" />}
          <div className="grid grid-cols-2 gap-3">
            {[
              { label: 'Camera', icon: Camera, capture: 'environment' as const },
              { label: 'Gallery', icon: Images, capture: undefined },
            ].map(({ label, icon: Icon, capture }) => (
              <label key={label} className="flex cursor-pointer flex-col items-center gap-1.5 rounded-2xl border-2 border-dashed border-white/20 py-4 text-base font-bold text-slate-300 focus-within:border-white">
                <Icon size={34} /> {label}
                <input
                  type="file"
                  accept="image/*"
                  capture={capture}
                  className="sr-only"
                  onChange={(e) => { if (e.target.files?.[0]) setPicture(e.target.files[0]); e.target.value = '' }}
                />
              </label>
            ))}
          </div>
        </div>
      )}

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

      <div className="grid grid-cols-2 gap-3">
        <input type="date" aria-label="Date" className="input-field" max={todayISO()} value={date} onChange={(e) => setDate(e.target.value)} />
        <input aria-label="Note" className="input-field" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Note" />
      </div>
      {error && <p role="alert" className="text-center text-lg font-bold text-neon-red">{error}</p>}
      <button className="btn-primary w-full py-5 text-xl" onClick={save} disabled={saving}>
        <Check size={26} /> {saving ? 'Saving…' : `Save${total > 0 ? ` ${total}` : ''}`}
      </button>
    </div>
  )
}
