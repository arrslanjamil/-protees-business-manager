import { Shirt } from 'lucide-react'

const BODY = 'M16 9 L7 15 L3 37 L10 38 L14 24 V43 H34 V24 L38 38 L45 37 L41 15 L32 9'
const SHAPES: Record<'hoodie' | 'sweat' | 'tee' | 'frock' | 'trouser', string[]> = {
  hoodie: [`${BODY} C30 18 18 18 16 9Z`, 'M16 10 C12 0 36 0 32 10 C30 18 18 18 16 10Z', 'M17 31 H31 L34 39 H14Z'],
  sweat: [`${BODY} C29 13 19 13 16 9Z`],
  tee: ['M16 8 L3 15 L8 24 L14 21 V43 H34 V21 L40 24 L45 15 L32 8 C29 13 19 13 16 8Z'],
  frock: ['M18 5 L13 9 L16 20 L6 43 H42 L32 20 L35 9 L30 5 C28 11 20 11 18 5Z', 'M16 20 H32'],
  trouser: ['M14 5 H34 L38 43 H27 L24 18 L21 43 H10Z', 'M14 11 H34'],
}

/** The drawing says what it is, the colour says who it is for. */
function look(name: string): { shape: keyof typeof SHAPES; color: string } | null {
  const n = name.toLowerCase()
  const shape = n.includes('hood') ? 'hoodie' : n.includes('sweat') ? 'sweat' : n.includes('shirt') ? 'tee' : n.includes('frock') ? 'frock' : n.includes('trouser') ? 'trouser' : null
  if (!shape) return null
  const color = shape === 'frock' || n.includes('girl') ? 'text-neon-pink' : n.includes('boy') ? 'text-neon-green' : n.includes('kid') ? 'text-neon-amber' : 'text-neon-cyan'
  return { shape, color }
}

/** A drawing per category, so operators can find the right row without reading. */
export function CategoryIcon({ name, size = 44 }: { name: string; size?: number }) {
  const found = look(name)
  if (!found) return <Shirt size={size} className="shrink-0 text-slate-400" aria-hidden />
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} className={`shrink-0 ${found.color}`} aria-hidden>
      {SHAPES[found.shape].map((d) => (
        <path key={d} d={d} fill="currentColor" fillOpacity={0.22} stroke="currentColor" strokeWidth={2} strokeLinejoin="round" />
      ))}
    </svg>
  )
}
