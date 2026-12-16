import apiClient from './client'

export interface Product {
  id: string
  name: string
  category: string
  description: string | null
  photo_url: string | null
  price: number
  is_active: boolean
  sort_order: number
  /** Below it the product goes on the list of what to buy; null: no threshold. */
  par_level: number | null
  /** goods: the minibar's, with stock; service: done for the stay, no stock. Set on creation only. */
  kind: ProductKind
  /** A service's: the price is for each night of the stay. */
  per_night: boolean
  /** A service's: how many the company has for one night across its properties; null: no limit. */
  daily_limit: number | null
  /** A service's: ordered at least this many hours before check-in; 0: any time. */
  lead_hours: number
  /** The sum of its movements: below zero when a sale outran a forgotten purchase. */
  stock: number
  /** Missing up to par_level. */
  to_buy: number
  archived_at: string | null
}

export type ProductKind = 'goods' | 'service'

export interface ProductInput {
  name: string
  category: string
  description: string | null
  price: number
  is_active: boolean
  sort_order: number
  par_level: number | null
}

/** A service: no stock, so no threshold; the kind goes on creation only. */
export interface ServiceInput {
  kind?: 'service'
  name: string
  description: string | null
  price: number
  is_active: boolean
  sort_order: number
  per_night: boolean
  daily_limit: number | null
  lead_hours: number
}

export type MovementKind = 'purchase' | 'sale' | 'writeoff' | 'adjust'

export interface StockMovement {
  id: string
  product_id: string
  kind: MovementKind
  quantity: number
  unit_cost: number | null
  order_id: string | null
  note: string | null
  created_at: string | null
}

export interface MovementInput {
  kind: Exclude<MovementKind, 'sale'>
  quantity: number
  unit_cost: number | null
  spent_on: string | null
  note: string | null
}

export async function listProducts(): Promise<Product[]> {
  return (await apiClient.get<Product[]>('/inventory/products')).data
}

export async function createProduct(data: ProductInput | ServiceInput): Promise<Product> {
  return (await apiClient.post<Product>('/inventory/products', data)).data
}

export async function updateProduct(id: string, data: Partial<ProductInput> | ServiceInput): Promise<Product> {
  return (await apiClient.patch<Product>(`/inventory/products/${id}`, data)).data
}

export async function archiveProduct(id: string): Promise<Product> {
  return (await apiClient.post<Product>(`/inventory/products/${id}/archive`)).data
}

export async function uploadProductPhoto(id: string, file: File): Promise<Product> {
  const body = new FormData()
  body.append('file', file)
  return (await apiClient.post<Product>(`/inventory/products/${id}/photo`, body)).data
}

export async function listMovements(productId: string): Promise<StockMovement[]> {
  return (await apiClient.get<StockMovement[]>(`/inventory/products/${productId}/movements`)).data
}

export async function addMovement(productId: string, data: MovementInput): Promise<StockMovement> {
  return (await apiClient.post<StockMovement>(`/inventory/products/${productId}/movements`, data)).data
}

export type OrderStatus = 'new' | 'awaiting_payment' | 'accepted' | 'delivered' | 'cancelled'

export interface GuestOrder {
  id: string
  number: number
  /** goods: the minibar's, brought to the door; service: done for the stay. */
  kind: ProductKind
  status: OrderStatus
  billing: 'invoice' | 'booking'
  total: number
  guest_note: string | null
  /** null until delivered; on_booking: on the guest's tab, to be paid later. */
  payment_status: 'paid' | 'on_booking' | null
  payment_method: 'cash' | 'card' | 'transfer' | 'kaspi' | null
  property_name: string | null
  guest_name: string | null
  created_at: string | null
  /** label: the line as the guest reads it, «Кола × 2», «Проектор, 17.12–20.12». */
  items: { product_id: string; name: string; price: number; quantity: number; label: string }[]
}

export async function listGuestOrders(status?: OrderStatus): Promise<GuestOrder[]> {
  return (await apiClient.get<GuestOrder[]>('/guest-orders', { params: status ? { status } : {} })).data
}
