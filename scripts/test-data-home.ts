import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

// Test suites that exercise the real runtime must never reconcile the user's live tasks.
const root = mkdtempSync(path.join(tmpdir(), 'gambit-tests-'))
process.env.GAMBIT_DATA_HOME = root
process.once('exit', () =>
  rmSync(root, { recursive: true, force: true, maxRetries: 3 }),
)
