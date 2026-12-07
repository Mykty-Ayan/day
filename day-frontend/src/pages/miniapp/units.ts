/** The properties tab's rows: each property, whether it is free tonight or busy
 *  until when, in the order the company set. Kept apart so it can be tested. */

import type { Availability } from '../../api/miniapp'
import type { Property } from '../../types/property'

export type UnitState = { free: true } | { free: false; until: string } | null

export type UnitRow = { unit: Property; state: UnitState }

/** Tonight's search knows the order and who is free; a property it leaves out
 *  (sold only by the hour, off sale) has no state and goes last. */
export function unitRows(units: Property[], tonight: Availability | undefined): UnitRow[] {
  const place = new Map<string, number>()
  const state = new Map<string, UnitState>()
  for (const flat of tonight?.items ?? []) {
    place.set(flat.property_id, flat.position ?? Number.MAX_SAFE_INTEGER)
    state.set(flat.property_id, { free: true })
  }
  for (const flat of tonight?.busy ?? []) {
    place.set(flat.property_id, flat.position ?? Number.MAX_SAFE_INTEGER)
    state.set(flat.property_id, { free: false, until: flat.busy_until })
  }
  const at = (unit: Property) => place.get(unit.id) ?? Number.MAX_SAFE_INTEGER
  return units
    .filter((unit) => unit.status !== 'archived')
    .sort((a, b) => at(a) - at(b) || a.internal_name.localeCompare(b.internal_name, undefined, { numeric: true }))
    .map((unit) => ({ unit, state: state.get(unit.id) ?? null }))
}
