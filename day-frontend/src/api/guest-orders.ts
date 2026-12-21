import apiClient from './client'

/** awaiting_payment: confirmed, its Kaspi invoice not yet paid; accepted: on its way. */
export type OrderStatus = 'new' | 'awaiting_payment' | 'accepted' | 'delivered' | 'cancelled'
/** How the guest chose to pay: a Kaspi invoice before delivery, or with the booking. */
export type OrderBilling = 'invoice' | 'booking'
/** kaspi: the Kaspi invoice the host sent to the guest's phone. */
export type OrderPayment = 'cash' | 'card' | 'transfer' | 'kaspi'
/** null until delivered; on_booking: on the guest's tab, paid later. */
export type OrderPaymentStatus = 'paid' | 'on_booking' | null

export interface GuestOrder {
  id: string
  number: number
  /** goods: the minibar's, brought to the door; service: done for the stay. */
  kind: 'goods' | 'service'
  status: OrderStatus
  billing: OrderBilling
  total: number
  guest_note: string | null
  payment_status: OrderPaymentStatus
  payment_method: OrderPayment | null
  booking_id: string
  property_id: string
  property_name: string | null
  guest_name: string | null
  /** Where the Kaspi invoice goes. */
  guest_phone: string | null
  created_at: string | null
  invoiced_at: string | null
  delivered_at: string | null
  /** label: the line as the guest reads it, «Кола × 2», «Проектор, 17.12–20.12». */
  items: { product_id: string; name: string; price: number; quantity: number; label: string }[]
}

/** A product of the minibar's stock, as the Mini App shows it: read only. */
export interface StockItem {
  id: string
  name: string
  category: string
  stock: number
  is_active: boolean
}

/** Newest first: the company's, or one booking's. */
export async function listGuestOrders(bookingId?: string): Promise<GuestOrder[]> {
  return (await apiClient.get<GuestOrder[]>('/guest-orders', { params: { booking_id: bookingId } })).data
}

export async function acceptGuestOrder(id: string): Promise<GuestOrder> {
  return (await apiClient.post<GuestOrder>(`/guest-orders/${id}/accept`)).data
}

/** Delivered and paid (how), or on the guest's tab (null). */
export async function deliverGuestOrder(id: string, payment_method: OrderPayment | null): Promise<GuestOrder> {
  const body = payment_method ? { payment_status: 'paid', payment_method } : { payment_status: 'on_booking' }
  return (await apiClient.post<GuestOrder>(`/guest-orders/${id}/deliver`, body)).data
}

/** The Kaspi invoice went to the guest's phone (sent by hand: Kaspi Pay has no API). */
export async function invoiceSentGuestOrder(id: string): Promise<GuestOrder> {
  return (await apiClient.post<GuestOrder>(`/guest-orders/${id}/invoiced`)).data
}

/** The guest paid: an order's invoice (it goes on its way), or an order delivered on the tab. */
export async function payGuestOrder(id: string, payment_method: OrderPayment): Promise<GuestOrder> {
  return (await apiClient.post<GuestOrder>(`/guest-orders/${id}/paid`, { payment_method })).data
}

export async function cancelGuestOrder(id: string): Promise<GuestOrder> {
  return (await apiClient.post<GuestOrder>(`/guest-orders/${id}/cancel`)).data
}

/** A service as this booking may take it: the whole for the stay, and why not when it cannot be had. */
export interface BookingServiceOffer {
  product_id: string
  name: string
  description: string | null
  price: number
  per_night: boolean
  service_from: string
  service_until: string
  nights: number
  total: number
  available: boolean
  reason: 'too_late' | 'taken' | 'ordered' | null
}

/** Empty: the booking takes no services (closed, from Airbnb, or the company has none). */
export async function listBookingServices(bookingId: string): Promise<BookingServiceOffer[]> {
  return (await apiClient.get<BookingServiceOffer[]>('/guest-orders/services', { params: { booking_id: bookingId } })).data
}

/** The staff adds services to a booking: the order is confirmed at once. No `billing`: the company's first way. */
export async function addBookingServices(
  bookingId: string,
  productIds: string[],
  billing?: OrderBilling,
): Promise<GuestOrder> {
  return (await apiClient.post<GuestOrder>('/guest-orders', { booking_id: bookingId, product_ids: productIds, billing })).data
}

/** Goods only: a service has no stock. */
export async function listStock(): Promise<StockItem[]> {
  return (await apiClient.get<StockItem[]>('/inventory/products', { params: { kind: 'goods' } })).data
}
