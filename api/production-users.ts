import type { VercelRequest, VercelResponse } from '@vercel/node'
import { checkAuthorized, getSupabaseAdmin } from './_shared.js'

const DEPARTMENTS = ['sublimation_head', 'cutting_head', 'stitching_head', 'quality_head', 'store_manager']
const USERNAME = /^[a-z0-9._-]{3,30}$/

/** Department logins for unit production. Only the business owners can call this. */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const auth = await checkAuthorized(req)
  if (!auth.ok) return res.status(401).json({ error: 'Sign in to the Business Manager first.' })

  const admin = getSupabaseAdmin()

  if (req.method === 'GET') {
    const { data, error } = await admin.from('profiles').select('id, name, username, role').not('username', 'is', null).order('created_at')
    if (error) return res.status(500).json({ error: error.message })
    return res.status(200).json({ users: data })
  }

  const body = (req.body ?? {}) as Record<string, unknown>
  const password = typeof body.password === 'string' ? body.password : ''

  if (req.method === 'POST') {
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : ''
    const role = typeof body.role === 'string' ? body.role : ''
    if (!name) return res.status(400).json({ error: "Enter the person's name." })
    if (!USERNAME.test(username)) return res.status(400).json({ error: 'Username must be 3 to 30 letters or numbers, with no spaces.' })
    if (!DEPARTMENTS.includes(role)) return res.status(400).json({ error: 'Choose a department.' })
    if (password.length < 8) return res.status(400).json({ error: 'Password must have at least 8 characters.' })

    const [owner, staff] = await Promise.all([
      admin.from('app_users').select('id').eq('username', username).maybeSingle(),
      admin.from('profiles').select('id').eq('username', username).maybeSingle(),
    ])
    if (owner.error || staff.error) return res.status(500).json({ error: (owner.error ?? staff.error)!.message })
    if (owner.data || staff.data) return res.status(409).json({ error: 'This username is already used.' })

    // Staff sign in by username; the address only exists because Supabase needs one.
    const { data, error } = await admin.auth.admin.createUser({
      email: `${username}@staff.protees.invalid`,
      password,
      email_confirm: true,
      user_metadata: { name },
    })
    if (error || !data.user) return res.status(400).json({ error: error?.message ?? 'Could not create the login.' })

    const { error: profileError } = await admin.from('profiles').upsert({ id: data.user.id, name, username, role })
    if (profileError) {
      await admin.auth.admin.deleteUser(data.user.id)
      return res.status(500).json({ error: profileError.message })
    }
    return res.status(200).json({ ok: true })
  }

  if (req.method === 'PATCH') {
    const id = typeof body.id === 'string' ? body.id : ''
    // Only logins made here have a username, so an owner's own login can never be changed through this.
    const { data: target, error } = await admin.from('profiles').select('id').eq('id', id).not('username', 'is', null).maybeSingle()
    if (error || !target) return res.status(404).json({ error: 'This login was not found.' })

    if ('role' in body) {
      if (body.role !== null && !DEPARTMENTS.includes(body.role as string)) return res.status(400).json({ error: 'Choose a department.' })
      const { error: roleError } = await admin.from('profiles').update({ role: body.role }).eq('id', id)
      if (roleError) return res.status(500).json({ error: roleError.message })
    }
    if ('password' in body) {
      if (password.length < 8) return res.status(400).json({ error: 'Password must have at least 8 characters.' })
      const { error: passwordError } = await admin.auth.admin.updateUserById(id, { password })
      if (passwordError) return res.status(400).json({ error: passwordError.message })
    }
    return res.status(200).json({ ok: true })
  }

  return res.status(405).json({ error: 'Method not allowed.' })
}
