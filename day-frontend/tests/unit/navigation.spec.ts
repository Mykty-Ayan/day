import { expect, test } from '@playwright/test'
import { activeNav, navSections } from '../../src/lib/navigation'

const sections = navSections('owner', false)

function pageOf(pathname: string) {
  const active = activeNav(sections, pathname)
  return active && [active.section.labelKey, active.to]
}

test('the longest address wins over its parent section', () => {
  expect(pageOf('/bookings/today')).toEqual(['nav.today', '/bookings/today'])
  expect(pageOf('/properties/gantt')).toEqual(['nav.chessChart', '/properties/gantt'])
  expect(pageOf('/cleaning/checklists')).toEqual(['nav.cleaning', '/cleaning/checklists'])
})

test('a page under another address belongs to its section', () => {
  expect(pageOf('/agents')).toEqual(['nav.bookings', '/agents'])
  expect(pageOf('/promo-codes')).toEqual(['nav.bookings', '/promo-codes'])
  expect(pageOf('/inventory')).toEqual(['nav.properties', '/inventory'])
  expect(pageOf('/expenses')).toEqual(['nav.money', '/expenses'])
  expect(pageOf('/readiness')).toEqual(['nav.settings', '/readiness'])
})

test('a detail page stays in its section', () => {
  expect(pageOf('/bookings/4904bcc7')).toEqual(['nav.bookings', '/bookings'])
  expect(pageOf('/settings/team')).toEqual(['nav.settings', '/settings'])
})

test('an address that only starts the same is not a match', () => {
  expect(pageOf('/bookingsx')).toBeNull()
})

test('the roles see the pages they saw before', () => {
  const links = (role: string) => navSections(role, false).flatMap((s) => s.children.map((c) => c.to))

  expect(links('owner')).toEqual(expect.arrayContaining(['/expenses', '/site', '/inventory', '/blacklist', '/promo-codes']))
  expect(links('manager')).toEqual(expect.arrayContaining(['/inventory', '/blacklist', '/promo-codes']))
  expect(links('manager')).not.toEqual(expect.arrayContaining(['/expenses']))
  expect(links('manager')).not.toEqual(expect.arrayContaining(['/site']))
  expect(links('cleaner')).not.toEqual(expect.arrayContaining(['/inventory']))
  expect(links('cleaner')).not.toEqual(expect.arrayContaining(['/blacklist']))
  expect(links('cleaner')).not.toEqual(expect.arrayContaining(['/promo-codes']))
})

test('AI import shows only in a build that has it', () => {
  const has = (aiImport: boolean) => navSections('owner', aiImport).some((s) => s.children.some((c) => c.to === '/ai-import'))

  expect(has(false)).toBe(false)
  expect(has(true)).toBe(true)
})

test('Day’s staff see the admin and nothing of a host’s; a host never sees the admin', () => {
  const staff = navSections('owner', true, true)
  // «Анонсы» takes /admin and comes first; «Хозяева» is second, «Промокоды Day» third.
  expect(staff.map((s) => s.to)).toEqual(['/admin', '/admin/hosts', '/admin/promo-codes'])
  expect(pageOfIn(staff, '/admin')).toEqual(['nav.adminAnnouncements', '/admin'])
  expect(pageOfIn(staff, '/admin/hosts')).toEqual(['nav.adminHosts', '/admin/hosts'])
  expect(pageOfIn(staff, '/admin/promo-codes')).toEqual(['nav.adminPromoCodes', '/admin/promo-codes'])
  // A code's own page keeps its menu item lit, not «Анонсы».
  expect(pageOfIn(staff, '/admin/promo-codes/p1')).toEqual(['nav.adminPromoCodes', '/admin/promo-codes'])
  // Nothing of the host's cabinet: no today, no bookings, no site.
  expect(staff.flatMap((s) => [s.to, ...s.children.map((c) => c.to)])).not.toEqual(expect.arrayContaining(['/bookings/today']))

  for (const role of ['owner', 'manager', 'cleaner']) {
    const links = navSections(role, true).flatMap((s) => [s.to, ...s.children.map((c) => c.to)])
    expect(links.filter((to) => to.startsWith('/admin'))).toEqual([])
  }
})

function pageOfIn(list: ReturnType<typeof navSections>, pathname: string) {
  const active = activeNav(list, pathname)
  return active && [active.section.labelKey, active.to]
}
