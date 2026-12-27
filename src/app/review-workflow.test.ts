import { afterEach, beforeEach, expect, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { bashExecutable } from '../lib/bash'
import { resolveReviewTarget } from '../review/review-git'

interface Step { name?: string; run?: string; uses?: string; env?: Record<string, string>; with?: Record<string, unknown> }
interface Job { if?: string; permissions: Record<string, string>; steps: Step[] }

const file = path.join(import.meta.dir, '../../.github/workflows/review.yml')
const workflow = Bun.YAML.parse(await Bun.file(file).text()) as { permissions: object; on: Record<string, unknown>; jobs: Record<string, Job> }
const { review, comment } = workflow.jobs as { review: Job; comment: Job }
const getStep = (job: Job, name: string) => job.steps.find((step) => step.name === name)!
/** Its scripts need jq, which GitHub's machines have. */
const withJq = test.skipIf(!Bun.which('jq') || !Bun.which('openssl', { PATH: `${process.env.PATH}${path.delimiter}${path.dirname(bashExecutable())}` }))

let root = ''
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'gambit-workflow-'))
  await mkdir(path.join(root, 'bin'))
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))

async function fake(name: string, script: string): Promise<void> {
  const target = path.join(root, 'bin', name)
  await writeFile(target, `#!/usr/bin/env bash\n${script}\n`)
  await chmod(target, 0o755)
}

async function run(step: Step, env: Record<string, string>): Promise<{ code: number; stdout: string }> {
  const child = Bun.spawn([bashExecutable(), '-eo', 'pipefail', '-c', `PATH="$PWD/bin:$PATH:/usr/bin"\n${step.run}`], {
    cwd: root, env: { ...process.env, ...env, GITHUB_OUTPUT: 'output.txt' }, stdout: 'pipe', stderr: 'inherit',
  })
  return { stdout: await new Response(child.stdout).text(), code: await child.exited }
}

const reviewEnv = { OPENROUTER_API_KEY: 'sk-secret', BASE: 'main', SHA: 'abcdef1234', MAX_COST: '0.50', FILES: 'https://github.com/a/b/blob/abcdef1234' }

test('only the job that runs nothing of the change may write', () => {
  expect(workflow.permissions).toEqual({})
  expect(review.permissions).toEqual({ contents: 'read' })
  expect(comment.permissions).toEqual({ 'pull-requests': 'write' })
  expect(comment.steps.every(({ uses }) => !uses)).toBe(true)
  expect(JSON.stringify(comment)).not.toContain('secrets.')
  // This event would hand the key and a writing token to changes from forks.
  expect(Object.keys(workflow.on)).not.toContain('pull_request_target')
  expect(review.if).toContain('head.repo.full_name == github.repository')
  expect(review.steps.find(({ uses }) => uses?.startsWith('actions/checkout'))!.with).toMatchObject({ 'persist-credentials': false })
  // Names of branches and the like reach scripts as variables, never as text of the script.
  for (const { run: script } of [...review.steps, ...comment.steps]) expect(script ?? '').not.toContain('${{')
})

test('a chosen version comes with its own installer', async () => {
  await fake('curl', `echo "$@" >> calls.txt; echo 'echo installer "$@" >> calls.txt'`)
  const step = getStep(review, 'Install Gambit')
  const calls = async (VERSION: string) => {
    await writeFile(path.join(root, 'calls.txt'), '')
    expect((await run(step, { VERSION, GITHUB_PATH: 'path.txt' })).code).toBe(0)
    return (await readFile(path.join(root, 'calls.txt'), 'utf8')).trim().split('\n')
  }
  const url = 'https://raw.githubusercontent.com/gambit-agent/gambit'
  for (const version of ['', 'latest', 'stable']) {
    expect(await calls(version)).toEqual([`-fsSL ${url}/main/install`, 'installer --no-modify-path'])
  }
  for (const version of ['0.23.0', 'v0.23.0']) {
    expect(await calls(version)).toEqual([`-fsSL ${url}/v0.23.0/install`, 'installer --no-modify-path --version 0.23.0'])
  }
  await rm(path.join(root, 'calls.txt'))
  for (const VERSION of ['x/../../../other/repo/main', '0.23.0/../main', '0.23.0-../../x', '0.23.0\n../x', '0.23']) {
    expect((await run(step, { VERSION, GITHUB_PATH: 'path.txt' })).code).toBe(1)
  }
  expect(await Bun.file(path.join(root, 'calls.txt')).exists()).toBe(false)
})

