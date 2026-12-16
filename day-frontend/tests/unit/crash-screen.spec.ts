/**
 * The screen for a page that threw: the same words in every language the app speaks, and the
 * router uses it, so nobody meets its English technical text. (The unit runner has no browser to
 * render in; the screen itself is looked at in the browser, see the PR.)
 */

import { readdirSync, readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'

const read = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const guest = readdirSync(new URL('../../src/locales/guest/', import.meta.url)).map((name) => name.replace('.json', ''))
const bundle = (language: string) =>
  ['ru', 'kz', 'en'].includes(language)
    ? read(`../../src/locales/${language}/translation.json`)
    : read(`../../src/locales/guest/${language}.json`)

for (const language of ['ru', 'kz', 'en', ...guest]) {
  test(`the crash screen has a heading, a sentence and a button in ${language}`, () => {
    const { crash } = bundle(language)
    expect(Object.keys(crash)).toEqual(['title', 'text', 'reload'])
    for (const text of Object.values<string>(crash)) expect(text.trim()).not.toBe('')
  })
}

test('the router shows it for any page that throws, and the screen asks for exactly these words', () => {
  const app = readFileSync(new URL('../../src/App.tsx', import.meta.url), 'utf8')
  expect(app).toMatch(/defaultErrorComponent:.*CrashScreen/)
  const screen = readFileSync(new URL('../../src/components/ui/CrashScreen.tsx', import.meta.url), 'utf8')
  expect([...screen.matchAll(/t\('(crash\.\w+)'\)/g)].map((match) => match[1])).toEqual(['crash.title', 'crash.text', 'crash.reload'])
})
