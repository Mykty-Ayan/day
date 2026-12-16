import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { TanStackRouterVite } from '@tanstack/router-plugin/vite'
import { pickStrings } from './src/locales/guest-strings'

// `virtual:guest-strings`: the guest pages' slice of each locale file (src/locales/guest-strings.ts).
// Cut here, not by tree-shaking named JSON imports: Vite turns a JSON file over 10 kB into one
// string, and `properties` holds one branch a guest needs among 20 kB it does not.
function guestStrings(): Plugin {
  const id = 'virtual:guest-strings'
  const languages = ['ru', 'kz', 'en']
  const file = (language: string) => fileURLToPath(new URL(`./src/locales/${language}/translation.json`, import.meta.url))
  return {
    name: 'guest-strings',
    resolveId: (source) => (source === id ? `\0${id}` : null),
    load(resolved) {
      if (resolved !== `\0${id}`) return null
      return languages
        .map((language) => {
          this.addWatchFile(file(language))
          const tree = pickStrings(JSON.parse(readFileSync(file(language), 'utf8')))
          return `export const ${language} = ${JSON.stringify(tree)}`
        })
        .join('\n')
    },
    // The dev server: a locale file changed, the slice is cut again.
    handleHotUpdate({ file: changed, server }) {
      if (!languages.some((language) => file(language) === changed)) return
      const module = server.moduleGraph.getModuleById(`\0${id}`)
      if (module) server.moduleGraph.invalidateModule(module)
    },
  }
}

const proxyTarget = (
  process.env.VITE_API_PROXY_TARGET
  || process.env.BACKEND_URL
  || (existsSync('/.dockerenv') ? 'http://backend:8000' : 'http://localhost:8000')
).replace(/\/+$/, '')

export default defineConfig({
  plugins: [
    guestStrings(),
    TanStackRouterVite({ target: 'react', autoCodeSplitting: true }),
    react(),
    tailwindcss(),
  ],
  build: {
    rollupOptions: {
      // guest.html: the shell nginx serves for guest pages, with no Telegram SDK.
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        guest: fileURLToPath(new URL('./guest.html', import.meta.url)),
      },
    },
  },
  server: {
    port: 3000,
    host: true,
    proxy: {
      '/api': {
        target: proxyTarget,
        changeOrigin: true,
      },
    },
  },
}) // коммент
