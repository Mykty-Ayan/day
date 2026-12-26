/**
 * One scale for every guest page (look.ts): the owner found the pages flat and uneven, and they held 22
 * distances, 23 text sizes and 15 corners (26 Dec 2026). A value off the scale fails here with its place.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'

const DIR = new URL('../../src/pages/public/', import.meta.url)
// Distances in Tailwind's steps of 4px: 4, 8, 12, 16, 24, 32, 48; from 64 on only the room kept for what floats over the page.
const SPACE = ['0', 'px', 'auto', '1', '2', '3', '4', '6', '8', '12', '16', '20', '24', '28']
const TEXT = ['xs', 'sm', 'base', 'lg', '2xl', '[32px]', '[48px]']
const CORNER = ['full', 'none', 'xl', '[20px]', '[28px]']

const RULES: [string, RegExp, string[]][] = [
  ['space', /(?<![\w-])-?(?:m[xytrblse]?|p[xytrblse]?|gap(?:-[xy])?|space-[xy])-(\[(?!max\(|calc\()[^\]]+\]|[\w.]+)(?=[\s"'`}])/g, SPACE],
  ['text size', /(?<![\w-])text-(\[[\d.]+px\]|xs|sm|base|lg|[2-9]?xl)(?=[\s"'`}])/g, TEXT],
  ['corner', /(?<![\w-])rounded(?:-[trblse]{1,2})?-([a-z\d]+|\[[^\]]+\])(?=[\s"'`}])/g, CORNER],
]

test('every distance, text size and corner of the guest pages is on the one scale', () => {
  const off: string[] = []
  for (const file of readdirSync(DIR).filter((name) => /\.tsx?$/.test(name))) {
    readFileSync(new URL(file, DIR), 'utf8').split('\n').forEach((line, n) => {
      for (const [what, pattern, allowed] of RULES) {
        for (const [whole, value] of line.matchAll(pattern)) if (!allowed.includes(value)) off.push(`${file}:${n + 1} ${what} ${whole}`)
      }
    })
  }
  expect(off).toEqual([])
})
