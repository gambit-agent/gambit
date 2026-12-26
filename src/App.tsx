import { AppShell } from './app/AppShell'
import { bootstrapAppRuntime } from './app/bootstrap'
import { parseLaunchOptions } from './app/launch-options'
import { onShutdown } from './app/shutdown'
import { askAtSpendingLimit } from './app/spending-limit'
import { DEFAULT_INTERACTIVE_PERMISSION_MODE } from './permissions/permission-rules'

const launchOptions = parseLaunchOptions(Bun.argv.slice(2))
const runtime = await bootstrapAppRuntime({
  deferConversationInitialization: launchOptions.mode !== 'new',
  agent: launchOptions.agent,
})
runtime.permissionEngine.setMode(runtime.workspaceTrusted ? DEFAULT_INTERACTIVE_PERMISSION_MODE : 'Normal')

runtime.usage.onLimit = askAtSpendingLimit(runtime)

onShutdown(async () => {
  await Promise.all([runtime.taskRuntime.stopAll(), runtime.conversationRunner.waitForTurn()])
  await runtime.usage.flush()
})

export function App() {
  return <AppShell runtime={runtime} launchOptions={launchOptions} />
}
