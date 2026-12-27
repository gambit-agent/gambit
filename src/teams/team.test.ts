import { expect, test } from 'bun:test'

import { describeAssignment, describeTeam, LEAD, Team } from './team'

const create = (...names: string[]) => new Team('t', names.map((name) => ({ name, role: 'worker', part: '' })))

test('members get their own tasks first, then what is free, in order', () => {
  const team = create('api', 'ui')
  team.addTasks([{ title: 'Free' }, { title: 'For ui', assignee: 'ui' }, { title: 'Later', dependsOn: ['1', '2'] }])
  expect(team.claimNext('ui')?.title).toBe('For ui')
  expect(team.claimNext('api')?.title).toBe('Free')
  expect(team.claimNext('api')).toBeNull()
  team.complete('1', 'api', 'port 80')
  expect(team.claimNext('api')).toBeNull()
  team.complete('#2', 'ui')
  expect(describeAssignment(team, team.claimNext('api')!)).toBe('Task #3: Later\n\nResult of task #1, "Free":\nport 80')
})

test('a member waits until a task is free, and nobody gets the same one', async () => {
  const team = create('a', 'b', 'c')
  team.addTasks([{ title: 'First' }, { title: 'Second', dependsOn: ['1'] }])
  expect(team.claimNext('a')?.id).toBe('1')
  const waiting = [team.waitForTask('b'), team.waitForTask('c')]
  expect(team.isStalled()).toBe(false)
  team.complete('1', 'a')
  expect((await waiting[0])?.id).toBe('2')
  expect(team.getMember('b').state).toBe('working')
  expect(team.getMember('c').state).toBe('waiting')
  // Also for work that comes up later.
  team.addTasks([{ title: 'Third' }])
  expect((await waiting[1])?.id).toBe('3')
})

test('who still holds a task is waiting for an answer, not for more work', async () => {
  const team = create('a', 'b')
  team.addTasks([{ title: 'First' }, { title: 'Second' }])
  team.claimNext('a')
  const waiting = team.waitForTask('a')
  expect(team.getTask('2').status).toBe('pending')
  team.wake('a')
  expect(await waiting).toBeNull()
})

test('a task given back goes to someone else, with the reason', () => {
  const team = create('a', 'b')
  team.addTasks([{ title: 'Hard', assignee: 'a' }])
  team.claimNext('a')
  team.release('1', 'a', 'needs a key')
  expect(team.claimNext('a')).toBeNull()
  expect(describeAssignment(team, team.claimNext('b')!)).toContain('Given back earlier by a: needs a key')
  expect(() => team.complete('1', 'a')).toThrow('"b" is working on task 1, not you.')
  // Leaving has the same effect as giving everything back.
  team.endMember('b', 'it failed: no network')
  expect(team.getTask('1')).toMatchObject({ status: 'pending', owner: undefined })
  expect(describeTeam(team.getSnapshot())).toContain('Given back by b: it failed: no network')
  // The user or the lead can still insist.
  expect(team.claim('1', 'a').owner).toBe('a')
})

test('the lead does not hold a task it wants to complete', () => {
  const team = create('a')
  team.addTasks([{ title: 'Free' }])
  // A hook may refuse it now, and then somebody still has to be able to do it.
  team.claimForCompletion('1', LEAD)
  expect(team.claimNext('a')?.id).toBe('1')
})

test('only the owner or the lead can give a task back', () => {
  const team = create('a', 'b')
  team.addTasks([{ title: 'Free' }, { title: 'Held', assignee: 'a' }])
  // A free task is nobody's to give back.
  expect(() => team.release('1', 'a', 'not mine')).toThrow('not yours to give back')
  expect(team.getTask('1')).toMatchObject({ status: 'pending', notes: [] })
  expect(team.getTask('1').owner).toBeUndefined()
  // A claimed task belongs to its owner, not to another member.
  team.claimNext('a')
  expect(() => team.release('2', 'b', 'not mine')).toThrow('"a" is working on task 2, not you.')
  team.release('2', 'a', 'needs a key')
  expect(team.getTask('2').notes).toEqual(['a: needs a key'])
  // The lead can always give one back.
  team.release('1', LEAD, 'not needed')
  expect(team.getTask('1').notes).toEqual(['lead: not needed'])
})

test('a member can complete a free task it could claim, but not one it could not', () => {
  const team = create('a', 'b')
  team.addTasks([{ title: 'mine', assignee: 'a' }, { title: 'theirs', assignee: 'b' }, { title: 'later', dependsOn: ['2'] }])

  // Free and meant for a, not claimed by it.
  expect(team.complete('1', 'a', 'done')).toMatchObject({ status: 'completed', owner: 'a', result: 'done' })
  expect(() => team.complete('2', 'a')).toThrow('meant for "b"')
  expect(() => team.complete('3', 'b')).toThrow('has to wait for task 2')

  team.claim('2', 'b')
  expect(() => team.complete('2', 'a')).toThrow('"b" is working on task 2, not you.')
  expect(() => team.complete('1', 'a')).toThrow('already completed')
})

test('rejects what cannot work', () => {
  expect(() => create('a', 'a')).toThrow('Two members')
  expect(() => create('lead')).toThrow('is you')
  const team = create('a', 'b')
  expect(() => team.addTasks([{ title: 'x', dependsOn: ['2'] }, { title: 'y' }])).toThrow('cannot depend on task 2')
  expect(() => team.addTasks([{ title: 'x', dependsOn: ['9'] }])).toThrow('does not exist')
  expect(() => team.addTasks([{ title: 'x', assignee: 'z' }])).toThrow('no member "z"')
  expect(team.getSnapshot().tasks).toEqual([])
  team.addTasks([{ title: 'x' }, { title: 'y', dependsOn: ['1'], assignee: 'b' }])
  expect(() => team.claim('2', 'b')).toThrow('has to wait for task 1')
  expect(() => team.claim('2', 'a')).toThrow('meant for "b"')
  expect(team.complete('1', 'a')).toMatchObject({ status: 'completed', owner: 'a' })
  expect(() => team.complete('2', 'a')).toThrow('meant for "b"')
  expect(() => team.addTasks(Array.from({ length: 60 }, () => ({ title: 'x' })))).toThrow('60 tasks at most')
})

test('finishing lets everyone go', async () => {
  const team = create('a', 'b')
  const waiting = Promise.all([team.waitForTask('a'), team.waitForTask('b')])
  expect(team.isStalled()).toBe(true)
  team.finish()
  expect(await waiting).toEqual([null, null])
  expect(await team.waitForTask('a')).toBeNull()
})
