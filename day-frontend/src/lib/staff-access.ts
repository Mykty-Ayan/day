import { isAxiosError } from 'axios'

export const STAFF_BUTTON =
  'inline-flex min-h-11 items-center justify-center rounded-xl px-4 text-sm font-semibold transition-colors disabled:opacity-50'
export const STAFF_PRIMARY = `${STAFF_BUTTON} bg-accent text-white hover:bg-accent-hover`

/** The server's refusal to open the area, read from the answer: a code the page can act on. */
export function accessCode(error: unknown): 'two_factor_required' | 'forbidden' | null {
  if (!isAxiosError(error) || error.response?.status !== 403) return null
  const detail = (error.response.data as { detail?: unknown } | undefined)?.detail
  return typeof detail === 'object' && detail !== null && (detail as { code?: string }).code === 'two_factor_required'
    ? 'two_factor_required'
    : 'forbidden'
}
