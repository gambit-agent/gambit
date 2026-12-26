import { createObservableStore } from '../lib/observable-store'

/**
 * A team of agents: who is in it, what there is to do, and who gets what next.
 * It knows nothing about how agents run. See `TeamRunner` for that.
 */

export type TeamTaskStatus = 'pending' | 'in_progress' | 'completed'

export interface TeamTask {
  id: string
  title: string
  description?: string
  status: TeamTaskStatus
  /** Tasks that have to be completed first. */
  dependsOn: readonly string[]
  /** The only member that may do it. */
  assignee?: string
  /** Who is doing it, or has done it. */
  owner?: string
  /** What came out of it, for the others. */
  result?: string
  /** Why members gave it back. */
  notes: readonly string[]
}

export interface NewTeamTask {
  title: string
  description?: string
  dependsOn?: readonly string[]
  assignee?: string
}

/** `waiting` has nothing to do, but goes on when a message or a task arrives. */
export type TeamMemberState = 'working' | 'waiting' | 'ended'

export interface TeamMember {
  name: string
  role: string
  /** What it is there for, in short. */
  part: string
  state: TeamMemberState
}

export interface TeamSnapshot {
  name: string
  members: readonly TeamMember[]
  tasks: readonly TeamTask[]
  isOver: boolean
}

export const MAX_TEAM_TASKS = 60
/** The conversation that started the team. */
export const LEAD = 'lead'

