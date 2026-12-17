/**
 * A guest account with a personal code, written straight into the API's test base: no page or API
 * makes one without the guest bot in Telegram. The base is DATABASE_URL when the run sets it (a
 * Codespace stand), else local.env's with the base day_test, as playwright.config.ts starts the API.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const backend = fileURLToPath(new URL('../../../day-backend/', import.meta.url))
// The alphabet of the server's codes (REFERRAL_ALPHABET): no 0, 1, I, L, O, U.
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'

const INSERT = `
import asyncio, sys, uuid, asyncpg
async def main(url, phone, code):
    conn = await asyncpg.connect(url.replace("postgresql+asyncpg://", "postgresql://", 1))
    try:
        await conn.execute("INSERT INTO guest_accounts (id, phone, referral_code) VALUES ($1, $2, $3)", uuid.uuid4(), phone, code)
    finally:
        await conn.close()
asyncio.run(main(*sys.argv[1:]))
`

function databaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL
  const line = readFileSync(`${backend}local.env`, 'utf8')
    .split('\n')
    .find((l) => l.startsWith('DATABASE_URL='))
  if (!line) throw new Error('local.env has no DATABASE_URL')
  return line.slice('DATABASE_URL='.length).trim().replace(/\/[^/]*$/, '/day_test')
}

/** A new guest account on this phone (E.164); its personal code. */
export function guestAccount(phone: string): string {
  const code = Array.from({ length: 7 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('')
  const args = ['-c', INSERT, databaseUrl(), phone, code]
  const venv = `${backend}.venv/bin/python`
  // On GitHub `uv run` leaves a .venv without the requirements: they are only in the environment it makes itself.
  if (!process.env.CI && existsSync(venv)) execFileSync(venv, args, { cwd: backend })
  else execFileSync('uv', ['run', '--with-requirements', 'requirements.txt', 'python', ...args], { cwd: backend })
  return code
}
