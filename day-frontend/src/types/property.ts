import type { RentalMode } from './booking'

export type PropertyType = 'apartment' | 'house' | 'room'
export type PropertyStatus = 'new' | 'active' | 'paused' | 'archived'
export type AmenityCategory =
  | 'bathroom'
  | 'kitchen'
  | 'entertainment'
  | 'safety'
  | 'comfort'
  | 'outdoor'

/** guest: a check-in photo (the entrance, the lock): never in the listing. */
export type PhotoAudience = 'public' | 'guest'
/** A place near the flat for the guest: a shop, a park, the airport, and how far. */
export interface NearbyPlace {
  name: string
  minutes: number
  by: 'walk' | 'car'
}
/** Where a check-in photo or video stands on the guest's booking page. */
export type MediaSection = 'door' | 'path' | 'howto'

export interface PropertyPhoto {
  id: string
  url: string
  thumbnail_url: string
  is_cover: boolean
  sort_order: number
  caption: string | null
  audience: PhotoAudience
  /** A check-in one may be a video. */
  kind?: 'photo' | 'video'
  section?: MediaSection
  created_at: string
}

export interface Amenity {
  id: string
  name: string
  category: AmenityCategory
  icon: string
}

export interface PropertyAmenity {
  amenity_id: string
  amenity: Amenity
}

export interface SeasonalPrice {
  id: string
  name: string
  start_date: string
  end_date: string
  price: number
}

export interface DiscountRule {
  id: string
  min_nights: number
  type: 'percent' | 'fixed'
  value: number
}

export interface PricingConfig {
  id: string
  property_id: string
  base_price: number
  hourly_price: number
  weekend_markup: number
  default_deposit: number
  /** The deposit of a stay by the hour; 0 is "not set", never the nightly one. */
  hourly_deposit: number
  extra_adult_price: number
  extra_child_price: number
  base_guests: number
  /** Hourly tariffs, Sunday–Thursday and Friday–Saturday; 0 is off, a weekend 0 is the weekday price. */
  price_3h: number
  price_3h_weekend: number
  price_6h: number
  price_6h_weekend: number
  price_night: number
  price_night_weekend: number
  /** "HH:MM:SS". Out after late_from, hours are not sold: the night (out by night_to,
   *  at most night_max_hours) or whole days. */
  late_from: string
  night_to: string
  night_max_hours: number
  seasonal_prices: SeasonalPrice[]
  discount_rules: DiscountRule[]
  created_at: string
  updated_at: string
}

/** Something true about a flat: "guest" facts (codes, how to get in) are told
 *  to a guest with a booking, "public" ones to anyone asking. */
export interface PropertyFact {
  id: string
  property_id: string
  text: string
  audience: 'public' | 'guest'
  source: string
  created_at?: string
}

export interface Property {
  id: string
  company_id: string
  name: string
  internal_name: string
  /** The flat's page for guests: /<the company's site>/<public_code>. */
  public_code?: string
  type: PropertyType
  status: PropertyStatus
  rental_mode: RentalMode
  description: string
  source_url: string
  latitude: number | null
  longitude: number | null
  address_full: string
  apartment_number: string
  entrance: string
  block: string
  floor: number | null
  complex_name: string | null
  city?: string | null
  floors_total: number | null
  map_url: string | null
  whatsapp_product_url: string | null
  /** Read from the product link; the id the CRM sends the product by. */
  whatsapp_product_id?: string | null
  video_url: string | null
  /** Stay rules for bookings made in Day; null is no rule. */
  min_nights: number | null
  max_nights: number | null
  buffer_minutes: number | null
  min_lead_hours: number | null
  /** The flat's listings (Krisha, Booking, Airbnb, OLX); the CRM finds the flat by a guest's link. */
  listing_urls: string[]
  /** Listings to rent by the hour: the guest's link tells the CRM the kind of stay. */
  hourly_listing_urls: string[]
  rooms: number
  beds: number
  max_guests: number | null
  bathrooms: number | null
  check_in_hour: number | null
  check_out_hour: number | null
  /** A later check-out the guest may ask for: until this hour, for this price (null: free). */
  late_check_out_hour?: number | null
  late_check_out_price?: number | null
  check_in_method: CheckInMethod | null
  area_living: number | null
  area_total: number | null
  check_in_instructions: string
  check_out_instructions: string
  parking?: string | null
  /** The day the flat went on sale: the reports count its nights on offer from it. */
  sales_start_date?: string | null
  house_rules: string
  nearby?: NearbyPlace[]
  wifi_name: string | null
  wifi_password: string | null
  photos: PropertyPhoto[]
  amenities: Amenity[]
  pricing: PricingConfig | null
  /** On the detail only; guest facts are left out for roles that may not see them. */
  facts?: PropertyFact[]
  created_at: string
  updated_at: string
}

