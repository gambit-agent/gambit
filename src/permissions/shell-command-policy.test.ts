import { expect, test } from 'bun:test'

import { isReadOnlyShellCommand } from './shell-command-policy'

test('accepts read-only inspection commands', () => {
  for (const command of [
    'ls',
    'ls -la src',
    'cat package.json',
    'head -n 20 src/index.tsx',
    'tail -f log.txt',
    'grep -rn "foo" src',
    'rg "bar" src --glob "*.ts"',
    'git status',
    'git log --oneline -10',
    'git diff HEAD~1',
    'git show HEAD:src/index.ts',
    'git branch --show-current',
    'git tag --list',
    'git remote -v',
    'git config --get user.email',
    'find src -name "*.ts" | sort',
    'wc -l src/**/*.ts',
    'ls 2>/dev/null',
  ]) {
    expect(isReadOnlyShellCommand(command)).toBe(true)
  }
})

test('rejects mutating commands and shell escape hatches', () => {
  for (const command of [
    '',
    'rm -rf .',
    'touch file.txt',
    'mkdir dir',
    'mv a b',
    'cp a b',
    'chmod +x script.sh',
    'npm install',
    'bun run build',
    'git add .',
    'git commit -m "change"',
    'git checkout main',
    'git reset --hard',
    'git log --output=out.txt',
    'git diff --ext-diff',
    'git branch new-branch',
    'git tag v1.0.0',
    'sed -i "s/a/b/" file.txt',
    'find . -delete',
    'find . -exec rm {} ;',
    'echo hi > file.txt',
    'echo hi >> file.txt',
    'ls && rm file.txt',
    'ls; touch x',
    'cat $(evil)',
    'echo `evil`',
    'ls &',
    'curl https://example.com',
    'node -e "require(\'fs\').writeFileSync(\'x\',\'y\')"',
  ]) {
    expect(isReadOnlyShellCommand(command)).toBe(false)
  }
})
