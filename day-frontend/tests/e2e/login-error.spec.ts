import { expect, test } from '@playwright/test'

test('a wrong password stays on the page and says so', async ({ page }) => {
  await page.goto('/login')
  // The page speaks the visitor's language: English or Russian here.
  await page.getByLabel(/^(Email|Почта)$/).fill('nobody-20261031@example.com')
  await page.getByLabel(/^(Password|Пароль)$/).fill('not-the-password')
  await page.getByRole('button', { name: /^(Sign in|Войти)$/ }).click()

  await expect(page.getByText(/Wrong email or password|Неверный email или пароль/)).toBeVisible()
  await expect(page.getByLabel(/^(Email|Почта)$/)).toHaveValue('nobody-20261031@example.com')
})

test('a day of wrong Telegram codes used up: the page says so and leads to a new password', async ({ page }) => {
  // Made-up answers: the codes need Redis, and there is none here.
  const closed = { status: 429, json: { detail: 'Too many wrong codes' } }
  await page.route('**/auth/login', (route) =>
    route.fulfill({ json: { access_token: null, refresh_token: null, token_type: 'bearer', two_factor_required: true, challenge: 'x' } }),
  )
  await page.route('**/auth/login/verify', (route) => route.fulfill(closed))
  const says = page.getByText(/sign-in is closed for a day|вход закрыт на сутки/)
  const signIn = async () => {
    await page.goto('/login')
    await page.getByLabel(/^(Email|Почта)$/).fill('owner-20261225@example.com')
    await page.getByLabel(/^(Password|Пароль)$/).fill('the-password')
    await page.getByRole('button', { name: /^(Sign in|Войти)$/ }).click()
  }

  await signIn()
  await page.getByPlaceholder(/^(Code from Telegram|Код из Telegram)$/).fill('123456')
  await page.getByRole('button', { name: /^(Sign in|Войти)$/ }).click()
  await expect(says).toBeVisible()

  // The next sign-in is closed at the password already.
  await page.route('**/auth/login', (route) => route.fulfill(closed))
  await signIn()
  await expect(says).toBeVisible()
  await page.getByRole('link', { name: /Forgot your password\?|Забыли пароль\?/ }).click()
  await expect(page).toHaveURL(/\/forgot-password$/)
})
