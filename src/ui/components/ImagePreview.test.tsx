import { expect, test } from 'bun:test'
import { crc32, deflateSync } from 'node:zlib'
import { testRender } from '@opentui/react/test-utils'
import { act } from 'react'

import { createImageAttachment } from '../../lib/image-attachments'
import { describeImage, fitImage, ImagePreview } from './ImagePreview'

function createWhitePng(width: number, height: number): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const [length, checksum] = [Buffer.alloc(4), Buffer.alloc(4)]
    length.writeUInt32BE(data.length)
    checksum.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, checksum])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2], 8)
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 255)])
  return new Uint8Array(Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]))
}

test('keeps the proportions, with cells twice as high as wide', () => {
  expect(fitImage({ width: 1200, height: 600 }, 40, 20)).toEqual({ width: 40, height: 10 })
  expect(fitImage({ width: 600, height: 1200 }, 40, 10)).toEqual({ width: 10, height: 10 })
  expect(fitImage({ width: 5000, height: 1 }, 40, 10)).toEqual({ width: 40, height: 1 })
})

test('draws an image and describes one that cannot be drawn', async () => {
  const image = createImageAttachment(createWhitePng(64, 32), { name: 'white.png' })
  expect(describeImage(image)).toStartWith('64×32 · ')
  const broken = createImageAttachment(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]))
  expect(describeImage(broken)).toBe('1 KB')

  const setup = await testRender(
    <box flexDirection="column">
      <ImagePreview image={image} maxWidth={20} maxHeight={5} />
      <ImagePreview image={broken} maxWidth={20} maxHeight={5} />
    </box>,
    { width: 40, height: 10 },
  )
  await act(async () => {
    await Bun.sleep(150)
  })
  await act(async () => {
    await setup.renderOnce()
  })
  const { lines } = setup.captureSpans()
  // White cells, 20 wide and 5 high.
  const isWhite = (line: (typeof lines)[number] | undefined) => line?.spans.some(({ bg, width }) => width >= 20 && bg.a > 0 && bg.r > 0.9 && bg.g > 0.9) ?? false
  expect([isWhite(lines[0]), isWhite(lines[4]), isWhite(lines[6])]).toEqual([true, true, false])
  expect(setup.captureCharFrame()).toContain('No preview for this format')
  await act(async () => {
    setup.renderer.destroy()
  })
})
