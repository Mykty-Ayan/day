// First: it may change the address the rest reads.
import './lib/language-path'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { loadCabinetStrings } from './i18n'
import './index.css'
import App from './App'
import { isGuestPage } from './lib/guest-links'
import { keepNumbersFromTheWheel } from './lib/number-wheel'

keepNumbersFromTheWheel(document)

// The cabinet's strings start loading now, beside the router's own work, not after it: the root
// route waits for them. A failure shows there, as the crash screen; here it is only not lost.
if (!isGuestPage(window.location.pathname)) loadCabinetStrings().catch(() => {})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
