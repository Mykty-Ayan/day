import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import ru from './locales/ru/translation.json'
import kz from './locales/kz/translation.json'
import en from './locales/en/translation.json'
import { DEFAULT_LANGUAGE, detectLanguage } from './lib/language'

const savedLang = detectLanguage()

i18n.use(initReactI18next).init({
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

export default i18n
