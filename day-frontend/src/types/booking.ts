
export type BookingStatus = 'pending' | 'confirmed' | 'checked_in' | 'checked_out' | 'completed' | 'cancelled'
export type BookingSource = 'direct' | 'booking' | 'airbnb' | 'other' | 'crm' | 'offer' | 'site' | 'catalog'
export type PaymentType = 'payment' | 'refund'
export type PaymentMethod = 'cash' | 'card' | 'transfer'
export type PaymentStatus = 'pending' | 'completed' | 'failed'
export type DepositStatus = 'pending' | 'paid' | 'returned' | 'held' | 'partially_held'
export type DepositAction = 'pay' | 'return' | 'hold' | 'partial_hold'
export type ContractStatus = 'draft' | 'generated' | 'sent' | 'signed'
export type RentalMode = 'daily' | 'hourly' | 'both'

export interface Guest {
  id: string
  company_id: string
  name: string
  phone: string
  email: string
  notes: string
  created_at: string
  updated_at: string
  /** Only on a lookup by phone: the guest's bookings not cancelled. */
  bookings_count?: number | null
}

/** Only what is sent changes; a phone of null removes it. */
export interface GuestUpdateInput {
  name?: string
  phone?: string | null
}

export interface Booking {
  id: string
  /** A hold from the site or a personal link: it cancels itself at this instant unless
   *  confirmed. With its zone; null for any other booking. */
  expires_at?: string | null
  company_id: string
  property_id: string
  guest_id: string
  group_booking_id?: string
  check_in: string
  check_out: string
  rental_mode: RentalMode
  source: BookingSource
  status: BookingStatus
  gantt_color: string
  gantt_icon?: string
  /** An OTA booking on nights already taken; someone has to resolve it. */
  overbooking?: boolean
  /** The guest's own page (/g/<code>); only for those who may hand out door codes. */
  guest_url?: string | null
  /** The way in for this stay; only for those who may see secrets, and only in one booking's own answer. */
  door_code?: string | null
  total_price: number
  calculated_price: number
  /** Net received: payments less refunds. Lets a list show who still owes. */
  paid_amount: number
  /** Minibar orders delivered on the guest's tab: owed on top of the stay. */
  orders_due?: number
  /** The flat's deposit while none was received for the stay; 0 when none is set or it came in. */
  deposit_owed?: number
  adults_count: number
  children_count: number
  notes?: string | null
  /** The agent who brought the guest, if one did. */
  agent_id?: string | null
  /** The promo code the booking was made with, and what it takes off the present dates. */
  promo_code?: string | null
  /** Whose code: the host's own, or a guest's personal code (a friend's first booking in Day). */
  promo_kind?: PromoKind | null
  promo_discount?: number
  guest_name: string
  guest_phone?: string | null
  property_name: string
  property_internal_name: string
  property_status?: 'new' | 'active' | 'paused' | 'archived'
  created_at: string
  updated_at: string
}

export interface BookingPayment {
  id: string
  booking_id: string
  amount: number
  type: PaymentType
  method: PaymentMethod
  status: PaymentStatus
  note: string
  paid_at: string
  created_at: string
}

export interface BookingDeposit {
  id: string
  booking_id: string
  amount: number
  status: DepositStatus
  held_amount: number
  /** The owner's own note on a hold; the guest never reads it. */
  reason: string
  /** What was kept, line by line, as the guest reads it; photos are links that expire. */
  deductions?: DepositDeduction[]
  created_at: string
  updated_at: string
}

export interface DepositDeduction {
  amount: number
  reason: string
  photos: string[]
}

export interface BookingFile {
  id: string
  booking_id: string
  file_url: string
  file_name: string
  file_type: string
  created_at: string
}

export interface BookingComment {
  id: string
  booking_id: string
  author_id: string
  content: string
  created_at: string
}

export interface BookingContract {
  id: string
  booking_id: string
  template_url: string
  generated_url: string
  status: ContractStatus
  signed_at: string | null
  created_at: string
}

export interface BookingAuditLog {
  id: string
  booking_id: string
  user_id: string
  action: string
  field_name: string | null
  old_value: string | null
  new_value: string | null
  changed_by: string
  created_at: string
}

export interface BookingDetail {
  booking: Booking
  guest: Guest
  payments: BookingPayment[]
  deposits: BookingDeposit[]
  files: BookingFile[]
  comments: BookingComment[]
  contract?: BookingContract
  /** The guest's stays with the company, this one included; cancelled ones don't count. */
  guest_stays: number
  /** Who changed the booking or commented on it, by user id. */
  people: Record<string, string>
  audit_logs: BookingAuditLog[]
}

export interface PriceCalculation {
  nights: number
  hours: number
  unit_label: string
  base_total: number
  weekend_surcharge: number
  seasonal_adjustment: number
  extra_guest_surcharge: number
  discount_amount: number
  total: number
  tariff?: string | null
  /** What the promo code took; part of discount_amount. */
  promo_discount?: number
  /** Why the code took nothing (see PromoRefusal); the total is then without it. */
  promo_refusal?: PromoRefusal | null
  /** With "min_nights": the nights the code needs. */
  promo_min_nights?: number | null
  /** Whose code is in the total; null when none is. */
  promo_kind?: PromoKind | null
}

