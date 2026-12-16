import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { ru, kz, en } from 'virtual:guest-strings'
import { DEFAULT_LANGUAGE, detectLanguage } from './lib/language'

const savedLang = detectLanguage()

i18n.use(initReactI18next).init({
  // Only what the guest pages say: loadCabinetStrings brings the rest.
  resources: {
    ru: { translation: ru },
    kz: { translation: kz },
    en: { translation: en },
  },
  lng: savedLang,
  fallbackLng: DEFAULT_LANGUAGE,
  interpolation: {
    escapeValue: false,
  },
})

// The page's language for screen readers and hyphenation: the cabinet is Russian, not the
// `lang="en"` of index.html. The guest pages set it too, once a language's strings are in.
const htmlLang = (language: string) => (language === 'kz' ? 'kk' : language)
document.documentElement.lang = htmlLang(i18n.language)
i18n.on('languageChanged', (language) => {
  document.documentElement.lang = htmlLang(language)
})

let cabinetStrings: Promise<void> | undefined

/** The rest of the strings, for the cabinet and the Mini App: a guest never loads them.
 *  Fetched once; a failed fetch (a deploy took the chunk away) may be tried again. */
export function loadCabinetStrings(): Promise<void> {
  cabinetStrings ??= import('./locales/cabinet-strings')
    .then((strings) => {
      for (const [language, tree] of Object.entries(strings)) {
        i18n.addResourceBundle(language, 'translation', tree, true, true)
      }
    })
    .catch((error) => {
      cabinetStrings = undefined
      throw error
    })
  return cabinetStrings
}

export default i18n
