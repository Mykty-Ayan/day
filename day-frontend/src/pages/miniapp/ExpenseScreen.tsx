/**
 * "Expense", as the mockup draws it: the sum, what it was for, the object, then
 * "Expense recorded". The rules are the web form's (`lib/expenses`).
 *
 * Below the mockup part, as the old sheet had them: the other categories, the
 * day, who was paid and a note. An agent's commission needs the agent and the
 * booking, so it stays on the web.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { createExpense } from '../../api/expenses'
import { listAllProperties } from '../../api/properties'
import {
  EXPENSE_CATEGORIES,
  emptyExpenseForm,
  expenseAmount,
  expenseFormError,
  type ExpenseCategory,
  type ExpenseForm,
} from '../../lib/expenses'
import { resultFeedback, tapFeedback } from '../../lib/telegram'
import { errorText } from './errors'
import { formatMoney, toISODate } from './format'
import { DoneView, Field, Page } from './miniapp-ui'

/** The mockup's chips, in its order. */
const SHOWN: ExpenseCategory[] = ['cleaning', 'laundry', 'supplies', 'repairs', 'utilities', 'other']
const MORE = EXPENSE_CATEGORIES.filter((category) => !SHOWN.includes(category) && category !== 'agent_commission')

export default function ExpenseScreen({ today, onBack, onHome }: { today: Date; onBack: () => void; onHome: () => void }) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const [form, setForm] = useState<ExpenseForm>(() => ({ ...emptyExpenseForm(toISODate(today)), category: 'cleaning' }))
  const [error, setError] = useState('')
  const [recorded, setRecorded] = useState('')

  const units = useQuery({ queryKey: ['miniapp', 'units'], queryFn: () => listAllProperties() })
  const flats = (units.data?.items ?? []).filter((flat) => flat.status !== 'archived')
  const unit = flats.find((flat) => flat.id === form.property_id)

  const amount = expenseAmount(form.amount)
  const sum = Number.isFinite(amount) && amount > 0 ? `${formatMoney(amount, i18n.language)} ₸` : ''

  const save = useMutation({
    mutationFn: () =>
      createExpense({
        category: form.category,
        amount,
        spent_on: form.spent_on,
        property_id: form.property_id || null,
        payee: form.payee.trim() || null,
        note: form.note.trim() || null,
        agent_id: null,
        booking_id: null,
      }),
    onSuccess: () => {
      resultFeedback('success')
      queryClient.invalidateQueries({ queryKey: ['miniapp'] })
      setRecorded(
        [
          sum,
          t(`expenses.categories.${form.category}`),
          unit ? t('miniapp.expense.object', { unit: unit.internal_name || unit.name }) : '',
        ]
          .filter(Boolean)
          .join(' · '),
      )
    },
    onError: (failure) => {
      resultFeedback('error')
      setError(errorText(failure, t('expenses.failed'), t))
    },
  })

  if (recorded) {
    return (
      <DoneView
        title={t('miniapp.expense.done')}
        text={recorded}
        actions={[{ label: t('miniapp.flow.toHome'), onClick: onHome, primary: true }]}
        onBack={onHome}
      />
    )
  }

  const change = (next: Partial<ExpenseForm>) => {
    setError('')
    setForm((current) => ({ ...current, ...next }))
  }
  function submit() {
    const problem = expenseFormError(form)
    if (problem) setError(t(problem))
    else save.mutate()
  }

  const label = 'tg-hint mb-1.5 text-[13px] font-bold'
  const pill = (key: string, text: string, active: boolean, onClick: () => void) => (
    <button
      key={key}
      type="button"
      aria-pressed={active}
      disabled={save.isPending}
      onClick={() => {
        tapFeedback()
        onClick()
      }}
      className={`h-11 min-w-[52px] whitespace-nowrap rounded-full border px-3.5 text-sm font-semibold disabled:opacity-60 ${
        active ? 'tg-active border-transparent' : 'tg-surface tg-line'
      }`}
    >
      {text}
    </button>
  )

  return (
    <Page
      title={t('miniapp.home.expense')}
      onBack={onBack}
      main={{
        label: sum ? t('miniapp.expense.record', { amount: sum }) : t('miniapp.expense.recordEmpty'),
        onClick: submit,
        disabled: !sum || save.isPending,
      }}
    >
      <label className="flex shrink-0 flex-col gap-1.5">
        <span className="tg-hint text-[13px] font-bold">{t('miniapp.pay.sum')}</span>
        <input
          inputMode="decimal"
          placeholder="0"
          value={form.amount}
          onChange={(event) => change({ amount: event.target.value })}
          className="tg-surface tg-line h-[52px] rounded-xl border px-3.5 text-xl font-bold outline-none"
        />
      </label>

      <div className="shrink-0">
        <p className={label}>{t('miniapp.expense.what')}</p>
        <div className="flex flex-wrap gap-1.5">
          {SHOWN.map((category) =>
            pill(category, t(`expenses.categories.${category}`), form.category === category, () => change({ category })),
          )}
        </div>
      </div>

      <div className="shrink-0">
        <p className={label}>{t('miniapp.newBooking.rowUnit')}</p>
        {units.isError && <p className="text-sm">{errorText(units.error, t('miniapp.flatsFailed'), t)}</p>}
        <div className="flex flex-wrap gap-1.5">
          {pill('none', t('miniapp.expense.noObject'), !form.property_id, () => change({ property_id: '' }))}
          {flats.map((flat) =>
            pill(flat.id, flat.internal_name || flat.name, form.property_id === flat.id, () => change({ property_id: flat.id })),
          )}
        </div>
      </div>

      {error && (
        <p role="alert" className="tg-bad tg-bad-text shrink-0 rounded-[14px] px-3.5 py-3 text-sm">
          {error}
        </p>
      )}

      <label className="block shrink-0">
        <span className={`${label} block`}>{t('miniapp.expense.otherCategory')}</span>
        <select
          value={SHOWN.includes(form.category) ? '' : form.category}
          disabled={save.isPending}
          onChange={(event) => change({ category: (event.target.value || 'cleaning') as ExpenseCategory })}
          className="tg-surface min-h-[44px] w-full rounded-xl px-3 text-sm outline-none"
        >
          <option value="">—</option>
          {MORE.map((category) => (
            <option key={category} value={category}>
              {t(`expenses.categories.${category}`)}
            </option>
          ))}
        </select>
      </label>
      <Field label={t('expenses.day')} type="date" value={form.spent_on} onChange={(value) => change({ spent_on: value })} />
      <Field label={t('expenses.payee')} value={form.payee} onChange={(value) => change({ payee: value })} />
      <Field label={t('expenses.note')} value={form.note} onChange={(value) => change({ note: value })} />
    </Page>
  )
}
