import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase } from '@/lib/supabase'
import { useToast } from '@/context/ToastContext'
import { FACTORY_ROLE_LABELS, type FactoryRole } from '@/lib/factoryTypes'
import { errorMessage } from '@/lib/utils'
import { CLIPPING_OPEN } from '@/lib/production'

const DEPARTMENTS: FactoryRole[] = ['sublimation_head', 'cutting_head', 'stitching_head', 'quality_head', 'store_manager']
interface StaffLogin { id: string; name: string; username: string; role: FactoryRole | null }

async function callApi<T>(method: 'GET' | 'POST' | 'PATCH', body?: unknown): Promise<T> {
  const { data } = await supabase.auth.getSession()
  const res = await fetch('/api/production-users', {
    method,
    headers: { Authorization: `Bearer ${data.session?.access_token ?? ''}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const json = await res.json().catch(() => null)
  if (!res.ok || !json) throw new Error(json?.error ?? 'Could not reach the server.')
  return json as T
}

export function LoginsPanel() {
  const { showToast } = useToast()
  const [logins, setLogins] = useState<StaffLogin[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState<FactoryRole>('sublimation_head')
  const [newPasswords, setNewPasswords] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setLogins((await callApi<{ users: StaffLogin[] }>('GET')).users)
      setLoadError(null)
    } catch (err) {
      setLoadError(errorMessage(err, 'Could not load logins.'))
    }
  }, [])
  useEffect(() => { load() }, [load])

  async function act(action: () => Promise<unknown>, done: string) {
    setBusy(true)
    try {
      await action()
      await load()
      showToast('success', done)
    } catch (err) {
      showToast('error', errorMessage(err, 'Could not save.'))
    } finally {
      setBusy(false)
    }
  }

  function create(e: FormEvent) {
    e.preventDefault()
    act(async () => {
      await callApi('POST', { name, username, password, role })
      setName(''); setUsername(''); setPassword('')
    }, 'Login created.')
  }

  return (
    <div className="space-y-8">
      <form className="card space-y-4" onSubmit={create} autoComplete="off">
        <h2 className="font-semibold text-white">New department login</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block"><span className="label-field">Department</span>
            <select className="input-field" value={role} onChange={(e) => setRole(e.target.value as FactoryRole)}>
              {DEPARTMENTS.map((d) => <option key={d} value={d}>{FACTORY_ROLE_LABELS[d]}{CLIPPING_OPEN && d === 'stitching_head' ? ' + Clipping' : ''}</option>)}
            </select>
          </label>
          <label className="block"><span className="label-field">Person's name</span>
            <input className="input-field" required value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="block"><span className="label-field">Username</span>
            <input className="input-field" required autoCapitalize="none" autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="e.g. cutting" />
          </label>
          <label className="block"><span className="label-field">Password (8 or more characters)</span>
            <input type="password" className="input-field" required minLength={8} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
        </div>
        <button className="btn-primary w-full" disabled={busy}>Create Login</button>
      </form>

      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-400">Logins</h2>
        {loadError && <p role="alert" className="text-sm text-neon-red">{loadError}</p>}
        {logins?.length === 0 && <p className="text-sm text-slate-500">No department logins yet.</p>}
        <div className="space-y-3">
          {logins?.map((u) => (
            <div key={u.id} className="card grid items-end gap-3 sm:grid-cols-3">
              <div>
                <p className="font-semibold text-white">{u.name}</p>
                <p className="text-xs text-slate-500">Username: {u.username}</p>
              </div>
              <label className="block"><span className="label-field">Department</span>
                <select className="input-field" disabled={busy} value={u.role ?? ''} onChange={(e) => act(() => callApi('PATCH', { id: u.id, role: e.target.value || null }), 'Login changed.')}>
                  <option value="">Turned off</option>
                  {DEPARTMENTS.map((d) => <option key={d} value={d}>{FACTORY_ROLE_LABELS[d]}</option>)}
                </select>
              </label>
              <div className="flex gap-2">
                <input type="password" className="input-field" autoComplete="new-password" aria-label={`New password for ${u.name}`} placeholder="New password" value={newPasswords[u.id] ?? ''} onChange={(e) => setNewPasswords((p) => ({ ...p, [u.id]: e.target.value }))} />
                <button
                  className="btn-secondary shrink-0"
                  disabled={busy || (newPasswords[u.id] ?? '').length < 8}
                  onClick={() => act(async () => { await callApi('PATCH', { id: u.id, password: newPasswords[u.id] }); setNewPasswords((p) => ({ ...p, [u.id]: '' })) }, 'Password changed.')}
                >
                  Change
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
