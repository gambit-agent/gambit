import { dlopen } from 'bun:ffi'

// MSYS can replace a short-lived intermediate process, breaking the parent
// chain used by taskkill /T. Job membership survives that transition.
function openKernel() {
  return dlopen('kernel32.dll', {
    CreateJobObjectW: { args: ['ptr', 'ptr'], returns: 'ptr' },
    OpenProcess: { args: ['u32', 'i32', 'u32'], returns: 'ptr' },
    AssignProcessToJobObject: { args: ['ptr', 'ptr'], returns: 'i32' },
    TerminateJobObject: { args: ['ptr', 'u32'], returns: 'i32' },
    CloseHandle: { args: ['ptr'], returns: 'i32' },
  }).symbols
}

let kernel: ReturnType<typeof openKernel> | undefined

export function trackWindowsJob(
  pid: number,
): { terminate(): boolean; close(): void } | null {
  try {
    const api = (kernel ??= openKernel())
    const processSetQuota = 0x0100
    const processTerminate = 0x0001
    const handle = api.OpenProcess(processSetQuota | processTerminate, 0, pid)
    if (!handle) return null
    try {
      const job = api.CreateJobObjectW(null, null)
      if (!job) return null
      if (!api.AssignProcessToJobObject(job, handle)) {
        api.CloseHandle(job)
        return null
      }
      return {
        terminate: () => Boolean(api.TerminateJobObject(job, 1)),
        close: () => {
          api.CloseHandle(job)
        },
      }
    } finally {
      api.CloseHandle(handle)
    }
  } catch {
    // Restricted hosts can disallow FFI or assigning a nested job.
    return null
  }
}
