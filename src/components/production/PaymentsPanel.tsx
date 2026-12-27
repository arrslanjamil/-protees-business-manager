import { useState } from 'react'
import { BadgeCheck, Clock, Wallet } from 'lucide-react'
import { useProduction } from '@/context/ProductionContext'
import { useToast } from '@/context/ToastContext'
import { Modal } from '@/components/ui/Modal'
import { BatchHeader } from './BatchHeader'
import { Empty } from './parts'
import { batchName, type ProductionPayment } from '@/lib/production'
import { errorMessage, formatCurrency } from '@/lib/utils'

/** 'owner' only shows money that quality has authorised; departments also see the estimate. */
export type PaymentView = 'owner' | 'department'

export function PaymentLine({ payment: p, view }: { payment: ProductionPayment; view: PaymentView }) {
  const counted = p.authorised_pieces + p.waiting_pieces
  const lines = [
    { show: p.authorised_pieces > 0, icon: BadgeCheck, tone: 'text-neon-green', label: `Final · ${p.authorised_pieces} pieces`, amount: formatCurrency(Number(p.authorised_amount)) },
    { show: view === 'department' && p.waiting_pieces > 0, icon: Clock, tone: 'text-neon-amber', label: `Not authorised yet · ${p.waiting_pieces} pieces`, amount: formatCurrency(Number(p.waiting_amount)) },
    { show: view === 'department' && counted === 0, icon: Clock, tone: 'text-slate-400', label: `About · ${p.stitched} pieces`, amount: `≈ ${formatCurrency(Number(p.estimate))}` },
  ].filter((l) => l.show)
  if (lines.length === 0) return null
  return (
    <div className="space-y-2">
      {lines.map(({ icon: Icon, tone, label, amount }) => (
        <div key={label} className={`flex items-center justify-between gap-3 rounded-2xl bg-white/[0.03] px-4 py-3 ${tone}`}>
          <span className="flex items-center gap-2 text-sm font-bold"><Icon size={22} className="shrink-0" /> {label}</span>
          <span className="shrink-0 text-xl font-bold">{amount}</span>
        </div>
      ))}
      {p.rates_missing && <p className="text-sm text-neon-red">The owner has not set every rate yet, so this amount is not complete.</p>}
    </div>
  )
}

/** What each team earned in stitching and clipping. Nobody types an amount: it comes from the pieces and the owner's rates. */
export function PaymentsPanel({ view, mayAuthorise = false }: { view: PaymentView; mayAuthorise?: boolean }) {
  const { batches, payments, authorisePayment } = useProduction()
  const { showToast } = useToast()
  const [asking, setAsking] = useState<ProductionPayment | null>(null)
  const [busy, setBusy] = useState(false)

  const batchById = new Map(batches.map((b) => [b.id, b]))
  const shown = payments
    .filter((p) => batchById.has(p.batch_id) && (view === 'owner' ? p.authorised_pieces > 0 : !mayAuthorise || p.waiting_pieces + p.authorised_pieces > 0))
    .sort((a, b) => Number(b.waiting_pieces > 0) - Number(a.waiting_pieces > 0) || b.batch_id - a.batch_id)
  const total = (pick: (p: ProductionPayment) => number) => shown.reduce((sum, p) => sum + pick(p), 0)
  const askingBatch = asking && batchById.get(asking.batch_id)

  async function authorise(p: ProductionPayment) {
    setBusy(true)
    try {
      await authorisePayment(p.batch_id, p.waiting_pieces)
      showToast('success', 'Payment authorised')
      setAsking(null)
    } catch (err) {
      showToast('error', errorMessage(err, 'Not saved. Try again.'))
    } finally {
      setBusy(false)
    }
  }

  if (shown.length === 0) return <Empty icon={Wallet} text="No payments yet" />

  return (
    <div className="space-y-4">
      <div className="card text-center">
        <p className="text-sm font-bold text-slate-400">Final payment, not paid yet</p>
        <p className="text-4xl font-bold text-neon-green">{formatCurrency(total((p) => Number(p.authorised_amount) - Number(p.paid_amount)))}</p>
        {total((p) => Number(p.paid_amount)) > 0 && <p className="mt-1 text-sm text-slate-400">Paid already: {formatCurrency(total((p) => Number(p.paid_amount)))}</p>}
      </div>
      {shown.map((p) => (
        <div key={p.batch_id} className="card space-y-3">
          <BatchHeader batch={batchById.get(p.batch_id)!} />
          <PaymentLine payment={p} view={view} />
          {mayAuthorise && p.waiting_pieces > 0 && (
            <button className="btn-primary w-full py-4 text-lg" disabled={p.rates_missing} onClick={() => setAsking(p)}><BadgeCheck size={26} /> Authorise</button>
          )}
        </div>
      ))}
      <Modal open={asking !== null} onClose={() => setAsking(null)} title={askingBatch ? `Authorise ${batchName(askingBatch)}?` : ''} maxWidth="max-w-sm">
        {asking && (
          <div className="space-y-5 text-center">
            <p className="text-lg text-slate-300">{asking.waiting_pieces} pieces passed</p>
            <p className="text-4xl font-bold text-neon-green">{formatCurrency(Number(asking.waiting_amount))}</p>
            <p className="text-base text-slate-400">After this the pieces and payment cannot be changed.</p>
            <button className="btn-primary w-full py-5 text-xl" disabled={busy} onClick={() => authorise(asking)}><BadgeCheck size={26} /> Yes, authorise</button>
          </div>
        )}
      </Modal>
    </div>
  )
}
