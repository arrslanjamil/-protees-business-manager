import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Trash2, Wallet } from 'lucide-react'
import { useProduction } from '@/context/ProductionContext'
import { useToast } from '@/context/ToastContext'
import { Badge } from '@/components/ui/Badge'
import { BILL_STAGES, isPayable, lastFriday, STAGE_LABELS, summariseBill, type BillSummary } from '@/lib/production'
import { errorMessage, formatCurrency, formatDate } from '@/lib/utils'

function BillTable({ summary }: { summary: BillSummary }) {
  const { categoryName } = useProduction()
  return (
    <div className="space-y-4">
      {BILL_STAGES.map((stage) => {
        const lines = summary.lines.filter((l) => l.stage === stage)
        if (lines.length === 0) return null
        return (
          <div key={stage}>
            <div className="mb-1 flex justify-between text-sm font-semibold text-white">
              <span>{STAGE_LABELS[stage]}</span>
              <span>{formatCurrency(lines.reduce((sum, l) => sum + l.amount, 0))}</span>
            </div>
            {lines.map((l) => (
              <div key={`${l.categoryId}-${l.rate}`} className="flex justify-between gap-3 py-1 text-xs text-slate-400">
                <span>{categoryName(l.categoryId)}: {l.pieces} × {l.rate === null ? <span className="text-neon-red">no rate set</span> : `Rs ${l.rate}`}</span>
                <span className="text-slate-300">{l.rate === null ? '—' : formatCurrency(l.amount)}</span>
              </div>
            ))}
          </div>
        )
      })}
      <div className="flex justify-between border-t border-white/10 pt-3 font-semibold">
        <span className="text-slate-300">Total</span>
        <span className="text-neon-green">{formatCurrency(summary.amount)}</span>
      </div>
    </div>
  )
}

export function BillPanel() {
  const { entries, entryRates, bills, createBill, deleteBill } = useProduction()
  const { showToast } = useToast()
  const navigate = useNavigate()
  const [cutoff, setCutoff] = useState(lastFriday())
  const [busy, setBusy] = useState(false)
  const [openBill, setOpenBill] = useState<number | null>(null)

  const isFriday = cutoff !== '' && new Date(`${cutoff}T12:00:00`).getDay() === 5
  const unbilled = useMemo(() => entries.filter((e) => e.bill_id === null && (e.stage === 'cutting' || e.stage === 'quality') && e.entry_date <= cutoff), [entries, cutoff])
  const summary = useMemo(() => summariseBill(unbilled.filter(isPayable), entryRates), [unbilled, entryRates])
  const unconfirmed = unbilled.filter((e) => !isPayable(e)).reduce((sum, e) => sum + e.quantity, 0)

  async function act(action: () => Promise<void>, done: string) {
    setBusy(true)
    try {
      await action()
      showToast('success', done)
    } catch (err) {
      showToast('error', errorMessage(err, 'Could not save the bill.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-8">
      <section className="card space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <label className="label-field" htmlFor="bill-cutoff">Work done up to Friday</label>
            <input id="bill-cutoff" type="date" className="input-field" value={cutoff} onChange={(e) => setCutoff(e.target.value)} />
          </div>
          <p className="text-xs text-slate-500">Paid on Saturday. Cutting is paid once stitching has received it; stitching, clipping and quality once quality authorises the payment.</p>
        </div>
        {!isFriday && <p className="text-xs text-neon-red">Choose a Friday.</p>}
        {unconfirmed > 0 && (
          <p className="rounded-xl border border-neon-amber/30 bg-neon-amber/5 px-3 py-2 text-xs text-neon-amber">
            {unconfirmed} pieces are not received or authorised yet, so they are not in this bill. They go into the next one.
          </p>
        )}
        {summary.pieces === 0 ? (
          <p className="text-sm text-slate-500">Nothing to pay up to this date yet.</p>
        ) : (
          <>
            <BillTable summary={summary} />
            {summary.missingRates && <p className="text-xs text-neon-red">Set the missing rates in the Rates tab first.</p>}
            <button className="btn-primary w-full" disabled={busy || !isFriday || summary.missingRates} onClick={() => act(() => createBill(cutoff), 'Bill made.')}>
              Make Bill
            </button>
          </>
        )}
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-400">Bills</h2>
        {bills.length === 0 && <p className="text-sm text-slate-500">No bills yet.</p>}
        <div className="space-y-3">
          {bills.map((bill) => {
            const paid = bill.unit_payment_id !== null
            return (
              <div key={bill.id} className="card space-y-3">
                <button type="button" className="flex w-full items-center justify-between gap-3 text-left" onClick={() => setOpenBill(openBill === bill.id ? null : bill.id)}>
                  <span>
                    <span className="block text-sm font-semibold text-white">Up to {formatDate(bill.cutoff_date)}</span>
                    <span className="text-xs text-slate-500">Pay on {formatDate(bill.pay_date)}</span>
                  </span>
                  <span className="flex items-center gap-3">
                    <Badge color={paid ? 'green' : 'amber'}>{paid ? 'Paid' : 'Not paid'}</Badge>
                    <span className="font-bold text-white">{formatCurrency(Number(bill.total_amount))}</span>
                  </span>
                </button>
                {openBill === bill.id && <BillTable summary={summariseBill(entries.filter((e) => e.bill_id === bill.id), entryRates)} />}
                {!paid && (
                  <div className="flex gap-3">
                    <button
                      className="btn-secondary"
                      disabled={busy}
                      onClick={() => confirm('Remove this bill? The pieces go back to unbilled.') && act(() => deleteBill(bill.id), 'Bill removed.')}
                    >
                      <Trash2 size={15} /> Remove
                    </button>
                    <button
                      className="btn-primary flex-1"
                      onClick={() => navigate('/protees-unit', { state: { bill: { id: bill.id, amount: Number(bill.total_amount), cutoff: bill.cutoff_date } } })}
                    >
                      <Wallet size={15} /> Pay this bill
                    </button>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </section>
    </div>
  )
}
