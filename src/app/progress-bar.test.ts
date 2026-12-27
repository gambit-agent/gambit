import { expect, test } from 'bun:test'

import { ProgressBar } from './progress-bar'

function draw(columns: number, isTTY = true) {
  let time = 0
  let text = ''
  const bar = new ProgressBar(8_500_000, { isTTY, columns, write: (chunk: string) => { text += chunk } }, () => time)
  return {
    bar,
    at: (ms: number, received: number) => { time = ms; bar.update(received) },
    lines: () => text.split('\r\x1b[K').slice(1),
  }
}

test('shows the share, size, speed and time left', () => {
  const { at, lines } = draw(100)
  at(1_000, 1_700_000)
  expect(lines()).toEqual([
    '░'.repeat(30) + '   0%  0.0 of 8.5 MB',
    '█'.repeat(6) + '░'.repeat(24) + '  20%  1.7 of 8.5 MB  1.7 MB/s  4 s left',
  ])
  at(5_000, 8_500_000)
  expect(lines().at(-1)).toBe('█'.repeat(30) + ' 100%  8.5 of 8.5 MB  1.7 MB/s')
})

test('fits into narrow terminals, and is not drawn for every chunk', () => {
  const { at, lines } = draw(40)
  for (let ms = 1; ms <= 1_000; ms += 1) at(ms, ms * 1_000)
  expect(lines().length).toBeLessThanOrEqual(11)
  for (const line of lines()) expect(line.length).toBeLessThan(40)
})

test('says "min" for slow connections, and nothing when it is not a terminal', () => {
  const { at, lines } = draw(100)
  at(1_000, 100_000)
  expect(lines().at(-1)).toContain('0.1 MB/s  1 min 24 s left')
  const file = draw(100, false)
  file.at(1_000, 100_000)
  file.bar.end()
  expect(file.lines()).toEqual([])
})
