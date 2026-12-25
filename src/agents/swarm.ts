import { expandFileMentions } from '../repl/file-mentions'

const assignments = [
  [
    'Trace behavior',
    'Trace the relevant execution paths, data flow, and likely root causes.',
  ],
  [
    'Assess changes',
    'Identify the smallest complete solution, affected interfaces, and compatibility risks.',
  ],
  [
    'Plan verification',
    'Find relevant tests, reproduction steps, edge cases, and concrete verification commands.',
  ],
] as const

export async function prepareSwarmInput(argument: string) {
  const issue = argument.trim()
  if (!issue || /^(help|\?)$/i.test(issue)) {
    return {
      kind: 'local' as const,
      output:
        'Usage: /swarm <issue>\nThree read-only explorers investigate in parallel. The main agent integrates their findings, implements requested changes, and verifies the result. Open Ctrl+B for progress.',
    }
  }
  const { content } = await expandFileMentions(issue)
  return {
    kind: 'run' as const,
    prompt: content,
    swarm: true,
    sessionRun: { kind: 'swarm' as const, title: issue },
  }
}

export function buildSwarmBatch(issue: string) {
  return {
    agents: assignments.map(([description, focus]) => ({
      role: 'explorer' as const,
      description,
      prompt: [
        focus,
        'Read only. Cite specific files and evidence. Return concise findings to the coordinating agent. Flag uncertainty.',
        issue,
      ].join('\n\n'),
    })),
  }
}
