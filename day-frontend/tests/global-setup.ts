import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

/**
 * Before an e2e run on this machine the test base is made anew from its migrated template
 * (day-backend/scripts/reset_test_db.py, about a second): the flats and companies tests make
 * cannot be deleted through the API, and before this they piled up run after run.
 * The base of the last run stays as it was until the next run, to look into what failed.
 * CI has no base of its own here and runs no e2e.
 */
export default function globalSetup() {
  if (process.env.CI) return
  const backend = fileURLToPath(new URL('../../day-backend/', import.meta.url))
  execFileSync(`${backend}.venv/bin/python`, ['scripts/reset_test_db.py'], { cwd: backend, stdio: 'inherit' })
}
