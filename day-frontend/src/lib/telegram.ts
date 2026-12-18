/**
 * Thin wrapper over the Telegram Mini App SDK.
 *
 * The SDK is only present when the page runs inside Telegram, so everything
 * here degrades to a no-op in a normal browser — which is also how the Mini App
 * can be opened for debugging.
 */

import { phoneDigits } from './phone'
import { lastOf } from './utils'

interface TelegramWebAppUser {
  id: number
  first_name?: string
  last_name?: string
  username?: string
  /** The person's Telegram language, not the phone's. */
  language_code?: string
}

interface TelegramWebApp {
  version?: string
  initData: string
  initDataUnsafe?: { user?: TelegramWebAppUser }
  colorScheme: 'light' | 'dark'
  themeParams: Record<string, string>
  ready: () => void
  expand: () => void
  close: () => void
  openLink?: (url: string, options?: { try_instant_view?: boolean }) => void
  openTelegramLink?: (url: string) => void
  HapticFeedback?: {
    impactOccurred: (style: 'light' | 'medium' | 'heavy') => void
    notificationOccurred?: (type: 'error' | 'success' | 'warning') => void
  }
  isVersionAtLeast?: (version: string) => boolean
  /** Bot API 6.2. */
  showConfirm?: (message: string, callback: (confirmed: boolean) => void) => void
  /** Bot API 6.9: the native «share your number» popup; the callback gets whether the person said yes. */
  requestContact?: (callback: (shared: boolean) => void) => void
  /** Bot API 7.7. */
  disableVerticalSwipes?: () => void
  enableClosingConfirmation?: () => void
  disableClosingConfirmation?: () => void
  BackButton?: {
    show: () => void
    hide: () => void
    onClick: (callback: () => void) => void
    offClick: (callback: () => void) => void
  }
}

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp }
  }
}

export function getWebApp(): TelegramWebApp | undefined {
  return window.Telegram?.WebApp
}

export function isInsideTelegram(): boolean {
  return Boolean(getWebApp()?.initData)
}

/** Announce readiness and take the full height. Safe to call more than once. */
export function initTelegram(): void {
  const app = getWebApp()
  if (!app) return
  app.ready()
  app.expand()
  // A swipe down otherwise minimises the app in the middle of a form or a list.
  if (app.isVersionAtLeast?.('7.7')) app.disableVerticalSwipes?.()
}

// Screens on top of each other: back closes only the top one, and the arrow
// stays while anything is still open.
const backStack: Array<() => void> = []
let backDispatcher: (() => void) | null = null

/** Telegram's own back arrow (and Android's back gesture) for a screen on top of
 *  the tabs. Returns the cleanup that removes exactly this handler. */
export function showBackButton(onBack: () => void): () => void {
  const button = getWebApp()?.BackButton
  if (!button) return () => {}
  if (!backDispatcher) {
    backDispatcher = () => lastOf(backStack)?.()
    button.onClick(backDispatcher)
  }
  backStack.push(onBack)
  button.show()
  return () => {
    const index = backStack.lastIndexOf(onBack)
    if (index >= 0) backStack.splice(index, 1)
    if (backStack.length === 0 && backDispatcher) {
      button.offClick(backDispatcher)
      backDispatcher = null
      button.hide()
    }
  }
}

/** Telegram's own yes/no dialog for money and anything that cannot be undone;
 *  the browser's confirm outside Telegram. */
export function confirmAction(message: string): Promise<boolean> {
  const app = getWebApp()
  if (app?.showConfirm && app.isVersionAtLeast?.('6.2')) {
    return new Promise((resolve) => app.showConfirm!(message, resolve))
  }
  return Promise.resolve(window.confirm(message))
}

/** Ask before closing while something typed would be lost. */
export function setClosingConfirmation(on: boolean): void {
  const app = getWebApp()
  if (on) app?.enableClosingConfirmation?.()
  else app?.disableClosingConfirmation?.()
}

/** The language of the person's Telegram («kk», «ru»), not the phone's; null outside Telegram. */
export function telegramLanguage(): string | null {
  return getWebApp()?.initDataUnsafe?.user?.language_code ?? null
}

export function getInitData(): string {
  return getWebApp()?.initData ?? ''
}

export function tapFeedback(): void {
  getWebApp()?.HapticFeedback?.impactOccurred('light')
}

export function resultFeedback(type: 'error' | 'success' | 'warning'): void {
  getWebApp()?.HapticFeedback?.notificationOccurred?.(type)
}

/** Telegram blocks plain window.open inside the webview, so external links go
 *  through the SDK. Falls back to a normal navigation outside Telegram. */
export function openExternal(url: string): void {
  const app = getWebApp()
  if (app?.openLink) {
    app.openLink(url)
    return
  }
  window.open(url, '_blank', 'noopener')
}

/** A t.me link opens in Telegram itself, not in the in-app browser. */
export function openTelegramChat(url: string): void {
  const app = getWebApp()
  if (app?.openTelegramLink) app.openTelegramLink(url)
  else openExternal(url)
}

/** Ask the person to share their number with the bot. `unsupported`: the client is older than
 *  Bot API 6.9 and has no popup, so the caller points at the chat. */
export function requestContact(): Promise<boolean | 'unsupported'> {
  const app = getWebApp()
  if (!app?.requestContact || !app.isVersionAtLeast?.('6.9')) return Promise.resolve('unsupported')
  return new Promise((resolve) => app.requestContact!((shared) => resolve(shared === true)))
}

/** Hand the operator's own WhatsApp a pre-written message to the guest.
 *  Sending from their number is the point — a server-side blast from an
 *  unfamiliar sender is what gets an account limited. */
export function openWhatsApp(phone: string, text: string): void {
  const digits = phoneDigits(phone)
  const base = digits ? `https://wa.me/${digits}` : 'https://wa.me/'
  openExternal(`${base}?text=${encodeURIComponent(text)}`)
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
