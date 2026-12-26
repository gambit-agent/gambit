import { expect, test } from 'bun:test'

import { isCommandCovered, mayRunCommand, suggestCommandRule } from './command-match'

test('allowing covers one simple command only', () => {
  for (const command of ['git add', 'git add .', 'git  add a.ts b.ts', 'git add "a b.ts"']) {
    expect(isCommandCovered('git add:*', command)).toBe(true)
    expect(isCommandCovered('git add *', command)).toBe(true)
  }
  for (const command of [
    'git added', 'git addx .', 'git add . && rm -rf /', 'git add . | sh', 'git add $(rm x)', 'git add `rm x`', 'git add . > ~/.bashrc',
    'git add .\nrm x', 'sudo git add .', 'X=1 git add .', 'git -c alias.add=!sh add', 'git add . & rm x', "git add \\'; rm x",
  ]) expect(isCommandCovered('git add:*', command)).toBe(false)
  expect(isCommandCovered('npm test', 'npm test')).toBe(true)
  expect(isCommandCovered('npm test', 'npm test -- --watch')).toBe(false)
  expect(isCommandCovered('npm run test*', 'npm run test:unit')).toBe(true)
  // Characters of the rule are text, not a regular expression.
  expect(isCommandCovered('a.b', 'axb')).toBe(false)
})

test('stopping finds the command wherever it runs', () => {
  for (const command of [
    'git push', 'git push origin main', 'git -C dir push', 'git --no-pager -c a=b push -f', 'cd x && git push', 'true; git push', 'ls | git push',
    'git status\ngit push', '(git push)', '{ git push; }', 'echo $(git push)', 'echo "$(git push)"', 'echo `git push`', 'GIT_X=1 git push',
    'sudo -u me git push', 'env A=1 git push', 'timeout 10 git push', 'bash -c "git push"', "sh -lc 'cd x && git push'", 'eval "git push"',
    '/usr/bin/git push', '"git" push', 'g\\it push', "git 'push'", 'git \\\n push', 'if true; then git push; fi', 'C:/Git/bin/git.exe push',
    'bash -c "sudo bash -c \'git push\'"', 'echo a | xargs git push', 'git push&',
  ]) expect([command, mayRunCommand('git push:*', command)]).toEqual([command, true])
  // Without a wildcard, too: a rule against `git push` means every push.
  expect(mayRunCommand('git push', 'git push --force')).toBe(true)
  expect(mayRunCommand('rm -rf:*', 'sudo rm -v -rf x')).toBe(true)
  expect(mayRunCommand('npm publish*', 'npm publish')).toBe(true)
})

test('stopping does not hit commands that only mention the words', () => {
  for (const command of [
    'git status', 'git commit -m "git push later"', 'echo git push', "grep -r 'git push' .", 'git log --grep push', 'cat push', 'git stash push',
    'gitk push', 'npm run git', 'git pushx',
  ]) expect([command, mayRunCommand('git push:*', command)]).toEqual([command, false])
})

test('long or odd commands are compared quickly', () => {
  const started = performance.now()
  mayRunCommand('git push:*', `xargs ${'-a b '.repeat(200)}`)
  mayRunCommand('git push:*', 'bash -c "sudo env time nice '.repeat(12))
  expect(mayRunCommand('git push:*', `git ${'-c x '.repeat(400)}status`)).toBe(false)
  mayRunCommand('git push a b c:*', `git ${'-a '.repeat(2_000)}`)
  // Too much to look through: better stopped once too often.
  expect(mayRunCommand('git push:*', `${'sudo '.repeat(500)}ls`)).toBe(true)
  expect(performance.now() - started).toBeLessThan(1_000)
})

test('suggests a rule no wider than what the user can foresee', () => {
  const suggestions: Array<[string, string | null]> = [
    ['npm test', 'npm test:*'], ['npm run lint -- --fix', 'npm run lint:*'], ['git status --short', 'git status:*'], ['bun test src', 'bun test:*'],
    // Hard to take back, or able to run anything: exactly this command.
    ['git push origin main', 'git push origin main'], ['rm -rf dist', 'rm -rf dist'], ['bun script.ts', 'bun script.ts'], ['node a.js', 'node a.js'],
    ['git -C x status', 'git -C x status'], ['gh pr merge 1', 'gh pr merge 1'],
    ['npm test && rm x', null], ['ls *.ts', null], ['echo $(x)', null], ['', null],
  ]
  for (const [command, rule] of suggestions) {
    expect([command, suggestCommandRule(command)]).toEqual([command, rule])
    if (rule) expect(isCommandCovered(rule, command)).toBe(true)
  }
})
