import type { SlashCommandDefinition } from '../lib/slashCommands'
import type { SkillDefinition } from '../lib/skills'
import { builtInSlashCommands } from './slash-completions'

const composerShortcuts = [
  ['!<command>', 'Run a shell command.'],
  ['# <memory entry>', 'Save a memory entry.'],
  ['@template [args]', 'Run a prompt template.'],
  ['@agent <task>', 'Delegate to an agent by name, anywhere in a message. /agents lists them.'],
] as const

function formatCustomCommand(command: SlashCommandDefinition): string {
  const scopeLabel = command.namespace ? `${command.scope}:${command.namespace}` : command.scope
  const argumentHint = command.argumentHint ? ` ${command.argumentHint}` : ''
  const description = command.description ? ` - ${command.description}` : ''
  const localOnly = command.disableModelInvocation ? ' (user-only)' : ''
  return `- /${command.id}${argumentHint}${description} [${scopeLabel}]${localOnly}`
}

function formatSkill(skill: SkillDefinition): string {
  return `- /skill ${skill.name} - ${skill.description} [${skill.scope}]`
}

export function formatInteractiveHelp(
  commands: SlashCommandDefinition[],
  promptTemplateDescription = '',
  skills: SkillDefinition[] = [],
): string {
  const customCommands = commands.map(formatCustomCommand)
  const customSection =
    customCommands.length > 0
      ? customCommands.join('\n')
      : '- No project or user slash commands found.'
  const skillCommands = skills.map(formatSkill)
  const skillSection =
    skillCommands.length > 0
      ? skillCommands.join('\n')
      : '- No project or user skills found.'
  const promptTemplateSection = promptTemplateDescription.trim()
    ? [
        '',
        'Prompt templates:',
        promptTemplateDescription,
      ]
    : []
  const customNames = new Set(commands.map((command) => command.id))

  return [
    'Available commands',
    '',
    'Tab or right-arrow accepts a suggested next prompt, or toggles thinking traces when none is shown. Ctrl+O expands tool calls.',
    'Ctrl+B opens Activity; press Enter on an agent, goal, or swarm to zoom in, Ctrl+B to switch sessions, and Esc to return to Main.',
    '',
    'Built-ins:',
    ...builtInSlashCommands
      .filter(({ name }) => !customNames.has(name))
      .map(({ name, argumentHint, description }) =>
        `- /${name}${argumentHint ? ` ${argumentHint}` : ''} - ${description}`),
    ...composerShortcuts.map(([command, description]) => `- ${command} - ${description}`),
    '',
    'Custom slash commands:',
    customSection,
    '',
    'Skills:',
    skillSection,
    ...promptTemplateSection,
  ].join('\n')
}

export function formatUnknownSlashCommandMessage(
  name: string,
  commands: SlashCommandDefinition[],
): string {
  const normalizedName = name.replace(/^\//, '').trim()
  const customNames = commands.map((command) => `/${command.id}`)
  const suggestions = [...builtInSlashCommands.map((command) => `/${command.name}`), ...customNames]
  const uniqueSuggestions = [...new Set(suggestions)].slice(0, 12)

  return [
    `Unknown slash command: /${normalizedName || '<empty>'}`,
    '',
    `Type /help to see all commands. Available: ${uniqueSuggestions.join(', ')}`,
  ].join('\n')
}
