import { parseLaunchOptions } from './launch-options'
import { output, type OutputWriter } from './output'
import { installRuntimeWarningGuard } from './runtime-warnings'
import { appVersion } from './version'
import { cleanupAllMCPClients } from '../tools/mcp'
import type { WorkspaceTrustAnswer } from '../ui/WorkspaceTrustPrompt'

export interface RunCliOptions {
  destroyRendererOnShutdown?: boolean
  announceShutdown?: boolean
  getSignalExitCode?: (signal: NodeJS.Signals) => number
  out?: OutputWriter
}

export async function runCli(options: RunCliOptions = {}): Promise<void> {
  const out = options.out ?? output
  const rawArgs = Bun.argv.slice(2)

  if (rawArgs[0] === 'install') {
    const { runInstall } = await import('./install')
    const exitCode = await runInstall(rawArgs.slice(1), out)
    process.exit(exitCode)
  }

  if (rawArgs[0] === 'update') {
    const { runUpdate } = await import('./update')
    const exitCode = await runUpdate(rawArgs.slice(1), out)
    process.exit(exitCode)
  }

  if (rawArgs[0] === 'acp') {
    if (rawArgs.slice(1).some((arg) => arg === '--help' || arg === '-h')) {
      const { printAcpHelp } = await import('./help')
      printAcpHelp()
      return
    }
    if (rawArgs.length > 1) {
      out.error(`Unknown ACP option: ${rawArgs[1]}`)
      process.exitCode = 1
      return
    }
    const { runAcpAgent } = await import('../acp/agent-server')
    await runAcpAgent()
    return
  }

  if (rawArgs.includes('--version') || rawArgs.includes('-V')) {
    out.info(`gambit ${appVersion}`)
    process.exit(0)
  }

  if (rawArgs.includes('--help') || rawArgs.includes('-h')) {
    const { printHelp } = await import('./help')
    printHelp()
    process.exit(0)
  }

  const launchOptions = parseLaunchOptions(rawArgs)

  if (launchOptions.agent !== undefined) {
    // Fail here, on the plain terminal, rather than after taking over the screen.
    const { resolveSessionAgent } = await import('../agents/session-agent')
    try {
      await resolveSessionAgent(launchOptions.agent)
    } catch (error) {
      out.error(error instanceof Error ? error.message : String(error))
      process.exit(1)
    }
  }

  if (launchOptions.headless) {
    const { runHeadless } = await import('./headless-runner')
    const exitCode = await runHeadless({
      headless: launchOptions.headless,
      sessionMode: launchOptions.mode,
      resumeConversationId: launchOptions.conversationId,
      agent: launchOptions.agent,
    })
    process.exit(exitCode)
  }

  // Installed before the dynamic imports below so warnings emitted while
  // bootstrapping the app (and any that fire before the renderer exists) are
  // captured instead of printed over the TUI. See runtime-warnings.ts.
  const disposeRuntimeWarnings = installRuntimeWarningGuard()
  process.once('exit', disposeRuntimeWarnings)

  const { createCliRenderer } = await import('@opentui/core')
  const { createRoot } = await import('@opentui/react')

  let renderer: Awaited<ReturnType<typeof createCliRenderer>> | null = null
  let shutdownRequested = false

  const shutdown = async (signal: NodeJS.Signals) => {
    if (shutdownRequested) return
    shutdownRequested = true

    if (options.announceShutdown) {
      out.info(`\nShutting down gracefully (${signal})...`)
    }

    if (options.destroyRendererOnShutdown) {
      try {
        renderer?.destroy()
      } catch {
        // ignore renderer teardown errors
      }
    }

    try {
      await Promise.race([
        cleanupAllMCPClients(),
        new Promise((resolve) => setTimeout(resolve, 2000)),
      ])
    } catch (error) {
      out.error('Error during shutdown:', error)
    }

    disposeRuntimeWarnings()
    process.exit(options.getSignalExitCode?.(signal) ?? 0)
  }

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      void shutdown(signal)
    })
  }

  try {
    // Importing App bootstraps the runtime, which runs project plugins, so the
    // folder has to be trusted (or not) first.
    const { config, trust, WorkspaceTrustPrompt } = await loadTrustModules()
    const root = config.workspaceRoot
    if (await trust.isWorkspaceTrusted(root)) {
      const { App } = await import('../App')
      renderer = await createCliRenderer()
      createRoot(renderer).render(<App />)
      return
    }

    const plugins = await trust.listProjectPlugins(root)
    renderer = await createCliRenderer()
    const reactRoot = createRoot(renderer)
    const answer = await new Promise<WorkspaceTrustAnswer>((resolve) => {
      reactRoot.render(<WorkspaceTrustPrompt root={root} plugins={plugins} onAnswer={resolve} />)
    })
    if (answer === 'exit') {
      // Restore the terminal even where shutdown leaves the renderer alone.
      renderer.destroy()
      await shutdown('SIGINT')
      return
    }
    if (answer === 'trust') await trust.trustWorkspace(root)
    const { App } = await import('../App')
    reactRoot.render(<App />)
  } catch (error) {
    try {
      renderer?.destroy()
    } catch {
      // The startup error below is the one worth reporting.
    }
    out.error('Failed to start Gambit:', error)
    disposeRuntimeWarnings()
    process.exitCode = 1
  }
}

/** Loaded on demand so `gambit --version` and `-p` do not pay for the UI. */
async function loadTrustModules() {
  const [config, trust, { WorkspaceTrustPrompt }] = await Promise.all([
    import('../config'),
    import('../permissions/workspace-trust'),
    import('../ui/WorkspaceTrustPrompt'),
  ])
  return { config, trust, WorkspaceTrustPrompt }
}
