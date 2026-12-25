export const MEMORY_TYPES = ['user', 'feedback', 'project', 'reference'] as const

export type MemoryType = (typeof MEMORY_TYPES)[number]

/**
 * `user` and `feedback` describe the person and how they want work done, so
 * they apply everywhere. `project` and `reference` only make sense where they
 * were learned.
 */
export function isGlobalMemoryType(type: MemoryType): boolean {
  return type === 'user' || type === 'feedback'
}

export interface MemoryFrontmatter {
  name: string
  description: string
  type: MemoryType
  updated: string
  /** Project root this memory belongs to; absent when it applies everywhere. */
  project?: string
}

export interface MemoryRecord extends MemoryFrontmatter {
  filePath: string
  content: string
}

export interface CreateMemoryInput {
  name: string
  description: string
  type: MemoryType
  content: string
}
