/** Correcting a guest's name and phone, for the web booking card and the Mini App's. */

import { isAxiosError } from 'axios'
import type { GuestUpdateInput } from '../types/booking'
import { formatPhone, phoneDigits } from './phone'

export interface GuestForm {
  name: string
  phone: string
}

/** Only what changed is sent: an old duplicate phone left as it is must not be refused.
 *  The same digits spaced another way ("87472455215" shown as "+7 747 245 52 15") are no change. */
export function guestPatch(
  saved: { name: string; phone?: string | null },
  form: GuestForm,
): { patch: GuestUpdateInput } | { error: 'nameRequired' } {
  const name = form.name.trim()
  if (!name) return { error: 'nameRequired' }
  const phone = form.phone.trim()
  const patch: GuestUpdateInput = {}
  if (name !== saved.name) patch.name = name
  if (phoneDigits(phone) !== phoneDigits(saved.phone)) patch.phone = phone ? formatPhone(phone) : null
  return { patch }
}

/** The bookings.guestEdit key for a refused save. */
export function guestSaveError(error: unknown): 'phoneTaken' | 'failed' {
  return isAxiosError(error) && error.response?.status === 409 ? 'phoneTaken' : 'failed'
}
