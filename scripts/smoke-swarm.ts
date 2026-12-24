import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

// Stand in for a local OpenAI-compatible provider. Exercise the actual binary,
// provider adapter, tool filtering, child streams and coordinator handoff.
const binary = path.resolve(
  process.platform === 'win32' ? 'gambit.exe' : 'gambit',
)
const root = await mkdtemp(path.join(tmpdir(), 'gambit-swarm-'))
const children: string[][] = []
let synthesis = ''
let composed = false
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    const body = (await request.json()) as {
      messages: { role: string; content: string }[]
      tools: { function: { name: string } }[]
    }
    const names = body.tools.map((tool) => tool.function.name)
    const coordinator = names.includes('runAgents')
    const results = body.messages.filter((message) => message.role === 'tool')
    if (coordinator) synthesis = JSON.stringify(results)
    else children.push(names)
    const compose = coordinator && results.length === 1
    if (coordinator && results.length === 2)
      composed = synthesis.includes('fixture content')
    const text = coordinator
      ? 'synthesis complete'
      : 'evidence-' + children.length
    const call = {
      id: 'fixture-call',
      index: 0,
      type: 'function',
      function: {
        name: 'workflow',
        arguments: JSON.stringify({
          script:
            "export const meta = {name:'verify', description:'verify evidence'}\nreturn await callTool('read', {path:'fixture.txt'})",
        }),
      },
    }
    const chunks = [
      {
        delta: compose
          ? { role: 'assistant', tool_calls: [call] }
          : { role: 'assistant', content: text },
        finish_reason: null,
      },
      { delta: {}, finish_reason: compose ? 'tool_calls' : 'stop' },
    ].map(
      (choice) =>
        'data: ' +
        JSON.stringify({ choices: [{ index: 0, ...choice }] }) +
        '\n\n',
    )
    return new Response(chunks.join('') + 'data: [DONE]\n\n', {
      headers: { 'content-type': 'text/event-stream' },
    })
  },
})
try {
  await writeFile(path.join(root, 'fixture.txt'), 'fixture content')
  const child = Bun.spawn(
    [
      binary,
      '-p',
      '/swarm inspect the parser',
      '--output-format',
      'json',
      '--allowed-tools',
      'runAgents,read,grep,write,workflow',
    ],
    {
      cwd: root,
      env: {
        ...process.env,
        WORKSPACE_ROOT: root,
        GAMBIT_DATA_HOME: path.join(root, 'data'),
        GAMBIT_MODEL: 'lmstudio:fixture',
        LMSTUDIO_BASE_URL: 'http://127.0.0.1:' + server.port + '/v1',
      },
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 20_000,
    },
  )
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ])
  assert.equal(code, 0, stderr || stdout)
  assert.equal(JSON.parse(stdout).result, 'synthesis complete')
  assert.equal(children.length, 3)
  for (const tools of children) assert.deepEqual(tools.sort(), ['grep', 'read'])
  for (const n of [1, 2, 3])
    assert.ok(
      synthesis.includes('evidence-' + n),
      'missing explorer result ' + n,
    )
  assert.ok(composed, 'missing programmatic tool result')
  console.log('smoke: three scoped explorers, a workflow read and synthesis')
} finally {
  server.stop(true)
  await rm(root, { recursive: true, force: true, maxRetries: 3 })
}
