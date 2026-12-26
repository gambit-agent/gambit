import { chmod, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { parseOptionalPositiveInteger } from '../config'
import { isProviderId } from '../lib/providers'
import { createSerialQueue } from '../lib/serial-queue'
import { isRecord } from './jsonl'
import { getUserGambitDirectory } from './user-data-paths'

export interface UserConfigProviderCredential {
  apiKey: string | null
  baseURL: string | null
  accessToken?: string | null
  refreshToken?: string | null
  expiresAt?: number | null
  accountId?: string | null
}

export interface UserConfig {
  maxDepth: number | null
  theme: string | null
  showThinking: boolean
  /** Whether the sidebar shows when there is room for it. */
  sidebar: boolean
  /** Whether the picture behind the start screen moves. */
  animations: boolean
  /** Whether replies end with what to do next. */
  nextSteps: boolean
  /** US dollars a conversation may cost before Gambit asks; null for no limit. */
  spendingLimit: number | null
  /** Model that writes compaction summaries; the conversation's own when null. */
  compactionModel: string | null
  providers: Record<string, UserConfigProviderCredential>
}

export function getUserConfigPath(): string {
  return path.join(getUserGambitDirectory(), 'config.json')
}

function emptyUserConfig(): UserConfig {
  return { maxDepth: null, theme: null, showThinking: false, sidebar: true, animations: true, nextSteps: true, spendingLimit: null, compactionModel: null, providers: {} }
}

function parseProviderCredential(value: unknown): UserConfigProviderCredential | null {
  if (!isRecord(value)) {
    return null
  }
  const apiKey = typeof value.apiKey === 'string' && value.apiKey.trim() ? value.apiKey.trim() : null
  const baseURL = typeof value.baseURL === 'string' && value.baseURL.trim() ? value.baseURL.trim() : null
  const accessToken = typeof value.accessToken === 'string' && value.accessToken.trim() ? value.accessToken.trim() : null
  const refreshToken = typeof value.refreshToken === 'string' && value.refreshToken.trim() ? value.refreshToken.trim() : null
  const accountId = typeof value.accountId === 'string' && value.accountId.trim() ? value.accountId.trim() : null
  const expiresAt = typeof value.expiresAt === 'number' && Number.isFinite(value.expiresAt)
    ? Math.max(0, Math.floor(value.expiresAt))
    : null
  if (!apiKey && !baseURL && !accessToken && !refreshToken) {
    return null
  }

  const credential: UserConfigProviderCredential = { apiKey, baseURL }
  if (accessToken) credential.accessToken = accessToken
  if (refreshToken) credential.refreshToken = refreshToken
  if (expiresAt) credential.expiresAt = expiresAt
  if (accountId) credential.accountId = accountId
  return credential
}

function parseProviders(value: unknown): Record<string, UserConfigProviderCredential> {
  if (!isRecord(value)) {
    return {}
  }
  const result: Record<string, UserConfigProviderCredential> = {}
  for (const [id, credential] of Object.entries(value)) {
    if (!isProviderId(id)) {
      continue
    }
    const parsed = parseProviderCredential(credential)
    if (parsed) {
      result[id] = parsed
    }
  }
  return result
}

function parseUserConfig(value: unknown): UserConfig {
  if (!isRecord(value)) {
    return emptyUserConfig()
  }

  const maxDepth = value.max_depth ?? value.maxDepth ?? value.maxDelegationDepth
  return {
    maxDepth: parseOptionalPositiveInteger(
      typeof maxDepth === 'string' || typeof maxDepth === 'number' ? maxDepth : null,
    ),
    theme: typeof value.theme === 'string' && value.theme.trim()
      ? value.theme.trim()
      : null,
    showThinking: (value.showThinking ?? value.show_thinking) === true,
    sidebar: value.sidebar !== false,
    animations: value.animations !== false,
    nextSteps: value.nextSteps !== false,
    spendingLimit: typeof value.spendingLimit === 'number' && value.spendingLimit > 0 ? value.spendingLimit : null,
    compactionModel: typeof value.compactionModel === 'string' && value.compactionModel.trim()
      ? value.compactionModel.trim()
      : null,
    providers: parseProviders(value.providers),
  }
}

async function readUserConfigRecord(configPath: string): Promise<Record<string, unknown>> {
  try {
    const parsed = await Bun.file(configPath, { type: 'application/json' }).json()
    return isRecord(parsed) ? parsed : {}
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return {}
    }
    if (error instanceof SyntaxError) {
      return {}
    }
    throw error
  }
}