const RESULT_CHARS = 1_500

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}… [shortened]`
}

export class Team {
  private readonly store
  /** Members that gave a task back, by task: they do not get it again. */
  private readonly refusals = new Map<string, Set<string>>()
  private readonly waiters = new Map<string, (task: TeamTask | null) => void>()

  constructor(readonly name: string, members: ReadonlyArray<Pick<TeamMember, 'name' | 'role' | 'part'>>) {
    const names = members.map((member) => member.name)
    const duplicate = names.find((entry, index) => names.indexOf(entry) !== index)
    if (duplicate) throw new Error(`Two members are called "${duplicate}". Give each its own name.`)
    if (names.includes(LEAD)) throw new Error(`"${LEAD}" is you. Give the member another name.`)
    this.store = createObservableStore<TeamSnapshot>({
      name, tasks: [], isOver: false, members: members.map((member) => ({ ...member, state: 'working' as const })),
    })
  }

  getSnapshot = (): TeamSnapshot => this.store.getSnapshot()

  subscribe = (listener: () => void): (() => void) => this.store.subscribe(listener)

  getTask(id: string): TeamTask {
    const task = this.getSnapshot().tasks.find((candidate) => candidate.id === id.replace(/^#/, ''))
    if (!task) throw new Error(`There is no task ${id}.`)
    return task
  }

  getMember(name: string): TeamMember {
    const { members } = this.getSnapshot()
    const member = members.find((candidate) => candidate.name === name)
    if (!member) throw new Error(`There is no member "${name}". Members: ${members.map((other) => other.name).join(', ')}`)
    return member
  }

  addTasks(tasks: readonly NewTeamTask[]): TeamTask[] {
    const { tasks: existing } = this.getSnapshot()
    if (existing.length + tasks.length > MAX_TEAM_TASKS) throw new Error(`A team can have ${MAX_TEAM_TASKS} tasks at most.`)
    const added = tasks.map((task, index): TeamTask => {
      if (task.assignee) this.getMember(task.assignee)
      return {
        id: String(existing.length + index + 1),
        title: task.title.trim(),
        description: task.description?.trim() || undefined,
        status: 'pending',
        dependsOn: [...new Set((task.dependsOn ?? []).map((id) => id.replace(/^#/, '')))],
        assignee: task.assignee,
        notes: [],
      }
    })
    const known = new Set([...existing, ...added].map(({ id }) => id))
    for (const { id, title, dependsOn } of added) {
      const missing = dependsOn.find((other) => !known.has(other))
      if (missing) throw new Error(`"${title}" depends on task ${missing}, which does not exist.`)
      // New tasks can only depend on each other in the order they are given in, so there are no circles.
      const later = dependsOn.find((other) => Number(other) >= Number(id))
      if (later) throw new Error(`"${title}" is task ${id} and cannot depend on task ${later}. List a task after those it needs.`)
    }
    this.store.setState((state) => ({ ...state, tasks: [...state.tasks, ...added] }))
    this.wakeWaiting()
    return added
  }

  isReady({ status, dependsOn }: TeamTask): boolean {
    return status === 'pending' && dependsOn.every((id) => this.getTask(id).status === 'completed')
  }

  private canDo(task: TeamTask, member: string): boolean {
    return this.isReady(task) && (!task.assignee || task.assignee === member) && !this.refusals.get(task.id)?.has(member)
  }

  /** Give a member its next task: its own first, then whatever is free. */
  claimNext(member: string): TeamTask | null {
    const { tasks } = this.getSnapshot()
    const next = tasks.find((task) => task.assignee === member && this.canDo(task, member)) ?? tasks.find((task) => this.canDo(task, member))
    return next ? this.update(next.id, { status: 'in_progress', owner: member }) : null
  }

  private assertCanClaim(task: TeamTask, member: string): void {
    if (task.status === 'completed') throw new Error(`Task ${task.id} is already completed.`)
    if (task.owner === member) return
    if (task.owner) throw new Error(`"${task.owner}" is working on task ${task.id}.`)
    if (task.assignee && task.assignee !== member) throw new Error(`Task ${task.id} is meant for "${task.assignee}".`)
    const open = task.dependsOn.filter((other) => this.getTask(other).status !== 'completed')
    if (open.length > 0) throw new Error(`Task ${task.id} has to wait for ${open.map((other) => `task ${other}`).join(' and ')}.`)
  }

  claim(id: string, member: string): TeamTask {
    const task = this.getTask(id)
    if (task.owner === member && task.status !== 'completed') return task
    this.assertCanClaim(task, member)
    return this.update(task.id, { status: 'in_progress', owner: member })
  }

  /** What a member still has in hand. */
  getHeldTasks(member: string): TeamTask[] {
    return this.getSnapshot().tasks.filter(({ status, owner }) => status === 'in_progress' && owner === member)
  }

  /** The conversation can complete any task, a member only its own or one it could claim now. */
  assertCanFinish(id: string, by: string): TeamTask {
    const task = this.getTask(id)
    if (task.status === 'completed') throw new Error(`Task ${task.id} is already completed.`)
    if (by === LEAD || task.owner === by) return task
    if (task.owner) throw new Error(`"${task.owner}" is working on task ${task.id}, not you.`)
    // Completing a free task it could claim now claims and finishes it.
    this.assertCanClaim(task, by)
    return task
  }

  complete(id: string, by: string, result?: string): TeamTask {
    const task = this.assertCanFinish(id, by)
    const completed = this.update(task.id, { status: 'completed', owner: task.owner ?? by, result: result?.trim() || undefined })
    this.wakeWaiting()
    return completed
  }

  /** Take a task to complete it: a free one is claimed before the completion is checked. */
  claimForCompletion(id: string, by: string): TeamTask {
    const task = this.assertCanFinish(id, by)
    // The lead is no member: a task it held would be lost if a hook refuses.
    return task.owner || by === LEAD ? task : this.update(task.id, { status: 'in_progress', owner: by })
  }

  /** Give a task back, for someone else to do. Only its owner or the lead may. */
  release(id: string, by: string, reason: string): TeamTask {
    const task = this.getTask(id)
    if (task.status === 'completed') throw new Error(`Task ${task.id} is already completed.`)
    if (by !== LEAD && task.owner !== by) {
      throw new Error(task.owner
        ? `"${task.owner}" is working on task ${task.id}, not you.`
        : `Task ${task.id} is not yours to give back.`)
    }
    const from = task.owner ?? by
    if (task.owner) this.refusals.set(task.id, new Set([...(this.refusals.get(task.id) ?? []), task.owner]))
    // Kept for the one who gave it back, nobody could ever do it.
    const released = this.update(task.id, { status: 'pending', owner: undefined, assignee: undefined, notes: [...task.notes, `${from}: ${reason}`] })
    this.wakeWaiting()
    return released
  }

  private update(id: string, change: Partial<TeamTask>): TeamTask {
    const task = { ...this.getTask(id), ...change }
    this.store.setState((state) => ({ ...state, tasks: state.tasks.map((other) => (other.id === id ? task : other)) }))
    return task
  }

  private setMemberState(name: string, state: TeamMemberState): void {
    if (this.getMember(name).state === state) return
    this.store.setState((snapshot) => ({ ...snapshot, members: snapshot.members.map((member) => (member.name === name ? { ...member, state } : member)) }))
  }

  /** Resolves with a member's next task, or null when it should look at its messages or stop. */
  waitForTask(member: string): Promise<TeamTask | null> {
    if (this.getSnapshot().isOver) return Promise.resolve(null)
    // Someone who still holds a task is waiting for an answer, not for more work.
    const next = this.getHeldTasks(member).length > 0 ? null : this.claimNext(member)
    if (next) return Promise.resolve(next)
    const { promise, resolve } = Promise.withResolvers<TeamTask | null>()
    // Before anyone hears that it is waiting, since they may wake it at once.
    this.waiters.set(member, resolve)
    this.setMemberState(member, 'waiting')
    return promise
  }

  /** A message has arrived for a member, which counts as working from this moment. */
  wake(member: string, task: TeamTask | null = null): void {
    const resolve = this.waiters.get(member)
    if (!resolve) return
    this.waiters.delete(member)
    this.setMemberState(member, 'working')
    resolve(task)
  }

  private wakeWaiting(): void {
    for (const member of [...this.waiters.keys()]) {
      if (this.getHeldTasks(member).length > 0) continue
      const task = this.claimNext(member)
      if (task) this.wake(member, task)
    }
  }

  /** A member is gone. What it was doing is free again. */
  endMember(name: string, reason: string): void {
    this.waiters.delete(name)
    this.setMemberState(name, 'ended')
    if (this.getSnapshot().isOver) return
    for (const task of this.getHeldTasks(name)) this.release(task.id, name, reason)
  }

  /** Whether anything can still happen without someone outside the team. */
  isStalled(): boolean {
    return this.getSnapshot().members.every(({ state }) => state !== 'working')
  }

  /** Let everyone stop. */
  finish(): void {
    if (this.getSnapshot().isOver) return
    this.store.setState((state) => ({ ...state, isOver: true }))
    const waiting = [...this.waiters.values()]
    this.waiters.clear()
    for (const resolve of waiting) resolve(null)
  }
}

export function countCompleted(tasks: readonly TeamTask[]): number {
  return tasks.filter(({ status }) => status === 'completed').length
}

const MARKS: Record<TeamTaskStatus, string> = { completed: '[x]', in_progress: '[~]', pending: '[ ]' }

/** One task in a list. */
export function formatTeamTask(task: TeamTask, options: { withResult?: boolean } = {}): string {
  const about = [
    task.owner ? task.owner : task.assignee && `for ${task.assignee}`,
    task.status !== 'completed' && task.dependsOn.length > 0 && `after ${task.dependsOn.map((id) => `#${id}`).join(', ')}`,
  ].filter(Boolean).join(', ')
  return [
    `${MARKS[task.status]} #${task.id} ${task.title}${about ? ` (${about})` : ''}`,
    ...(options.withResult && task.result ? [`  Result: ${clip(task.result, RESULT_CHARS).replaceAll('\n', '\n  ')}`] : []),
    ...(task.status === 'completed' ? [] : task.notes.map((note) => `  Given back by ${note}`)),
  ].join('\n')
}

/** Everything a member needs to start on a task, including what it builds on. */
export function describeAssignment(team: Team, task: TeamTask): string {
  const earlier = task.dependsOn.map((id) => team.getTask(id)).filter(({ result }) => result)
  return [
    `Task #${task.id}: ${task.title}`,
    task.description,
    ...task.notes.map((note) => `Given back earlier by ${note}`),
    ...earlier.map((other) => `Result of task #${other.id}, "${other.title}":\n${clip(other.result!, RESULT_CHARS)}`),
  ].filter(Boolean).join('\n\n')
}

export function describeTeam({ name, members, tasks }: TeamSnapshot): string {
  return [
    `Team "${name}": ${countCompleted(tasks)} of ${tasks.length} tasks completed.`,
    `Members: ${members.map((member) => `${member.name} (${member.role}, ${member.state})`).join(', ')}`,
    ...tasks.map((task) => formatTeamTask(task)),
  ].join('\n')
}
