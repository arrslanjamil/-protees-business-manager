import { useState } from 'react'
import { useProduction } from '@/context/ProductionContext'
import { Modal } from '@/components/ui/Modal'
import { classNames, errorMessage, todayISO } from '@/lib/utils'

export function NewBatchModal({ onClose }: { onClose: () => void }) {
  const { categories, batches, createBatch } = useProduction()
  const [type, setType] = useState<'team' | 'urgent'>('team')
  const [teamNumber, setTeamNumber] = useState(() => String(Math.max(0, ...batches.map((b) => b.team_number ?? 0)) + 1))
  const [picture, setPicture] = useState<File | null>(null)
  const [cutDate, setCutDate] = useState(todayISO())
  const [notes, setNotes] = useState('')
  const [pieces, setPieces] = useState<Record<number, string>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const items = categories.map((c) => ({ category_id: c.id, quantity: Number(pieces[c.id]) || 0 })).filter((i) => i.quantity !== 0)
  const total = items.reduce((sum, i) => sum + i.quantity, 0)

  async function save() {
    const team = Number(teamNumber)
    if (type === 'team' && (!Number.isInteger(team) || team <= 0)) return setError('Enter a valid team number.')
    if (items.length === 0) return setError('Enter the pieces for at least one category.')
    if (items.some((i) => !Number.isInteger(i.quantity) || i.quantity < 0)) return setError('Pieces must be whole numbers.')
    setSaving(true)
    setError(null)
    try {
      await createBatch({ type, teamNumber: type === 'team' ? team : null, picture, notes, cutDate, items })
      onClose()
    } catch (err) {
      setError(errorMessage(err, 'Could not save this batch.'))
      setSaving(false)
    }
  }

  return (
    <Modal open onClose={onClose} title="New Cutting">
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          {(['team', 'urgent'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setType(t)}
              className={classNames(
                'rounded-xl border px-3 py-3 text-sm font-semibold transition',
                type === t ? 'border-neon-cyan/50 bg-neon-cyan/10 text-neon-cyan' : 'border-white/10 bg-base-900/60 text-slate-400'
              )}
            >
              {t === 'team' ? 'Team' : 'Urgent'}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-4">
          {type === 'team' && (
            <div>
              <label className="label-field" htmlFor="team-number">Team number</label>
              <input id="team-number" type="number" inputMode="numeric" className="input-field" value={teamNumber} onChange={(e) => setTeamNumber(e.target.value)} />
            </div>
          )}
          <div>
            <label className="label-field" htmlFor="cut-date">Cutting date</label>
            <input id="cut-date" type="date" className="input-field" max={todayISO()} value={cutDate} onChange={(e) => setCutDate(e.target.value)} />
          </div>
        </div>
        <div>
          <label className="label-field" htmlFor="batch-picture">Picture</label>
          <input id="batch-picture" type="file" accept="image/*" className="input-field text-xs" onChange={(e) => setPicture(e.target.files?.[0] ?? null)} />
        </div>
        <div>
          <p className="label-field">Pieces cut</p>
          <div className="space-y-2">
            {categories.filter((c) => c.is_active).map((c) => (
              <label key={c.id} className="flex items-center justify-between gap-4 text-sm text-slate-300">
                {c.name}
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  className="input-field w-28 text-right"
                  value={pieces[c.id] ?? ''}
                  onChange={(e) => setPieces((prev) => ({ ...prev, [c.id]: e.target.value }))}
                  placeholder="0"
                />
              </label>
            ))}
          </div>
          <p className="mt-3 text-right text-sm font-semibold text-white">Total {total} pieces</p>
        </div>
        <div>
          <label className="label-field" htmlFor="batch-notes">Notes (optional)</label>
          <input id="batch-notes" className="input-field" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        {error && <p role="alert" className="text-xs text-neon-red">{error}</p>}
        <div className="flex gap-3 pt-2">
          <button className="btn-secondary flex-1" onClick={onClose}>Cancel</button>
          <button className="btn-primary flex-1" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save Cutting'}</button>
        </div>
      </div>
    </Modal>
  )
}