export async function readUserConfig(configPath: string = getUserConfigPath()): Promise<UserConfig> {
  return parseUserConfig(await readUserConfigRecord(configPath))
}

/**
 * Config updates are lockless read-modify-write cycles on config.json, so two
 * concurrent updates (e.g. a token refresh racing a theme change) could drop
 * one another's fields. Serialize every mutation so each update sees the
 * previous one's result.
 */
const configWriteQueue = createSerialQueue()

function enqueueConfigUpdate<T>(update: () => Promise<T>): Promise<T> {
  return configWriteQueue.run(update)
}

export async function writeProviderCredential(
  providerId: string,
  credential: UserConfigProviderCredential,
  configPath: string = getUserConfigPath(),
): Promise<void> {
  return enqueueConfigUpdate(async () => {
    const current = await readUserConfigRecord(configPath)
    const providers = isRecord(current.providers) ? { ...current.providers } : {}
    const nextCredential: UserConfigProviderCredential = {
      apiKey: credential.apiKey?.trim() || null,
      baseURL: credential.baseURL?.trim() || null,
    }
    if (credential.accessToken?.trim()) nextCredential.accessToken = credential.accessToken.trim()
    if (credential.refreshToken?.trim()) nextCredential.refreshToken = credential.refreshToken.trim()
    if (typeof credential.expiresAt === 'number' && Number.isFinite(credential.expiresAt)) {
      nextCredential.expiresAt = Math.max(0, Math.floor(credential.expiresAt))
    }
    if (credential.accountId?.trim()) nextCredential.accountId = credential.accountId.trim()

    providers[providerId] = nextCredential
    const next = { ...current, providers }

    await writeUserConfigRecord(configPath, next)
  })
}

export async function removeProviderCredential(
  providerId: string,
  configPath: string = getUserConfigPath(),
): Promise<void> {
  return enqueueConfigUpdate(async () => {
    const current = await readUserConfigRecord(configPath)
    const providers = isRecord(current.providers) ? { ...current.providers } : {}
    delete providers[providerId]
    const next = { ...current, providers }

    await writeUserConfigRecord(configPath, next)
  })
}

export async function writeThemePreference(
  themeId: string,
  configPath: string = getUserConfigPath(),
): Promise<void> {
  return enqueueConfigUpdate(async () => {
    const current = await readUserConfigRecord(configPath)
    const next = {
      ...current,
      theme: themeId.trim() || null,
    }

    await writeUserConfigRecord(configPath, next)
  })
}

export async function writeSpendingLimit(spendingLimit: number | null, configPath: string = getUserConfigPath()): Promise<void> {
  return enqueueConfigUpdate(async () => {
    await writeUserConfigRecord(configPath, { ...await readUserConfigRecord(configPath), spendingLimit })
  })
}

export async function writeSidebarPreference(sidebar: boolean, configPath: string = getUserConfigPath()): Promise<void> {
  return enqueueConfigUpdate(async () => {
    await writeUserConfigRecord(configPath, { ...await readUserConfigRecord(configPath), sidebar })
  })
}

async function writeUserConfigRecord(configPath: string, record: Record<string, unknown>): Promise<void> {
  const { openRouterApiKey: _openRouterApiKey, ...next } = record
  await mkdir(path.dirname(configPath), { recursive: true })
  await writeFile(configPath, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 })
  await chmod(configPath, 0o600).catch(() => undefined)
}
