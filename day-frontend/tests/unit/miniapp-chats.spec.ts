/** The "Who wrote on WhatsApp" list: a number finds its chat, and a chat says when it was. */

import { expect, test } from '@playwright/test'
import type { RecentChat } from '../../src/api/recentChats'
import { chatFor, chatWhen } from '../../src/pages/miniapp/chats'

function chat(phone: string, name: string | null = null): RecentChat {
  return { phone, name, last_message: null, last_message_at: '2026-12-04T09:20:00', guest_id: null, bookings_count: 0 }
}

test('a number finds its chat however it was written', () => {
  const chats = [chat('+77004021833', 'Алия'), chat('+77476150892')]

  expect(chatFor(chats, '8 700 402 18 33')?.name).toBe('Алия')
  expect(chatFor(chats, '+7 747 615 08 92')?.phone).toBe('+77476150892')
  expect(chatFor(chats, '+7 701 3')).toBeUndefined()
  expect(chatFor(chats, '')).toBeUndefined()
})

test('today by the clock, then yesterday, the weekday, the date', () => {
  const now = new Date('2026-12-04T18:00:00')
  const when = (at: string) => chatWhen(at, now, 'ru', 'вчера')

  expect(when('2026-12-04T14:20:00')).toBe('14:20')
  expect(when('2026-12-03T23:50:00')).toBe('вчера')
  expect(when('2026-12-02T10:00:00')).toBe('ср')
  expect(when('2026-11-28T10:00:00')).toBe('сб')
  expect(when('2026-11-25T10:00:00')).toBe('25 нояб')
  expect(chatWhen('2026-12-02T10:00:00', now, 'en', 'yesterday')).toBe('Wed')
})
