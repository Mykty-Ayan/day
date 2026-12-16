import { defineConfig, devices } from '@playwright/test'

const reuseLocalServer = !process.env.CI
// The chessboard: mouse drags, hover and a wide grid. A phone opens the agenda
// instead (gantt-agenda.spec.ts); its tap on the chessboard is in gantt-hourly's
// touch block.
const DESKTOP_ONLY = /@desktop/
// Chromium on Linux puts letters at whole pixels unless the screen itself is dense (the page's
// emulated density does not count); on a Mac, Windows and Android it puts them at fractions of a
// pixel. Whole pixels made the Russian tabs on /properties 10 px wider than on a phone, and they
// scrolled by 3 px. A dense screen makes Linux place them as the others do; the page's own
// density stays the project's.
const TEXT_AS_USERS_SEE_IT = process.platform === 'linux' ? { args: ['--force-device-scale-factor=2'] } : {}

export default defineConfig({
  testDir: './tests',
  testIgnore: '**/unit/**',
  // The test base is made anew before each run on this machine: tests' flats do not pile up.
  globalSetup: './tests/global-setup.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: 'html',
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], launchOptions: TEXT_AS_USERS_SEE_IT },
    },
    {
      name: 'iPhone 13',
      use: { ...devices['iPhone 13'] },
      grepInvert: DESKTOP_ONLY,
    },
    {
      name: 'Pixel 7',
      use: { ...devices['Pixel 7'], launchOptions: TEXT_AS_USERS_SEE_IT },
      grepInvert: DESKTOP_ONLY,
    },
  ],
  webServer: [
    {
      command:
        "cd ../day-backend && env $(grep -v '^#' local.env | sed '/^DATABASE_URL=/s#/[^/]*$#/day_test#' | xargs) uv run --with-requirements requirements.txt uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 4 --timeout-keep-alive 75",
      // The server takes local.env but its base: day_test, the one globalSetup makes anew.
      // uvicorn drops an idle connection after 5 s by default; a test's API call made just
      // then, after a few seconds in the browser, reads ECONNRESET. 75 s outlasts any test.
      // One process answering every parallel worker was slow enough to time tests out.
      // Readiness must be an unauthenticated route: /properties answers 401,
      // which Playwright reads as "not up yet" and starts a second server on a
      // port that is already taken.
      url: 'http://localhost:8000/api/v1/health',
      reuseExistingServer: reuseLocalServer,
      timeout: 30_000,
    },
    {
      command: 'npm run dev',
      url: 'http://localhost:3000',
      reuseExistingServer: reuseLocalServer,
      timeout: 30_000,
    },
  ],
})
