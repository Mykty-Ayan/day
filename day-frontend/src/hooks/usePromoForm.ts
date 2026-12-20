import { useState } from 'react'
import type { PromoErrors, PromoField, PromoForm } from '../lib/promo-codes'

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
