import { NumberBox } from './parts'

export type SizeCounts = Record<string, string>

/** One box per size of the article. An article without a size list gets a single box. */
export function SizeBoxes({ sizes, counts, onChange }: { sizes: string[]; counts: SizeCounts; onChange: (counts: SizeCounts) => void }) {
  return (
    <div className="grid grid-cols-3 gap-3">
      {(sizes.length > 0 ? sizes : ['']).map((size) => (
        <div key={size}>
          <p className="mb-1 text-center text-lg font-bold text-white">{size || 'Pieces'}</p>
          <NumberBox label={size ? `Size ${size}` : 'Pieces'} value={counts[size] ?? ''} onChange={(v) => onChange({ ...counts, [size]: v })} />
        </div>
      ))}
    </div>
  )
}

export const sizeItems = (categoryId: number, counts: SizeCounts) =>
  Object.entries(counts)
    .map(([size, qty]) => ({ category_id: categoryId, size: size || null, quantity: Number(qty) || 0 }))
    .filter((i) => i.quantity !== 0)

/** null when the counts can be saved. */
export function countError(items: { quantity: number }[]): string | null {
  if (items.length === 0) return 'Write the pieces.'
  return items.every((i) => Number.isInteger(i.quantity) && i.quantity > 0) ? null : 'Pieces must be whole numbers.'
}
