export type PeriodPreset = 'week' | 'month' | 'quarter' | 'year' | 'custom'
export type Granularity = 'day' | 'week' | 'month'

export interface PropertyMetrics {
  property_id: string
  property_name: string
  property_internal_name: string
  /** All the income: room_revenue + other_income. */
  revenue: number
  /** Stays by the night plus by the hour (the night audit at 04:00 tells them apart). */
  room_revenue: number
  by_night_revenue: number
  hourly_revenue: number
  /** Prepayments kept after a cancellation and deposits kept. */
  other_income: number
  /** room_revenue / booked_nights; 0 with no night sold: shown as a dash. */
  adr: number
  revpar: number
  expenses: number
  profit: number
  commission: number
  vacancy_days: number
  /** The nights on sale in the period, from the flat's sales start. */
  available_nights: number
  occupancy_rate: number
  avg_stay_duration: number
  total_bookings: number
  by_night_bookings: number
  hourly_bookings: number
  booked_nights: number
}

/** Two live bookings of one flat over one 04:00 moment: an error in the data. */
export interface NightConflict {
  property_id: string
  night: string
  booking_ids: string[]
}

export interface AnalyticsSummary {
  total_revenue: number
  total_room_revenue: number
  total_by_night_revenue: number
  total_hourly_revenue: number
  total_other_income: number
  total_expenses: number
  total_profit: number
  total_commission: number
  overall_adr: number
  overall_revpar: number
  overall_occupancy_rate: number
  avg_stay_duration: number
  total_bookings: number
  total_by_night_bookings: number
  total_hourly_bookings: number
  total_booked_nights: number
  total_available_nights: number
  total_vacancy_days: number
  properties_count: number
  /** The journal's expenses of no flat: total_profit is the flats' profits less them. */
  general_expenses: number
  night_conflicts?: NightConflict[]
  /** What each booking source brought, the largest first. */
  by_source?: { source: string; revenue: number; commission: number; bookings: number }[]
  /** The journal's expenses by category, the largest first. */
  expenses_by_category?: { category: string; amount: number }[]
}

export interface AnalyticsMetricsResponse {
  summary: AnalyticsSummary
  properties: PropertyMetrics[]
  date_from: string
  date_to: string
}

export interface TimeSeriesPoint {
  period_start: string | null
  period_label: string
  revenue: number
  room_revenue: number
  other_income: number
  bookings_count: number
  booked_nights: number
  occupancy_rate: number
}

export interface TimeSeriesResponse {
  data: TimeSeriesPoint[]
  granularity: Granularity
  date_from: string
  date_to: string
}

export interface AnalyticsFilters {
  date_from?: string
  date_to?: string
  period?: PeriodPreset
  granularity?: Granularity
  property_ids?: string[]
  /** The booking sources; none is all. */
  source?: string[]
}

/** The money of the period's bookings: received by method, owed for the stays; the deposits held now. */
export interface PaymentsSummary {
  received: { method: string; amount: number }[]
  owed: number
  owing_bookings: number
  deposits_on_hand: number
  deposits_count: number
  date_from: string
  date_to: string
}
