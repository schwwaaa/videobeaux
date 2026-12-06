// Builds the app with licensing left out, for testing. Never publish this build: it skips the licence check.
// Runs on macOS and Windows, so the environment variable is set here, not in a shell command.
// Output: gui/dist-free/ (the release build's gui/dist/ is not touched).
import { spawnSync } from 'node:child_process'

function run(command, args, env = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', shell: true, env: { ...process.env, ...env } })
  if (result.status !== 0) process.exit(result.status ?? 1)
}

run('npm', ['run', 'stage-python'])
run('npm', ['run', 'build'], { VB_NO_LICENSE: '1' })
run('npx', ['electron-builder', '--config.directories.output=dist-free'])
