import { AppShell } from './app/AppShell'
import { bootstrapAppRuntime } from './app/bootstrap'
import { parseLaunchOptions } from './app/launch-options'
import { DEFAULT_INTERACTIVE_PERMISSION_MODE } from './permissions/permission-rules'

const launchOptions = parseLaunchOptions(Bun.argv.slice(2))
const runtime = await bootstrapAppRuntime({
  deferConversationInitialization: launchOptions.mode !== 'new',
})
runtime.permissionEngine.setMode(DEFAULT_INTERACTIVE_PERMISSION_MODE)

export function App() {
  return <AppShell runtime={runtime} launchOptions={launchOptions} />
}
