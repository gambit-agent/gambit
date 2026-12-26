import { reportWarning } from '../lib/diagnostics'
import { loadSkillInstructions } from '../lib/skills'
import type { AgentDefinition } from './agent-types'

/** The definition's instructions, its skills, and how long it may run. */
export async function buildAgentInstructions(definition: AgentDefinition): Promise<string> {
  const skills = await loadSkillInstructions(definition.skills ?? [])
  if (skills.missing.length > 0) {
    reportWarning(`Agent "${definition.id}" lists skills that are not installed: ${skills.missing.join(', ')}`)
  }
  return [
    definition.systemPromptAddendum,
    skills.content,
    definition.maxTurns
      && `You are stopped after ${definition.maxTurns} model turns. A turn can hold several tool calls. Write your final answer before then.`,
  ].filter(Boolean).join('\n\n')
}
