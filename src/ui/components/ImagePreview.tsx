import { imageInfo, type ImageRenderable, MouseButton, NativeImage } from '@opentui/core'
import { useEffect, useMemo, useRef, useState } from 'react'

import type { ImageAttachment } from '../../lib/image-attachments'
import { theme } from '../theme'

/** A terminal cell is about twice as high as it is wide. */
const CELL_RATIO = 2

interface DecodedImage {
  bytes: Uint8Array
  /** Null when the terminal cannot draw this format. */
  size: { width: number; height: number } | null
}

const decodedImages = new WeakMap<ImageAttachment, DecodedImage>()

function decodeImage(image: ImageAttachment): DecodedImage {
  const known = decodedImages.get(image)
  if (known) return known
  const bytes = new Uint8Array(Buffer.from(image.data, 'base64'))
  let size: DecodedImage['size'] = null
  try {
    const { width, height } = imageInfo(bytes)
    if (width > 0 && height > 0) size = { width, height }
  } catch {
    // Described instead of drawn.
  }
  const decoded = { bytes, size }
  decodedImages.set(image, decoded)
  return decoded
}

/** The largest size in cells that fits and keeps the proportions. */
export function fitImage(size: { width: number; height: number }, maxWidth: number, maxHeight: number): { width: number; height: number } {
  const scale = Math.min(maxWidth / size.width, (maxHeight * CELL_RATIO) / size.height)
  return {
    width: Math.max(1, Math.min(maxWidth, Math.round(size.width * scale))),
    height: Math.max(1, Math.min(maxHeight, Math.round((size.height * scale) / CELL_RATIO))),
  }
}

function formatBytes(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function describeImage(image: ImageAttachment): string {
  const { size } = decodeImage(image)
  return [size && `${size.width}×${size.height}`, formatBytes(image.size)].filter(Boolean).join(' · ')
}

/** Pixels per cell and direction to average from. Block characters show two. */
const BLOCK_SAMPLES = 4

/**
 * A version made for drawing with block characters, or null while the original
 * will do. Drawn directly, those pick single pixels, which leaves specks.
 */
function useBlockImage(bytes: Uint8Array, cells: { width: number; height: number } | null, isBlocks: boolean): NativeImage | null {
  const [scaled, setScaled] = useState<NativeImage | null>(null)
  useEffect(() => {
    if (!isBlocks || !cells) return
    let isCurrent = true
    let result: NativeImage | null = null
    void NativeImage.load(bytes).then((original) => {
      try {
        if (!isCurrent) return
        result = original.resize({ width: cells.width * BLOCK_SAMPLES, height: cells.height * BLOCK_SAMPLES })
        setScaled(result)
      } finally {
        original.dispose()
      }
    }).catch(() => undefined)
    return () => {
      isCurrent = false
      setScaled(null)
      result?.dispose()
    }
  }, [bytes, cells, isBlocks])
  return scaled
}

/** Draws an image, sharply where the terminal can and in blocks elsewhere. */
export function ImagePreview({ image, maxWidth, maxHeight, onPress }: {
  image: ImageAttachment
  maxWidth: number
  maxHeight: number
  onPress?: () => void
}) {
  const { bytes, size } = decodeImage(image)
  const [failed, setFailed] = useState(false)
  const cells = useMemo(() => size && fitImage(size, maxWidth, maxHeight), [maxHeight, maxWidth, size])
  const imageRef = useRef<ImageRenderable | null>(null)
  const [isBlocks, setIsBlocks] = useState(false)
  useEffect(() => setIsBlocks(imageRef.current?.effectiveProtocol === 'blocks'), [])
  const blockImage = useBlockImage(bytes, cells, isBlocks)
  return (
    <box
      flexShrink={0}
      onMouseDown={onPress && ((event) => {
        if (event.button !== MouseButton.LEFT) return
        event.preventDefault()
        event.stopPropagation()
        onPress()
      })}
    >
      {cells && !failed
        ? <image ref={imageRef} source={blockImage ?? bytes} fit="fill" width={cells.width} height={cells.height} onError={() => setFailed(true)} />
        : <text fg={theme.mutedFg} content="No preview for this format" />}
    </box>
  )
}
