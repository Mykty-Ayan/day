/**
 * The guest pages' own strings: the main bundle holds only these, the cabinet's text comes
 * later. A key a guest page asks for and they leave out is a raw "guestBook.invoice" on a
 * guest's phone, so this walks the code a guest's page loads and looks every key up.
 */

import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import { GUEST_STRING_PATHS, pickStrings, type Tree } from '../../src/locales/guest-strings'

const LANGUAGES = ['ru', 'kz', 'en']
// What a guest's route renders (see isGuestPage in routes/__root.tsx), and the toast the root adds.
const ENTRIES = [
  'src/routes/catalog.tsx',
  'src/routes/index.tsx',
  'src/routes/host.tsx',
  'src/routes/g/$code.tsx',
  'src/routes/o/$code.tsx',
  'src/routes/me/index.tsx',
  'src/routes/me/profile.tsx',
  'src/routes/me/friends.tsx',
  'src/routes/$company/index.tsx',
  'src/routes/$company/$code.tsx',
  'src/components/ui/Toast.tsx',
  'src/components/ui/CrashScreen.tsx',
]

const read = (language: string): Tree => JSON.parse(readFileSync(`src/locales/${language}/translation.json`, 'utf8'))

/** The files the entries import, any depth, `import()` too: a guest loads those chunks. */
function reachable(entries: string[]): string[] {
  const seen = new Set<string>()
  const queue = entries.map((entry) => resolve(entry))
  while (queue.length) {
    const file = queue.pop()!
    if (seen.has(file)) continue
    seen.add(file)
    const source = readFileSync(file, 'utf8')
    for (const [, from] of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|^import\s+)['"](\.[^'"]*)['"]/gm)) {
      const base = resolve(dirname(file), from)
      const next = [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]
        .find((path) => existsSync(path) && statSync(path).isFile())
      if (next && /\.tsx?$/.test(next)) queue.push(next)
    }
  }
  return [...seen]
}

/** Every locale key a file names: 'a.b' in any string, `a.b.${x}` as the prefix 'a.b.'.
 *  Found by the quote and the section's name, not by pairing quotes: a comment's apostrophe
 *  would turn the pairs round. */
function keysIn(source: string, sections: Set<string>): { keys: string[]; prefixes: string[] } {
  const keys: string[] = []
  const prefixes: string[] = []
  const start = new RegExp(`(['"\`])((?:${[...sections].join('|')})\\.[\\w.]*)(\\$\\{|\\1)`, 'g')
  for (const [, , text, end] of source.matchAll(start)) {
    if (end === '${') prefixes.push(text)
    else if (/\w$/.test(text)) keys.push(text)
  }
  return { keys, prefixes }
}

const files = reachable(ENTRIES)
const asked = (sections: Set<string>) => {
  const keys = new Map<string, string>()
  const prefixes = new Map<string, string>()
  for (const file of files) {
    const found = keysIn(readFileSync(file, 'utf8'), sections)
    for (const key of found.keys) keys.set(key, file)
    for (const prefix of found.prefixes) prefixes.set(prefix, file)
  }
  return { keys, prefixes }
}

const leaves = (tree: Tree, prefix = ''): string[] =>
  Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'object' ? leaves(value, `${prefix}${key}.`) : [`${prefix}${key}`],
  )

test('the walk finds the guest pages', () => {
  expect(files.map((file) => file.replace(`${process.cwd()}/`, ''))).toEqual(
    expect.arrayContaining(['src/pages/public/GuestPanelPage.tsx', 'src/pages/public/GuestMinibar.tsx', 'src/components/ui/Modal.tsx']),
  )
})

for (const language of LANGUAGES) {
  test(`every key the guest pages ask for is in the guest strings in ${language}`, () => {
    const full = read(language)
    const { keys, prefixes } = asked(new Set(Object.keys(full)))
    const have = new Set(leaves(pickStrings(full)).flatMap((key) => [key, key.replace(/_(zero|one|two|few|many|other)$/, '')]))
    const every = new Set(leaves(full).flatMap((key) => [key, key.replace(/_(zero|one|two|few|many|other)$/, '')]))
    // A key the code names may be a section too ('guest.x' as a whole): then its leaves count.
    const missing = [...keys].filter(([key]) => every.has(key) && !have.has(key)).map(([key, file]) => `${key}  (${file.replace(`${process.cwd()}/`, '')})`)
    // Built keys: every key under the prefix the code builds, as the code may ask for any.
    const missingBuilt = [...prefixes].flatMap(([prefix, file]) =>
      [...every].filter((key) => key.startsWith(prefix) && !have.has(key)).slice(0, 1).map(() => `${prefix}\${…}  (${file.replace(`${process.cwd()}/`, '')})`),
    )
    expect([...missing, ...missingBuilt]).toEqual([])
  })
}

test('the guest strings leave the cabinet out', () => {
  const guestSide = leaves(pickStrings(read('ru'))).length
  const all = leaves(read('ru')).length
  expect(guestSide).toBeGreaterThan(0)
  expect(guestSide).toBeLessThan(all / 2)
})

test('every path of the guest strings is in the locales', () => {
  for (const language of LANGUAGES) {
    const have = new Set(leaves(pickStrings(read(language))).map((key) => key))
    for (const path of GUEST_STRING_PATHS) {
      expect([...have].some((key) => key === path || key.startsWith(`${path}.`)), `${language}: ${path}`).toBe(true)
    }
  }
})
