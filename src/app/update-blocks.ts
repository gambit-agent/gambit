import { z } from 'zod'

/**
 * Most of a release is the Bun runtime, which rarely changes. A release is
 * therefore also published in blocks that are compressed one by one
 * (`gambit-<platform>.blocks`), with an index of what they contain
 * (`.blocks.json`), so that an update only fetches those it does not have.
 */

export type Bytes = Uint8Array<ArrayBuffer>

const BLOCK_SIZE = 1024 * 1024
/** Slow, but it only runs once per release. */
const COMPRESSION_LEVEL = 19

const blockIndexSchema = z.object({
  blockSize: z.number().int().positive(),
  /** Size of the whole binary. */
  size: z.number().int().nonnegative(),
  blocks: z.array(z.object({
    hash: z.string(),
    /** Size in the `.blocks` file, where they follow each other. */
    packed: z.number().int().positive(),
  })),
}).refine(({ size, blockSize, blocks }) => blocks.length === Math.ceil(size / blockSize), 'does not add up')

export type BlockIndex = z.infer<typeof blockIndexSchema>

export function parseBlockIndex(text: string): BlockIndex {
  return blockIndexSchema.parse(JSON.parse(text))
}

function hashBlock(block: Bytes): string {
  return new Bun.CryptoHasher('sha256').update(block).digest('hex').slice(0, 32)
}

function splitBlocks(binary: Bytes, blockSize: number): Bytes[] {
  return Array.from({ length: Math.ceil(binary.byteLength / blockSize) }, (_, index) =>
    binary.subarray(index * blockSize, (index + 1) * blockSize))
}

export async function packBlocks(binary: Bytes, level = COMPRESSION_LEVEL): Promise<{ index: BlockIndex; packed: Bytes }> {
  const blocks = splitBlocks(binary, BLOCK_SIZE)
  const packed = await Promise.all(blocks.map((block) => Bun.zstdCompress(block, { level })))
  return {
    index: {
      blockSize: BLOCK_SIZE,
      size: binary.byteLength,
      blocks: blocks.map((block, at) => ({ hash: hashBlock(block), packed: packed[at]!.byteLength })),
    },
    packed: new Uint8Array(Buffer.concat(packed)),
  }
}

/** Part of the `.blocks` file that has to be fetched, with the blocks in it. */
export interface MissingRun {
  start: number
  length: number
  blocks: number[]
}

export interface UpdatePlan {
  index: BlockIndex
  /** The new binary, with everything that was found in the old one. */
  binary: Bytes
  runs: MissingRun[]
  downloadBytes: number
}

/** Take over what the installed binaries already have. */
export function planUpdate(index: BlockIndex, installed: readonly Bytes[]): UpdatePlan {
  const known = new Map(installed.flatMap((binary) =>
    splitBlocks(binary, index.blockSize).map((block) => [hashBlock(block), block] as const)))
  const binary = new Uint8Array(index.size)
  const runs: MissingRun[] = []
  let offset = 0
  index.blocks.forEach(({ hash, packed }, at) => {
    const block = known.get(hash)
    const last = runs.at(-1)
    if (block) {
      binary.set(block, at * index.blockSize)
    } else if (last && last.start + last.length === offset) {
      last.length += packed
      last.blocks.push(at)
    } else {
      runs.push({ start: offset, length: packed, blocks: [at] })
    }
    offset += packed
  })
  return { index, binary, runs, downloadBytes: runs.reduce((sum, { length }) => sum + length, 0) }
}

export async function applyRun({ index, binary }: UpdatePlan, run: MissingRun, data: Bytes): Promise<void> {
  let offset = 0
  await Promise.all(run.blocks.map(async (at) => {
    const { packed } = index.blocks[at]!
    const block = data.subarray(offset, offset += packed)
    binary.set(await Bun.zstdDecompress(block), at * index.blockSize)
  }))
}
