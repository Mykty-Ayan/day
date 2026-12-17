/**
 * The line to hosts on Day's first page: a host gets into the catalogue after Day's check, not at once, so
 * every language of it says the check. (The server's copy of it for robots is HOST_TEXT in link_preview.py.)
 */

import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'

const FILES: Record<string, string> = {
  ru: 'ru/translation.json',
  kz: 'kz/translation.json',
  en: 'en/translation.json',
  ...Object.fromEntries(['ar', 'de', 'ko', 'tr', 'uz', 'zh'].map((l) => [l, `guest/${l}.json`])),
}
// A word of «check» in each language.
const CHECK: Record<string, RegExp> = {
  ru: /проверк/, kz: /тексер/, en: /check/, ar: /مراجعة/, de: /Prüfung/, ko: /확인/, tr: /inceleme/, uz: /tekshir/, zh: /审核/,
}

for (const [lang, file] of Object.entries(FILES)) {
  test(`${lang}: the host line says that Day checks first`, () => {
    const strings = JSON.parse(readFileSync(new URL(`../../src/locales/${file}`, import.meta.url), 'utf8'))
    expect(strings.guestCatalog.hostText).toMatch(CHECK[lang])
  })
}
