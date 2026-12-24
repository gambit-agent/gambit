/**
 * Release smoke test: run the freshly compiled binary and check it reports a
 * version.
 *
 * `bun build --compile --outfile=gambit` writes `gambit` on POSIX and
 * `gambit.exe` on Windows, so the `./gambit --version` that `release:check`
 * used to run could only ever work on one of the two. Resolving the name here
 * keeps the check runnable on every platform a release is cut from.
 */
import { existsSync } from 'node:fs'
import path from 'node:path'

const binary = path.resolve(process.platform === 'win32' ? 'gambit.exe' : 'gambit')

if (!existsSync(binary)) {
  console.error(`smoke: no compiled binary at ${binary} — run \`bun run compile\` first.`)
  process.exit(1)
}

const result = Bun.spawnSync([binary, '--version'], { stdout: 'pipe', stderr: 'pipe' })
const stdout = result.stdout.toString().trim()

if (result.exitCode !== 0) {
  console.error(`smoke: \`gambit --version\` exited ${result.exitCode}`)
  const stderr = result.stderr.toString().trim()
  if (stderr) {
    console.error(stderr)
  }
  process.exit(1)
}

if (!/\d+\.\d+\.\d+/.test(stdout)) {
  console.error(`smoke: \`gambit --version\` printed no version: ${stdout || '<empty>'}`)
  process.exit(1)
}

console.log(`smoke: ${stdout}`)
