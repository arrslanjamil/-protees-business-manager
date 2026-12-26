import { useMemo, useState } from 'react'
import { Plus, Trash2, Wallet } from 'lucide-react'
import { useData } from '@/context/DataContext'
import { useCollections } from '@/context/CollectionsContext'
import { useAttendance } from '@/context/AttendanceContext'
import { Modal } from '@/components/ui/Modal'
import { EmptyState } from '@/components/ui/EmptyState'
import { Badge } from '@/components/ui/Badge'
import { SearchableSelect } from '@/components/ui/SearchableSelect'
import { MONTH_NAMES } from '@/lib/types'
import { computePayrollDeductions, formatHours, summarizeAttendance } from '@/lib/attendance'
import { classNames, errorMessage, formatCurrency, formatDate, todayISO } from '@/lib/utils'

const now = new Date()

export function SalaryPage() {
  const { employeesWithBalance, salaryPayments, itemPurchases, recordSalaryPayment, deleteSalaryPayment, suggestedDeduction, balanceFor } = useData()
  const { attendance, attendanceSettings } = useAttendance()
  const [modalOpen, setModalOpen] = useState(false)
  const [employeeName, setEmployeeName] = useState('')
  const [baseAmount, setBaseAmount] = useState('')
  const [piecesCompleted, setPiecesCompleted] = useState('')
  const [overtimeHoursInput, setOvertimeHoursInput] = useState('')
  const [extrasDescription, setExtrasDescription] = useState('')
  const [overtimeAmount, setOvertimeAmount] = useState('')
  const [includeOvertime, setIncludeOvertime] = useState(false)
  const [deduction, setDeduction] = useState('')
  const [month, setMonth] = useState(now.getMonth() + 1)
  const [year, setYear] = useState(now.getFullYear())
  const [paymentDate, setPaymentDate] = useState(todayISO())
  const [notes, setNotes] = useState('')
  const [paymentMethod, setPaymentMethod] = useState<'Cash' | 'Online'>('Cash')
  const [bankAccountId, setBankAccountId] = useState<number | ''>('')
  const [referenceNumber, setReferenceNumber] = useState('')
  const { bankAccounts } = useCollections()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [otherDeductionReason, setOtherDeductionReason] = useState('')
  const [otherDeductionAmount, setOtherDeductionAmount] = useState('')

  // Only active employees can be picked for a NEW payment — historical
  // payments to someone since marked inactive stay untouched below.
  const activeEmployees = useMemo(() => employeesWithBalance.filter((e) => e.is_active), [employeesWithBalance])

  const selectedEmployee = employeesWithBalance.find((e) => e.name === employeeName)
  const isContract = selectedEmployee?.employee_type === 'contract'
  const [rateInput, setRateInput] = useState('')
  const defaultRate = Number(selectedEmployee?.rate_per_piece ?? 0)
  const ratePerPiece = rateInput.trim() !== '' ? Number(rateInput) || 0 : defaultRate

  const sortedPayments = useMemo(
    () => [...salaryPayments].sort((a, b) => {
      const dateCompare = new Date(b.payment_date).getTime() - new Date(a.payment_date).getTime()
      // If dates are the same, sort by ID descending (latest entries first)
      return dateCompare !== 0 ? dateCompare : (b.id - a.id)
    }),
    [salaryPayments]
  )

  // --- Attendance for the selected employee + pay period ----------------------
  const daysInMonth = new Date(year, month, 0).getDate()
  const salaryDueInfo = useMemo(() => {
    if (!selectedEmployee) return null
    const day = selectedEmployee.salary_date
    const lastPayment = salaryPayments
      .filter((p) => p.employee_name === selectedEmployee.name)
      .reduce<string | null>((latest, p) => (!latest || p.payment_date > latest ? p.payment_date : latest), null)
    if (day == null) return { day: null, dueDate: null, daysLeft: null, lastPayment }
    const dueDay = Math.min(day, daysInMonth)
    const dueDate = `${year}-${String(month).padStart(2, '0')}-${String(dueDay).padStart(2, '0')}`
    const toUtc = (iso: string) => {
      const [y, m, d] = iso.split('-').map(Number)
      return Date.UTC(y, m - 1, d)
    }
    const daysLeft = Math.round((toUtc(dueDate) - toUtc(todayISO())) / 86400000)
    return { day, dueDate, daysLeft, lastPayment }
  }, [selectedEmployee, salaryPayments, month, year, daysInMonth])
  const periodStart = `${year}-${String(month).padStart(2, '0')}-01`
  const periodEnd = `${year}-${String(month).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`
  const periodAttendance = useMemo(
    () => (selectedEmployee ? attendance.filter((a) => a.employee_id === selectedEmployee.id && a.date >= periodStart && a.date <= periodEnd) : []),
    [attendance, selectedEmployee, periodStart, periodEnd]
  )
  const attendanceSummary = useMemo(() => summarizeAttendance(periodAttendance), [periodAttendance])
  const deductionBreakdown = useMemo(
    () =>
      attendanceSettings && selectedEmployee
        ? computePayrollDeductions(attendanceSummary, Number(selectedEmployee.salary), daysInMonth, attendanceSettings)
        : null,
    [attendanceSummary, attendanceSettings, selectedEmployee, daysInMonth]
  )
  // Hourly rate from monthly salary (8 hours standard working day, 30 days standard month)
  const STANDARD_HOURS_PER_DAY = 8
  const STANDARD_DAYS_PER_MONTH = 30
  const hourlyRate = !isContract && selectedEmployee ? Number(selectedEmployee.salary) / STANDARD_DAYS_PER_MONTH / STANDARD_HOURS_PER_DAY : 0

  // Overtime from manual hours input
  const overtimeHours = Number(overtimeHoursInput) || 0
  const calculateOvertimeAmount = (hours: number) => Math.round(hours * hourlyRate)
  const overtimeAmountFromHours = calculateOvertimeAmount(overtimeHours)
  const computedOvertimeAmount = Math.round(attendanceSummary.totalOvertimeHours * hourlyRate)

  /** The attendance checkbox is a shortcut, not a separate input path: it
   * fills the Overtime (Rs) field so what gets paid is always the number on
   * screen, and the user can still edit it afterwards. */
  function applyAttendanceOvertime(checked: boolean) {
    setIncludeOvertime(checked)
    setOvertimeAmount(checked ? String(computedOvertimeAmount) : '')
  }

  function openCreate() {
    setEmployeeName('')
    setBaseAmount('')
    setPiecesCompleted('')
    setRateInput('')
    setOvertimeHoursInput('')
    setOvertimeAmount('')
    setExtrasDescription('')
    setIncludeOvertime(false)
    setDeduction('')
    setMonth(now.getMonth() + 1)
    setYear(now.getFullYear())
    setPaymentDate(todayISO())
    setNotes('')
    setPaymentMethod('Cash')
    setBankAccountId('')
    setReferenceNumber('')
    setError(null)
    setModalOpen(true)
  }

  function handleEmployeeChange(name: string) {
    setEmployeeName(name)
    const emp = employeesWithBalance.find((e) => e.name === name)
    if (!emp) return
    setPiecesCompleted('')
    setRateInput('')
    // Clear the amount too, not just the checkbox: now that the typed field is
    // what actually gets paid, leaving it behind would carry one employee's
    // overtime onto the next one picked in the same modal.
    setIncludeOvertime(false)
    setOvertimeAmount('')
    setExtrasDescription('')
    setOtherDeductionReason('')
    setOtherDeductionAmount('')
    if (emp.employee_type === 'contract') {
      setBaseAmount('')
      setDeduction('0')
    } else {
      setBaseAmount(String(emp.salary))
      const advanceDeduction = suggestedDeduction(name, 'cutting_department', Number(emp.salary))
      setDeduction(String(advanceDeduction))
    }
  }

  function handlePiecesChange(value: string) {
    setPiecesCompleted(value)
    if (isContract && employeeName) {
      const gross = (Number(value) || 0) * ratePerPiece
      setDeduction(String(suggestedDeduction(employeeName, 'cutting_department', gross)))
    }
  }

  function handleRateChange(value: string) {
    setRateInput(value)
    if (isContract && employeeName) {
      const rate = value.trim() !== '' ? Number(value) || 0 : defaultRate
      const gross = (Number(piecesCompleted) || 0) * rate
      setDeduction(String(suggestedDeduction(employeeName, 'cutting_department', gross)))
    }
  }

  const currentBalance = employeeName ? balanceFor(employeeName, 'cutting_department') : 0
  const pieces = Number(piecesCompleted) || 0
  const base = isContract ? pieces * ratePerPiece : Number(baseAmount) || 0
  // The typed Overtime (Rs) field is the source of truth for every employee
  // type. Monthly employees briefly had no manual field at all — overtime was
  // driven solely by an attendance checkbox that needs attendance_settings to
  // price the hours, and that table does not exist, so hourlyRate was always 0
  // and the checkbox never even rendered. Attendance now pre-fills this field
  // when it has hours to offer, and stays out of the way when it does not.
  const overtime = Number(overtimeAmount) || 0
  const ded = Number(deduction) || 0
  const otherDeduction = Number(otherDeductionAmount) || 0
  const attendanceDeductionTotal = deductionBreakdown?.totalDeduction ?? 0
  const outstandingItems = useMemo(
    () => itemPurchases.filter((i) => i.employee_name === employeeName && i.salary_payment_id == null),
    [itemPurchases, employeeName]
  )
  const itemDeductionTotal = outstandingItems.reduce((sum, i) => sum + Number(i.price), 0)
  const totalDeductions = ded + otherDeduction + itemDeductionTotal + attendanceDeductionTotal
  const net = Math.max(0, base + overtime - totalDeductions)

  async function handleSave() {
    if (!employeeName) {
      setError('Select an employee.')
      return
    }
    if (isContract) {
      if (Number.isNaN(pieces) || pieces <= 0) {
        setError('Enter a valid number of pieces completed.')
        return
      }
    } else if (Number.isNaN(base) || base < 0) {
      setError('Enter a valid base salary amount.')
      return
    }
    if (overtime < 0) {
      setError(isContract ? 'Extras cannot be negative.' : 'Overtime cannot be negative.')
      return
    }
    if (isContract && overtime > 0 && !extrasDescription.trim()) {
      setError('Write what the extras were for (for example the pattern name).')
      return
    }
    if (ded < 0 || ded > base + overtime) {
      setError('Deduction cannot be negative or exceed the gross amount + overtime.')
      return
    }
    if (ded > currentBalance) {
      setError(`Deduction can't exceed the outstanding advance balance (${formatCurrency(currentBalance)}).`)
      return
    }
    if (totalDeductions > base + overtime) {
      setError('Total deductions cannot exceed the gross amount + overtime.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      await recordSalaryPayment({
        employeeName,
        baseAmount: base,
        overtimeAmount: overtime,
        deductionAmount: ded,
        month,
        year,
        paymentDate,
        notes: notes.trim() || undefined,
        paymentMethod,
        bankAccountId: paymentMethod === 'Online' && bankAccountId ? Number(bankAccountId) : null,
        referenceNumber: paymentMethod === 'Online' ? referenceNumber.trim() || undefined : undefined,
        piecesCompleted: isContract ? pieces : null,
        ratePerPiece: isContract ? ratePerPiece : null,
        overtimeHours: isContract ? null : attendanceSummary.totalOvertimeHours || null,
        overtimeIncluded: overtime > 0,
        absentDeduction: deductionBreakdown?.absentDeduction ?? 0,
        lateDeduction: deductionBreakdown?.lateDeduction ?? 0,
        leaveDeduction: deductionBreakdown?.leaveDeduction ?? 0,
        otherDeduction,
        otherDeductionReason: otherDeductionReason.trim() || null,
        extrasDescription: isContract ? extrasDescription.trim() || null : null,
        itemPurchaseIds: outstandingItems.map((i) => i.id),
      })
      setModalOpen(false)
    } catch (err) {
      setError(errorMessage(err, 'Failed to record salary payment.'))
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete(id: number) {
    if (!confirm('Delete this salary payment record? Linked advance deductions will be removed and item purchases will be due again.')) return
    await deleteSalaryPayment(id)
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold text-white">Salary</h1>
          <p className="mt-1 text-sm text-slate-400">Monthly payroll. Attendance-based deductions apply automatically; overtime needs your approval.</p>
        </div>
        <button className="btn-primary" onClick={openCreate}>
          <Plus size={16} /> Record Payment
        </button>
      </div>

      {sortedPayments.length === 0 ? (
        <EmptyState icon={Wallet} title="No salary payments yet" description="Record your first salary payment to see history here." />
      ) : (
        <div className="card overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-white/5 text-left text-xs uppercase tracking-wider text-slate-500">
                <th className="px-5 py-3.5">Employee</th>
                <th className="px-5 py-3.5">Period</th>
                <th className="px-5 py-3.5">Base</th>
                <th className="px-5 py-3.5">Overtime / Extras</th>
                <th className="px-5 py-3.5">Deductions</th>
                <th className="px-5 py-3.5">Net Paid</th>
                <th className="px-5 py-3.5">Method</th>
                <th className="px-5 py-3.5">Date</th>
                <th className="px-5 py-3.5">Added By</th>
                <th className="px-5 py-3.5" />
              </tr>
            </thead>
            <tbody>
              {sortedPayments.map((p) => {
                const totalDeduction =
                  Number(p.deduction_amount) +
                  Number(p.security_deduction) +
                  Number(p.other_deduction) +
                  Number(p.item_deduction) +
                  Number(p.absent_deduction) +
                  Number(p.late_deduction) +
                  Number(p.leave_deduction)
                return (
                  <tr key={p.id} className="border-b border-white/5 last:border-0 hover:bg-white/[0.02]">
                    <td className="px-5 py-3.5 font-medium text-white">{p.employee_name}</td>
                    <td className="px-5 py-3.5 text-slate-400">
                      {MONTH_NAMES[p.month - 1]} {p.year}
                    </td>
                    <td className="px-5 py-3.5 text-slate-300">
                      {formatCurrency(p.base_amount)}
                      {p.pieces_completed != null && p.rate_per_piece != null && (
                        <span className="ml-1.5 text-[11px] text-slate-500">
                          ({p.pieces_completed} × {formatCurrency(p.rate_per_piece)})
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3.5">
                      {p.overtime_amount > 0 ? (
                        <div>
                          <span className="text-neon-cyan">+{formatCurrency(p.overtime_amount)}</span>
                          {p.extras_description && <p className="mt-0.5 text-[11px] text-slate-500">Extras: {p.extras_description}</p>}
                        </div>
                      ) : p.overtime_hours ? (
                        <span className="text-slate-500" title="Available but not included">
                          {formatHours(p.overtime_hours)} unused
                        </span>
                      ) : (
                        <span className="text-slate-600">—</span>
                      )}
                    </td>
                    <td className="px-5 py-3.5">
                      {totalDeduction > 0 ? (
                        <div>
                          <Badge color="red">-{formatCurrency(totalDeduction)}</Badge>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            {[
                              Number(p.deduction_amount) > 0 && `Advance ${formatCurrency(p.deduction_amount)}`,
                              Number(p.security_deduction) > 0 && `Security ${formatCurrency(p.security_deduction)}`,
                              Number(p.item_deduction) > 0 && `Items ${formatCurrency(p.item_deduction)}`,
                              Number(p.other_deduction) > 0 && `${p.other_deduction_reason || 'Other'} ${formatCurrency(p.other_deduction)}`,
                              Number(p.absent_deduction) > 0 && `Absent ${formatCurrency(p.absent_deduction)}`,
                              Number(p.late_deduction) > 0 && `Late ${formatCurrency(p.late_deduction)}`,
                              Number(p.leave_deduction) > 0 && `Leave ${formatCurrency(p.leave_deduction)}`,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        </div>
                      ) : (
                        <span className="text-slate-600">—</span>
                      )}
                    </td>
                    <td className="px-5 py-3.5 font-semibold text-neon-green">{formatCurrency(p.net_amount)}</td>
                    <td className="px-5 py-3.5">
                      {p.payment_method ? <Badge color="slate">{p.payment_method}</Badge> : <span className="text-slate-600">—</span>}
                      {p.bank_account_id != null && <p className="mt-0.5 text-[11px] text-slate-500">{bankAccounts.find((b) => b.id === p.bank_account_id)?.name ?? 'Bank'}</p>}
                      {p.reference_number && <p className="mt-0.5 text-[11px] text-slate-500">Ref: {p.reference_number}</p>}
                    </td>
                    <td className="px-5 py-3.5 text-slate-500">{formatDate(p.payment_date)}</td>
                    <td className="px-5 py-3.5 text-slate-500">{p.created_by_username ?? '—'}</td>
                    <td className="px-5 py-3.5 text-right">
                      <button className="rounded-lg p-1.5 text-slate-500 hover:bg-neon-red/10 hover:text-neon-red" onClick={() => handleDelete(p.id)}>
                        <Trash2 size={15} />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Record Salary Payment" subtitle="Attendance-based deductions apply automatically; overtime needs your approval" maxWidth="max-w-xl">
        <div className="space-y-4">
          <div>
            <label className="label-field">Employee</label>
            <SearchableSelect
              value={employeeName}
              onChange={handleEmployeeChange}
              options={activeEmployees.map((emp) => ({ value: emp.name, label: emp.name }))}
              placeholder="Select employee…"
              searchPlaceholder="Search employee…"
              emptyMessage="No employee found"
            />
            {selectedEmployee && salaryDueInfo && (
              <div className="mt-2 space-y-1 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-400">Salary date</span>
                  <span className="font-semibold text-white">
                    {salaryDueInfo.day != null ? `${salaryDueInfo.day} of every month` : 'Not set'}
                  </span>
                </div>
                {salaryDueInfo.dueDate && salaryDueInfo.daysLeft != null && (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-slate-400">
                      Due for {MONTH_NAMES[month - 1]} {year}
                    </span>
                    <span
                      className={classNames(
                        'font-semibold',
                        salaryDueInfo.daysLeft > 0 ? 'text-neon-amber' : 'text-neon-green'
                      )}
                    >
                      {formatDate(salaryDueInfo.dueDate)} ·{' '}
                      {salaryDueInfo.daysLeft > 0
                        ? `not yet due (in ${salaryDueInfo.daysLeft} day${salaryDueInfo.daysLeft === 1 ? '' : 's'})`
                        : salaryDueInfo.daysLeft === 0
                          ? 'due today'
                          : `date has passed (${-salaryDueInfo.daysLeft} day${salaryDueInfo.daysLeft === -1 ? '' : 's'} ago)`}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-400">Last salary paid</span>
                  <span className="text-slate-300">{salaryDueInfo.lastPayment ? formatDate(salaryDueInfo.lastPayment) : 'No payment yet'}</span>
                </div>
                {selectedEmployee.join_date && (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-slate-400">Joined</span>
                    <span className="text-slate-300">{formatDate(selectedEmployee.join_date)}</span>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label-field">Month</label>
              <select className="input-field" value={month} onChange={(e) => setMonth(Number(e.target.value))}>
                {MONTH_NAMES.map((m, idx) => (
                  <option key={m} value={idx + 1}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label-field">Year</label>
              <input type="number" className="input-field" value={year} onChange={(e) => setYear(Number(e.target.value))} />
            </div>
          </div>

          {isContract ? (
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="label-field">Pieces completed</label>
                <input
                  type="number"
                  className="input-field"
                  value={piecesCompleted}
                  onChange={(e) => handlePiecesChange(e.target.value)}
                  placeholder="e.g. 500"
                />
              </div>
              <div>
                <label className="label-field">Rate per piece (Rs)</label>
                <input
                  type="number"
                  className="input-field"
                  value={rateInput}
                  onChange={(e) => handleRateChange(e.target.value)}
                  placeholder={String(defaultRate)}
                />
                <p className="mt-1 text-[11px] text-slate-500">Default {formatCurrency(defaultRate)} — type a number to change it for this payment.</p>
              </div>
            </div>
          ) : (
            <div>
              <label className="label-field">Base salary</label>
              <input type="number" className="input-field" value={baseAmount} onChange={(e) => setBaseAmount(e.target.value)} placeholder="0" />
            </div>
          )}

          {isContract ? (
            <div className="space-y-3">
              <div>
                <label className="label-field">Extras — what was it for?</label>
                <input
                  className="input-field"
                  value={extrasDescription}
                  onChange={(e) => setExtrasDescription(e.target.value)}
                  placeholder="e.g. pattern name"
                />
              </div>
              <div>
                <label className="label-field">Extras amount (Rs)</label>
                <input
                  type="number"
                  className="input-field"
                  value={overtimeAmount}
                  onChange={(e) => {
                    setOvertimeAmount(e.target.value)
                    setIncludeOvertime(false)
                  }}
                  placeholder="0"
                />
                <p className="mt-1 text-xs text-slate-500">Money paid on top of the piece amount. It is added to this payment.</p>
              </div>
            </div>
          ) : (
          <div className="space-y-3">
            <div>
              <label className="label-field">Overtime Hours</label>
              <input
                type="number"
                className="input-field"
                value={overtimeHoursInput}
                onChange={(e) => {
                  setOvertimeHoursInput(e.target.value)
                  const hours = Number(e.target.value) || 0
                  setOvertimeAmount(String(calculateOvertimeAmount(hours)))
                }}
                placeholder="0"
                step="0.5"
              />
              <p className="mt-1 text-xs text-slate-500">Hourly rate: {formatCurrency(Math.round(hourlyRate))}/hour</p>
            </div>

            <div>
              <label className="label-field">Overtime Amount (Rs)</label>
              <div className="flex gap-2 items-center">
                <input
                  type="number"
                  className="input-field"
                  value={overtimeAmount}
                  onChange={(e) => {
                    setOvertimeAmount(e.target.value)
                    setIncludeOvertime(false)
                  }}
                  placeholder="0"
                />
                {overtimeHoursInput && overtimeAmountFromHours > 0 && (
                  <span className="text-xs text-neon-cyan font-semibold">({overtimeHoursInput}h × {formatCurrency(Math.round(hourlyRate))} = {formatCurrency(overtimeAmountFromHours)})</span>
                )}
              </div>
              <p className="mt-1 text-xs text-slate-500">Auto-calculated from hours, or edit manually</p>
            </div>
          </div>
          )}

          {employeeName && (
            <div className="space-y-3 rounded-xl border border-white/10 bg-white/[0.02] p-3.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Attendance — {MONTH_NAMES[month - 1]} {year}</p>
              <div className="grid grid-cols-3 gap-2 text-center text-xs sm:grid-cols-6">
                <div>
                  <p className="font-display text-sm font-bold text-neon-green">{attendanceSummary.presentDays}</p>
                  <p className="text-slate-500">Present</p>
                </div>
                <div>
                  <p className="font-display text-sm font-bold text-neon-red">{attendanceSummary.absentDays}</p>
                  <p className="text-slate-500">Absent</p>
                </div>
                <div>
                  <p className="font-display text-sm font-bold text-neon-amber">{attendanceSummary.lateDays}</p>
                  <p className="text-slate-500">Late</p>
                </div>
                <div>
                  <p className="font-display text-sm font-bold text-neon-purple">{attendanceSummary.paidLeaveDays + attendanceSummary.unpaidLeaveDays}</p>
                  <p className="text-slate-500">On Leave</p>
                </div>
                <div>
                  <p className="font-display text-sm font-bold text-white">{attendanceSummary.holidayDays}</p>
                  <p className="text-slate-500">Holiday</p>
                </div>
                <div>
                  <p className="font-display text-sm font-bold text-neon-cyan">{formatHours(attendanceSummary.totalOvertimeHours)}</p>
                  <p className="text-slate-500">Overtime</p>
                </div>
              </div>

              {!isContract && attendanceSummary.totalOvertimeHours > 0 && (
                <label className="flex items-center justify-between gap-3 rounded-lg bg-white/[0.02] px-3 py-2">
                  <span className="flex items-center gap-2 text-xs text-slate-300">
                    <input type="checkbox" checked={includeOvertime} onChange={(e) => applyAttendanceOvertime(e.target.checked)} />
                    Use Attendance Overtime ({formatHours(attendanceSummary.totalOvertimeHours)} available)
                  </span>
                  <span className="text-xs font-semibold text-neon-cyan">+{formatCurrency(computedOvertimeAmount)}</span>
                </label>
              )}

              {deductionBreakdown && attendanceDeductionTotal > 0 && (
                <div className="space-y-1 text-xs text-slate-400">
                  {deductionBreakdown.absentDeduction > 0 && (
                    <div className="flex items-center justify-between">
                      <span>Absent Deduction</span>
                      <span className="text-neon-red">-{formatCurrency(deductionBreakdown.absentDeduction)}</span>
                    </div>
                  )}
                  {deductionBreakdown.leaveDeduction > 0 && (
                    <div className="flex items-center justify-between">
                      <span>Unpaid Leave Deduction</span>
                      <span className="text-neon-red">-{formatCurrency(deductionBreakdown.leaveDeduction)}</span>
                    </div>
                  )}
                  {deductionBreakdown.lateDeduction > 0 && (
                    <div className="flex items-center justify-between">
                      <span>Late Deduction</span>
                      <span className="text-neon-red">-{formatCurrency(deductionBreakdown.lateDeduction)}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {employeeName && (
            <div>
              <label className="label-field">
                Deduct this month from advance <span className="text-slate-600">(outstanding: {formatCurrency(currentBalance)})</span>
              </label>
              <input type="number" className="input-field" value={deduction} onChange={(e) => setDeduction(e.target.value)} placeholder="0" />
              <p className="mt-2 text-xs text-slate-400">
                Remaining for next month: <span className="font-semibold text-neon-cyan">{formatCurrency(Math.max(0, currentBalance - Number(deduction) || 0))}</span>
              </p>

              <div className="mt-4 grid grid-cols-2 gap-3">
                <div>
                  <label className="label-field text-xs">Other Deduction Reason</label>
                  <input type="text" className="input-field" value={otherDeductionReason} onChange={(e) => setOtherDeductionReason(e.target.value)} placeholder="e.g. Tax, Fine" />
                </div>
                <div>
                  <label className="label-field text-xs">Amount</label>
                  <input type="number" className="input-field" value={otherDeductionAmount} onChange={(e) => setOtherDeductionAmount(e.target.value)} placeholder="0" />
                </div>
              </div>

              <div className="mt-2 space-y-1.5 rounded-xl bg-white/[0.02] px-3.5 py-2.5 text-xs text-slate-400">
                {isContract && (
                  <div className="flex items-center justify-between">
                    <span>Pieces × Rate</span>
                    <span className="text-slate-300">
                      {pieces} × {formatCurrency(ratePerPiece)}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <span>{isContract ? 'Gross Amount' : 'Salary Amount'}</span>
                  <span className="text-slate-300">{formatCurrency(base)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>{isContract ? 'Extras' : 'Overtime Amount'}</span>
                  <span className="text-neon-cyan">+{formatCurrency(overtime)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>Advances Deducted</span>
                  <span className="text-neon-red">-{formatCurrency(ded)}</span>
                </div>
                {attendanceDeductionTotal > 0 && (
                  <div className="flex items-center justify-between">
                    <span>Attendance Deductions</span>
                    <span className="text-neon-red">-{formatCurrency(attendanceDeductionTotal)}</span>
                  </div>
                )}
                {otherDeduction > 0 && (
                  <div className="flex items-center justify-between">
                    <span>{otherDeductionReason || 'Other Deduction'}</span>
                    <span className="text-neon-red">-{formatCurrency(otherDeduction)}</span>
                  </div>
                )}
                {outstandingItems.map((item) => (
                  <div key={item.id} className="flex items-center justify-between">
                    <span>
                      Item · {item.item_type} · {item.item_name}
                    </span>
                    <span className="text-neon-red">-{formatCurrency(item.price)}</span>
                  </div>
                ))}
                <div className="flex items-center justify-between border-t border-white/5 pt-1.5 font-semibold">
                  <span className="text-slate-300">Final Payable Amount</span>
                  <span className="text-neon-green">{formatCurrency(net)}</span>
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="label-field">Payment date</label>
              <input type="date" className="input-field" value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} />
            </div>
            <div>
              <label className="label-field">Notes (optional)</label>
              <input className="input-field" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
            </div>
          </div>
          <div>
            <label className="label-field">Payment Method</label>
            <div className="grid grid-cols-2 gap-2">
              {(['Cash', 'Online'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setPaymentMethod(m)}
                  className={classNames(
                    'rounded-xl border px-3 py-2 text-sm font-semibold transition',
                    paymentMethod === m ? 'border-neon-cyan/50 bg-neon-cyan/10 text-neon-cyan' : 'border-white/10 bg-base-900/60 text-slate-400 hover:text-slate-200'
                  )}
                >
                  {m === 'Cash' ? 'Cash' : 'Online / Bank Transfer'}
                </button>
              ))}
            </div>
          </div>
          {paymentMethod === 'Online' && (
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="label-field">Bank Account (optional)</label>
                <select className="input-field" value={bankAccountId} onChange={(e) => setBankAccountId(e.target.value ? Number(e.target.value) : '')}>
                  <option value="">No bank account selected</option>
                  {bankAccounts.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label-field">Reference (optional)</label>
                <input className="input-field" value={referenceNumber} onChange={(e) => setReferenceNumber(e.target.value)} placeholder="Transfer ID" />
              </div>
            </div>
          )}
          {error && <p className="text-xs text-neon-red">{error}</p>}
          <div className="flex gap-3 pt-2">
            <button className="btn-secondary flex-1" onClick={() => setModalOpen(false)}>
              Cancel
            </button>
            <button className="btn-primary flex-1" onClick={handleSave} disabled={saving}>
              {saving ? 'Saving…' : 'Record Payment'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