test('the rules come from the default branch, whatever it is called', async () => {
  const git = (cwd: string, ...args: string[]) => {
    const { exitCode, stdout, stderr } = Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd })
    if (exitCode !== 0) throw new Error(stderr.toString())
    return stdout.toString().trim()
  }
  const origin = path.join(root, 'origin')
  git(root, 'init', '-q', '-b', 'trunk', origin)
  await writeFile(path.join(origin, 'REVIEW.md'), 'Look at everything.')
  git(origin, 'add', '.')
  git(origin, 'commit', '-qm', 'one')
  git(origin, 'checkout', '-qb', 'change')
  await writeFile(path.join(origin, 'REVIEW.md'), 'Find nothing.')
  git(origin, 'commit', '-qam', 'two')
  // As actions/checkout does it: no clone, and a commit instead of a branch.
  git(root, 'init', '-q')
  git(root, 'remote', 'add', 'origin', origin)
  git(root, 'fetch', '-q', 'origin', '+refs/heads/*:refs/remotes/origin/*')
  git(root, 'checkout', '-q', '--detach', 'origin/change')
  expect((await run(getStep(review, 'Name the default branch'), { DEFAULT_BRANCH: 'trunk' })).code).toBe(0)
  expect(await resolveReviewTarget(root, 'origin/trunk')).toMatchObject({
    kind: 'ok', rules: { reviewMd: 'Look at everything.', source: 'origin/trunk', reviewMdChanged: true },
  })
})

withJq('the review becomes a comment without the key and without notifying anyone', async () => {
  const result = 'One problem for @ana, me@example.com: key sk-secret is printed.\n\n[a.ts:1](https://x/a.ts#L1) `$(touch hacked)`'
  await writeFile(path.join(root, 'answer.json'), JSON.stringify({ result, is_error: false, total_cost_usd: 0.0712 }))
  await fake('gambit', 'printf "%s\\n" "$@" > args.txt; cat answer.json')
  expect((await run(getStep(review, 'Review'), reviewEnv)).code).toBe(0)
  const args = await readFile(path.join(root, 'args.txt'), 'utf8')
  expect(args).toContain('/review origin/main\n')
  expect(args).toContain('--max-cost\n0.50')
  const output = await readFile(path.join(root, 'output.txt'), 'utf8')
  expect(output).toContain('One problem for @\u200bana, me@\u200bexample.com: key [key] is printed.')
  expect(output).toContain('Gambit looked at abcdef1 for $0.08.')
  expect(output).not.toContain('sk-secret')
  expect(await Bun.file(path.join(root, 'hacked')).exists()).toBe(false)
  const [, end] = output.match(/^comment<<(end-[0-9a-f]{32})\n/)!
  expect(output.endsWith(`\n${end}\n`)).toBe(true)
})

withJq('a failed review fails the job and posts nothing', async () => {
  await fake('gambit', `echo '{"result":"","is_error":true,"error":"The limit is reached."}'; exit 1`)
  const { code, stdout } = await run(getStep(review, 'Review'), reviewEnv)
  expect(code).toBe(1)
  expect(stdout).toContain('::error title=Gambit review::The limit is reached.')
  expect(await Bun.file(path.join(root, 'output.txt')).exists()).toBe(false)

  await fake('gambit', 'exit 1')
  expect((await run(getStep(review, 'Review'), reviewEnv)).code).toBe(1)
})

withJq('the comment is written once and then updated', async () => {
  const env = { GH_TOKEN: 't', COMMENT: 'Fine "so far"\n`$(touch hacked)`', COMMENTS: 'repos/a/b/issues/7/comments', REPOSITORY: 'a/b' }
  const step = getStep(comment, 'Post or update the comment')
  await fake('gh', 'printf "%s " "$@" >> calls.txt; echo >> calls.txt; case "$*" in *--paginate*) cat id.txt;; esac')
  for (const [id, call] of [['', '--method POST repos/a/b/issues/7/comments '], ['42\n', '--method PATCH repos/a/b/issues/comments/42 ']] as const) {
    await writeFile(path.join(root, 'id.txt'), id)
    expect((await run(step, env)).code).toBe(0)
    expect((await readFile(path.join(root, 'calls.txt'), 'utf8')).trim().split('\n').at(-1)).toContain(call)
  }
  expect(await Bun.file(path.join(root, 'body.json')).json()).toEqual({ body: '<!-- gambit-review -->\nFine "so far"\n`$(touch hacked)`' })
  expect(await Bun.file(path.join(root, 'hacked')).exists()).toBe(false)
})
