import { isWebLink } from '../../lib/utils'
import type { CheckInMethod, Property, PropertyType, PropertyUpdateInput } from '../../types/property'

/** The edit form keeps every field as typed text; the payload turns it back into values. */
export interface PropertyEditForm {
  basic: {
    name: string
    internal_name: string
    type: PropertyType
    description: string
    source_url: string
    whatsapp_product_url: string
    video_url: string
    /** One link per line. */
    listing_urls: string
    hourly_listing_urls: string
    /** YYYY-MM-DD, or '' for none. */
    sales_start_date: string
  }
  address: {
    /** A 2GIS link: the point below is taken from it. */
    map_url: string
    city: string
    address_full: string
    apartment_number: string
    entrance: string
    block: string
    floor: string
    complex_name: string
    floors_total: string
    latitude: string
    longitude: string
  }
  details: {
    rooms: string
    beds: string
    max_guests: string
    bathrooms: string
    area_living: string
    area_total: string
  }
  rules: {
    check_in_hour: string
    check_out_hour: string
    late_check_out_hour: string
    late_check_out_price: string
    check_in_method: string
    check_in_instructions: string
    check_out_instructions: string
    parking: string
    house_rules: string
    wifi_name: string
    wifi_password: string
    min_nights: string
    max_nights: string
    buffer_minutes: string
    min_lead_hours: string
  }
}

const asText = (value: string | null | undefined) => value ?? ''
const asNumberText = (value: number | null | undefined) => (value != null ? String(value) : '')

export function propertyToForm(property: Property): PropertyEditForm {
  return {
    basic: {
      name: asText(property.name),
      internal_name: asText(property.internal_name),
      type: property.type || 'apartment',
      description: asText(property.description),
      source_url: asText(property.source_url),
      whatsapp_product_url: asText(property.whatsapp_product_url),
      video_url: asText(property.video_url),
      listing_urls: (property.listing_urls ?? []).join('\n'),
      hourly_listing_urls: (property.hourly_listing_urls ?? []).join('\n'),
      sales_start_date: asText(property.sales_start_date),
    },
    address: {
      map_url: asText(property.map_url),
      city: asText(property.city),
      address_full: asText(property.address_full),
      apartment_number: asText(property.apartment_number),
      entrance: asText(property.entrance),
      block: asText(property.block),
      floor: asNumberText(property.floor),
      complex_name: asText(property.complex_name),
      floors_total: asNumberText(property.floors_total),
      latitude: asNumberText(property.latitude),
      longitude: asNumberText(property.longitude),
    },
    details: {
      rooms: asNumberText(property.rooms),
      beds: asNumberText(property.beds),
      max_guests: asNumberText(property.max_guests),
      bathrooms: asNumberText(property.bathrooms),
      area_living: asNumberText(property.area_living),
      area_total: asNumberText(property.area_total),
    },
    rules: {
      check_in_hour: asNumberText(property.check_in_hour),
      check_out_hour: asNumberText(property.check_out_hour),
      late_check_out_hour: asNumberText(property.late_check_out_hour),
      late_check_out_price: asNumberText(property.late_check_out_price),
      check_in_method: asText(property.check_in_method),
      check_in_instructions: asText(property.check_in_instructions),
      check_out_instructions: asText(property.check_out_instructions),
      parking: asText(property.parking),
      house_rules: asText(property.house_rules),
      wifi_name: asText(property.wifi_name),
      wifi_password: asText(property.wifi_password),
      min_nights: asNumberText(property.min_nights),
      max_nights: asNumberText(property.max_nights),
      buffer_minutes: asNumberText(property.buffer_minutes),
      min_lead_hours: asNumberText(property.min_lead_hours),
    },
  }
}

/** The flat's listing links as typed, one per line; blank lines dropped. */
export function listingLines(value: string): string[] {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
}

// As the server takes them: web addresses of up to 500 characters, at most twenty.
const MAX_LISTING_LINKS = 20
const MAX_LISTING_LINK_LENGTH = 500

/** A 2GIS link, short or full: the server finds the point in it or on its page. */
export function is2gisLink(value: string): boolean {
  return /^https?:\/\/([\w-]+\.)*2gis\.[a-z]+\//i.test(value.trim())
}

/** As the server takes it: empty (no rule), or 15 to 1440 minutes in steps of 15. */
export function bufferMinutesValid(value: string): boolean {
  if (value.trim() === '') return true
  const minutes = Number(value)
  return Number.isInteger(minutes) && minutes >= 15 && minutes <= 1440 && minutes % 15 === 0
}

