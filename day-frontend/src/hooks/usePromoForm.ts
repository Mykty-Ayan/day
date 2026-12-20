import { useState } from 'react'
import type { PromoErrors, PromoField, PromoForm } from '../lib/promo-codes'

// The id of each field's input, in the order the form shows them.
const FIELD_IDS: Record<PromoField, string> = {
  code: 'promo-code',
  value: 'promo-value',
  stay_until: 'promo-stay-until',
  min_nights: 'promo-min-nights',
  max_uses: 'promo-max-uses',
}

/** Brings a field into view and gives it the focus: the panel is scrolled down to its button when saving is refused. */
export function revealField(field: PromoField) {
  // After the frame that draws the field's sentence, and at once: WebKit (an iPhone) does not carry out a smooth
  // scroll started before that frame, and the sentence stayed out of sight there.
  requestAnimationFrame(() => {
    const input = document.getElementById(FIELD_IDS[field])
    if (!input) return
    input.scrollIntoView({ block: 'center' })
    input.focus({ preventScroll: true })
  })
}

/** The first field the check marked wrong is shown; true when there was one. */
export function revealFirstWrong(errors: PromoErrors): boolean {
  const [wrong] = Object.keys(errors) as PromoField[]
  if (wrong) revealField(wrong)
  return wrong !== undefined
}

/** The state of a code's form, shared by a host's panel and Day's: typing over a field clears what was said about it. */
export function usePromoForm(initial: () => PromoForm) {
  const [form, setForm] = useState<PromoForm>(initial)
  const [errors, setErrors] = useState<PromoErrors>({})
  const [taken, setTaken] = useState(false)

  function set<K extends keyof PromoForm>(key: K, value: PromoForm[K]) {
    // 10 % must not turn into 10 ₸: the other kind of discount starts empty.
    setForm((f) => ({ ...f, [key]: value, ...(key === 'kind' && value !== f.kind ? { value: '' } : {}) }))
    // What was wrong in a field is not said again once it is typed over.
    const fields: PromoField[] = key === 'kind' ? ['value'] : key === 'stay_from' ? ['stay_until'] : [key as PromoField]
    setErrors((e) => {
      const next = { ...e }
      for (const field of fields) delete next[field]
      return next
    })
    if (key === 'code') setTaken(false)
  }

  return { form, errors, setErrors, taken, setTaken, set }
}
