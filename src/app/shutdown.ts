/**
 * Work to finish before the process exits. The entry point owns exiting but
 * loads the app lazily, so the app registers here instead of being imported.
 */
type ShutdownTask = () => Promise<unknown>

const tasks = new Set<ShutdownTask>()

export function onShutdown(task: ShutdownTask): () => void {
  tasks.add(task)
  return () => tasks.delete(task)
}

/** Run every task at once, and stop waiting after `timeoutMs`: quitting must always work. */
export async function runShutdownTasks(timeoutMs: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([
    Promise.allSettled([...tasks].map(async (task) => task())),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs)
    }),
  ])
  clearTimeout(timer)
}
