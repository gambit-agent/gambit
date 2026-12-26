import { expect, test } from 'bun:test'

import { formatSidebarJobTitle } from './Sidebar'

test('a team member job drops the team name that the sidebar already shows above', () => {
  expect(formatSidebarJobTitle('gambit-docs-skills: skill-gambit', 'gambit-docs-skills')).toBe('skill-gambit')
})

test('other jobs keep their title unchanged', () => {
  expect(formatSidebarJobTitle('gambit-docs-skills: skill-gambit', 'other-team')).toBe('gambit-docs-skills: skill-gambit')
  expect(formatSidebarJobTitle('Fix parser', undefined)).toBe('Fix parser')
})