export interface PropertyCreateInput {
  name: string
  internal_name: string
  type: PropertyType
  rental_mode?: RentalMode
  description?: string
  source_url?: string
  latitude?: number | null
  longitude?: number | null
  address_full?: string
  apartment_number?: string
  entrance?: string
  block?: string
  floor?: number | null
  complex_name?: string | null
  city?: string | null
  floors_total?: number | null
  map_url?: string | null
  whatsapp_product_url?: string | null
  video_url?: string | null
  min_nights?: number | null
  max_nights?: number | null
  buffer_minutes?: number | null
  min_lead_hours?: number | null
  listing_urls?: string[]
  hourly_listing_urls?: string[]
  rooms?: number
  beds?: number
  max_guests?: number | null
  bathrooms?: number | null
  check_in_hour?: number | null
  check_out_hour?: number | null
  late_check_out_hour?: number | null
  late_check_out_price?: number | null
  check_in_method?: CheckInMethod | null
  area_living?: number | null
  area_total?: number | null
  check_in_instructions?: string
  check_out_instructions?: string
  parking?: string | null
  sales_start_date?: string | null
  house_rules?: string
  nearby?: NearbyPlace[]
  wifi_name?: string
  wifi_password?: string
}

/** null clears a field; a missing field stays as it was. */
export type PropertyUpdateInput = { [K in keyof PropertyCreateInput]?: PropertyCreateInput[K] | null }

export type TariffInput = Pick<
  PricingConfig,
  | 'price_3h'
  | 'price_3h_weekend'
  | 'price_6h'
  | 'price_6h_weekend'
  | 'price_night'
  | 'price_night_weekend'
  | 'late_from'
  | 'night_to'
  | 'night_max_hours'
>

/** Tariffs left out stay as saved. */
export interface PricingInput extends Partial<TariffInput> {
  base_price: number
  hourly_price?: number
  weekend_markup: number
  default_deposit: number
  hourly_deposit?: number
  extra_adult_price: number
  extra_child_price: number
  base_guests: number
}

export interface SeasonalPriceInput {
  name: string
  start_date: string
  end_date: string
  price: number
}

export interface DiscountRuleInput {
  min_nights: number
  type: 'percent' | 'fixed'
  value: number
}

export interface PropertyAuditLog {
  id: string
  property_id: string
  changed_by: string | null
  /** The person's name; none for a change by an API key or the system. */
  changed_by_name?: string | null
  action: string
  field_name: string | null
  old_value: string | null
  new_value: string | null
  created_at: string
}

export interface PaginatedResponse<T> {
  items: T[]
  total: number
  page: number
  per_page: number
  pages: number
}

export interface PropertyFilters {
  page?: number
  per_page?: number
  status?: PropertyStatus
  search?: string
  tag_id?: string
}

export interface Tag {
  id: string
  name: string
  color: string
  company_id: string
  created_at: string
}

export interface TagCreateInput {
  name: string
  color: string
}

/** How the guest gets in — the choices Airbnb and Booking.com offer. */
export type CheckInMethod = 'lockbox' | 'keypad' | 'smart_lock' | 'building_staff' | 'host_greets' | 'other'

/** Nights a flat is closed without a booking: start_date the first, end_date the day after the last. */
export interface PropertyBlock {
  id: string
  property_id: string
  start_date: string
  end_date: string
  reason: string | null
  created_at: string | null
  /** Read from a platform's calendar: that calendar keeps it. */
  feed_id?: string | null
  /** That platform, as bookings name it (airbnb, booking). */
  source?: string | null
}

/** A flat's prices without seasons and discounts, as the server keeps them. */
export type PricingBase = Omit<PricingConfig, 'seasonal_prices' | 'discount_rules'>

/** What the flats list shows beyond a flat's own fields, for every flat in one call. */
export interface PropertySetup {
  property_id: string
  pricing: PricingBase | null
  /** A platform's calendar failed on its last read. */
  calendar_error: boolean
}

/** A platform's iCal calendar of the flat, read by Day every half hour. */
export interface CalendarFeed {
  id: string
  name: string
  url: string
  last_synced_at: string | null
  last_error: string | null
  /** Day's link for this same platform: without the nights read from it. */
  export_url: string | null
}