/** "promo": the host's own code; "day": a code Day's staff made, paid by the host; "friend": a guest's personal code, 10 % for a friend's first booking in Day;
 *  "reward": the guest's discount for friends who stayed, which has no code. */
export type PromoKind = 'promo' | 'day' | 'friend' | 'reward'

/** Why a promo code takes nothing. "long_stay": the long-stay discount is as big or bigger, and the
 *  booking is made without the code. */
export type PromoRefusal = 'unknown' | 'expired' | 'used_up' | 'guest_used' | 'unavailable' | 'hourly' | 'min_nights' | 'dates' | 'long_stay'

export interface GanttPropertySummary {
  id: string
  name: string
  internal_name: string
  type: string
  status: 'new' | 'active' | 'paused' | 'archived'
  rental_mode?: RentalMode
  /** Its row as the company ordered the flats; null: by its name. */
  position?: number | null
  /** Its own check-in and check-out hours, or the defaults. */
  check_in_hour?: number
  check_out_hour?: number
}

export interface GanttData {
  properties: GanttPropertyRow[]
}

/** Nights a flat is closed without a booking: start_date the first, end_date the day after the last. */
export interface GanttBlock {
  id: string
  start_date: string
  end_date: string
  reason: string | null
  /** A platform's booking over a Day booking: the same night sold twice. */
  clash?: boolean
  /** The exact span, from the check-out hour of its first day to that of its last. */
  starts_at?: string | null
  ends_at?: string | null
}

/** A night priced on the calendar, replacing the flat's usual price. */
export interface GanttDayPrice {
  date: string
  price: number
}

export interface GanttPropertyRow extends GanttPropertySummary {
  bookings: Booking[]
  blocks?: GanttBlock[]
  day_prices?: GanttDayPrice[]
}

export interface TodayChecks {
  check_ins: Booking[]
  check_outs: Booking[]
  in_house: Booking[]
  /** Stays that ended before today with money still owed, the latest first. */
  past_debts?: Booking[]
  /** Still marked in after the last day, or never marked in after the first. */
  unclosed?: Booking[]
  /** Money received today; null for who may not read analytics. */
  received_today?: number | string | null
}

export interface BookingCreateInput {
  property_id: string
  guest_name: string
  guest_phone: string
  guest_email?: string
  check_in: string
  check_out: string
  rental_mode?: RentalMode
  source: BookingSource
  adults_count: number
  children_count: number
  gantt_color?: string
  notes?: string
  agent_id?: string | null
  /** A hold: the booking cancels itself at this instant unless confirmed. With its zone. */
  expires_at?: string
  /** Book it although it breaks the apartment's stay rules: the operator confirmed. */
  override_rules?: boolean
  /** A price agreed with the guest in place of Day's; Day's stays as calculated_price. */
  total_price?: number
  /** A code the guest named: one that cannot be taken answers 422 "promo_refused". */
  promo_code?: string
}

export interface BookingUpdateInput {
  /** Another flat: the stay moves there in the same save as any new dates. */
  property_id?: string
  check_in?: string
  check_out?: string
  rental_mode?: RentalMode
  source?: BookingSource
  adults_count?: number
  children_count?: number
  gantt_color?: string
  notes?: string
  /** Trimmed by the server; '' clears it. Only for those who may see secrets: others get 403. */
  door_code?: string
  /** null takes the agent off the booking. */
  agent_id?: string | null
  override_rules?: boolean
  /** Sent to keep the price as it is when the dates change. */
  total_price?: number
}

export interface BookingFilters {
  page?: number
  per_page?: number
  status?: BookingStatus
  property_id?: string
  source?: BookingSource
  search?: string
  date_from?: string
  date_to?: string
  /** The bookings this agent brought. */
  agent_id?: string
  /** The days the booking was made on (UTC), both whole. */
  created_from?: string
  created_to?: string
}

export interface PaymentInput {
  amount: number
  type: PaymentType
  method: PaymentMethod
  note?: string
}

export interface DepositInput {
  amount: number
  /** Refused with 409 while the booking has a deposit not returned yet. */
  unless_open?: boolean
}

export interface DepositActionInput {
  action: DepositAction
  held_amount?: number
  reason?: string
  /** With a hold: the lines the guest reads; photos are the stored urls from uploadDepositPhoto. */
  deductions?: DepositDeduction[]
}

export interface CommentInput {
  content: string
}

export interface PriceCalculateInput {
  property_id: string
  check_in: string
  check_out: string
  adults_count: number
  children_count: number
  rental_mode?: RentalMode
  /** A code the guest named, and their phone for a code once per guest. */
  promo_code?: string
  guest_phone?: string
  /** New dates of a booking already made: priced with the code it was booked with. Not with promo_code. */
  booking_id?: string
}

export interface MoveBookingInput {
  target_property_id: string
  override_rules?: boolean
}

export interface GuestFilters {
  search?: string
  /** Exact: 8…, +7… and 7… are one number. */
  phone?: string
  offset?: number
  limit?: number
}

export interface GuestListResponse {
  items: Guest[]
  total: number
  offset: number
  limit: number
}
