/**
 * Adds the smaller forms of every release binary in a folder:
 * `.gz` for the install scripts, `.blocks` with `.blocks.json` for `gambit update`.
 *
 *   bun scripts/pack-release.ts dist
 */
import { readdir } from 'node:fs/promises'
import path from 'node:path'

import { packBlocks } from '../src/app/update-blocks'

const directory = process.argv[2] ?? 'dist'
const names = (await readdir(directory)).filter((name) => /^gambit-[a-z0-9-]+(?:\.exe)?$/.test(name))
if (names.length === 0) throw new Error(`No release binaries in ${directory}.`)

for (const name of names) {
  const file = path.join(directory, name)
  const binary = await Bun.file(file).bytes()
  const { index, packed } = await packBlocks(binary)
  const gzip = Bun.gzipSync(binary, { level: 9 })
  await Promise.all([
    Bun.write(`${file}.gz`, gzip),
    Bun.write(`${file}.blocks`, packed),
    Bun.write(`${file}.blocks.json`, JSON.stringify(index)),
  ])
  const sizes = [binary, gzip, packed].map(({ byteLength }) => `${(byteLength / 1_000_000).toFixed(1)} MB`)
  process.stdout.write(`${name}: ${sizes[0]}, gz ${sizes[1]}, blocks ${sizes[2]}\n`)
}