/** A link typed in both lists: the CRM could not tell which stay the guest means. */
export function listingInBoth(nightly: string, hourly: string): boolean {
  const hours = new Set(listingLines(hourly))
  return listingLines(nightly).some((line) => hours.has(line))
}

export function listingLinksValid(value: string): boolean {
  const lines = listingLines(value)
  return (
    lines.length <= MAX_LISTING_LINKS &&
    lines.every((line) => isWebLink(line) && line.length <= MAX_LISTING_LINK_LENGTH)
  )
}

// null, not undefined: the server keeps a missing field as it was, so a
// cleared field must go out as cleared.
const text = (value: string) => value.trim() || null
// Wi-Fi name and password are typed into a phone as they are: spaces count.
const exact = (value: string) => value || null
const int = (value: string) => (value.trim() === '' ? null : parseInt(value, 10))
const float = (value: string) => (value.trim() === '' ? null : parseFloat(value))

/** `opened` is the form as it was built when the page opened, not the property
 *  now in the cache: a background refetch must not turn an untouched field into a change. */
export function formToUpdate(form: PropertyEditForm, opened: PropertyEditForm): PropertyUpdateInput {
  const body: PropertyUpdateInput = {
    name: form.basic.name,
    internal_name: form.basic.internal_name,
    type: form.basic.type,
    description: text(form.basic.description),
    source_url: text(form.basic.source_url),
    map_url: text(form.address.map_url),
    whatsapp_product_url: text(form.basic.whatsapp_product_url),
    video_url: text(form.basic.video_url),
    // Always sent: an emptied field clears the links.
    listing_urls: listingLines(form.basic.listing_urls),
    hourly_listing_urls: listingLines(form.basic.hourly_listing_urls),
    sales_start_date: text(form.basic.sales_start_date),
    city: text(form.address.city),
    address_full: text(form.address.address_full),
    apartment_number: text(form.address.apartment_number),
    entrance: text(form.address.entrance),
    block: text(form.address.block),
    floor: int(form.address.floor),
    complex_name: text(form.address.complex_name),
    floors_total: int(form.address.floors_total),
    latitude: float(form.address.latitude),
    longitude: float(form.address.longitude),
    rooms: int(form.details.rooms),
    beds: int(form.details.beds),
    max_guests: int(form.details.max_guests),
    bathrooms: int(form.details.bathrooms),
    area_living: float(form.details.area_living),
    area_total: float(form.details.area_total),
    check_in_hour: int(form.rules.check_in_hour),
    check_out_hour: int(form.rules.check_out_hour),
    late_check_out_hour: int(form.rules.late_check_out_hour),
    // No later hour: no price to sell either.
    late_check_out_price: form.rules.late_check_out_hour ? float(form.rules.late_check_out_price) : null,
    check_in_method: form.rules.check_in_method ? (form.rules.check_in_method as CheckInMethod) : null,
    check_in_instructions: text(form.rules.check_in_instructions),
    check_out_instructions: text(form.rules.check_out_instructions),
    parking: text(form.rules.parking),
    house_rules: text(form.rules.house_rules),
    wifi_name: exact(form.rules.wifi_name),
    min_nights: int(form.rules.min_nights),
    max_nights: int(form.rules.max_nights),
    buffer_minutes: int(form.rules.buffer_minutes),
    min_lead_hours: int(form.rules.min_lead_hours),
  }
  // Those who may not see the password get it empty; sending that back would
  // wipe it. It goes out only when someone changed it.
  if (form.rules.wifi_password !== opened.rules.wifi_password) {
    body.wifi_password = exact(form.rules.wifi_password)
  }
  return body
}

/** Only the fields changed since the panel opened: a panel of one block must not
 *  send back the other blocks, or it would undo what was saved there meanwhile
 *  (another panel, the CRM). A cleared field goes out as null. */
/** A flat on sale may not lose its number of guests. One on sale from before the rule,
 *  saved with none, still saves its other details: only clearing a number is refused. */
export function clearsGuestsOnSale(status: Property['status'], form: PropertyEditForm, opened: PropertyEditForm): boolean {
  return status === 'active' && opened.details.max_guests.trim() !== '' && form.details.max_guests.trim() === ''
}

export function changedFields(form: PropertyEditForm, opened: PropertyEditForm): PropertyUpdateInput {
  const before = formToUpdate(opened, opened) as Record<string, unknown>
  return Object.fromEntries(
    Object.entries(formToUpdate(form, opened)).filter(
      ([key, value]) => key === 'wifi_password' || JSON.stringify(value) !== JSON.stringify(before[key]),
    ),
  )
}
