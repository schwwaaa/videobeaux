// Runs every tests/*.test.mjs file. The list is built here, not by the shell, because Windows does not expand
// the *.test.mjs glob for npm scripts.
import { readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const guiDir = join(dirname(fileURLToPath(import.meta.url)), '..')
const files = readdirSync(join(guiDir, 'tests'))
  .filter(f => f.endsWith('.test.mjs'))
  .sort()
  .map(f => join('tests', f))

const result = spawnSync(process.execPath, ['--test', ...files], { cwd: guiDir, stdio: 'inherit' })
process.exit(result.status ?? 1)
