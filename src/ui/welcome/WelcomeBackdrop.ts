import { type OptimizedBuffer, Renderable, type RenderableOptions, type RenderContext, RGBA } from '@opentui/core'
import { extend } from '@opentui/react'

import type { Piece } from './chess-pieces'
import { type Area, WelcomeScene } from './scene'

const FRAMES_PER_SECOND = 10
/** Few enough that most cells stay as they are from one frame to the next. */
const LEVELS = 24
const TRANSPARENT = RGBA.fromInts(0, 0, 0, 0)

export interface WelcomeBackdropOptions extends RenderableOptions<WelcomeBackdropRenderable> {
  piece: Piece
  /** Colours from the background to the brightest dots. */
  colors: readonly string[]
  isAnimated: boolean
  /** What must stay readable. */
  getText: () => Renderable | null
}

function mix(colors: readonly RGBA[], share: number): RGBA {
  const position = share * (colors.length - 1)
  const index = Math.min(colors.length - 2, Math.floor(position))
  const [from, to] = [colors[index]!, colors[index + 1]!]
  const blend = (start: number, end: number) => start + (end - start) * (position - index)
  return RGBA.fromValues(blend(from.r, to.r), blend(from.g, to.g), blend(from.b, to.b), 1)
}

export class WelcomeBackdropRenderable extends Renderable {
  private scene: WelcomeScene | null = null
  private seconds = 6
  private palette: RGBA[] = []
  private readonly piece: Piece
  private readonly getText: () => Renderable | null
  private animated = false
  private readonly pause = () => {
    this.animationFps = undefined
  }
  private readonly resume = () => {
    this.animationFps = this.animated ? FRAMES_PER_SECOND : undefined
  }

  constructor(context: RenderContext, { piece, colors, isAnimated, getText, ...options }: WelcomeBackdropOptions) {
    super(context, options)
    this.piece = piece
    this.getText = getText
    this.colors = colors
    this.isAnimated = isAnimated
    // Nobody is looking, so there is no reason to keep the computer busy.
    context.on('blur', this.pause)
    context.on('focus', this.resume)
  }

  set colors(colors: readonly string[]) {
    const stops = colors.map((color) => RGBA.fromHex(color))
    this.palette = Array.from({ length: LEVELS }, (_, level) => mix(stops, (level + 1) / LEVELS))
    this.requestRender()
  }

  set isAnimated(isAnimated: boolean) {
    this.animated = isAnimated
    this.resume()
  }

  protected override onAnimationTick(deltaTime: number): void {
    // After a pause the piece goes on from where it was.
    this.seconds += Math.min(deltaTime, 250) / 1_000
    this.requestRender()
  }

  protected override renderSelf(buffer: OptimizedBuffer): void {
    const { width, height } = this
    if (width <= 0 || height <= 0) return
    if (this.scene?.columns !== width || this.scene.rows !== height) this.scene = new WelcomeScene(width, height, this.piece)
    const text = this.getText()
    const area: Area | null = text && { x: text.x - this.x, y: text.y - this.y, width: text.width, height: text.height }
    this.scene.paint(this.seconds, area, (x, y, character, level) => {
      buffer.setCellWithAlphaBlending(this.x + x, this.y + y, character, this.palette[Math.ceil(level * LEVELS) - 1]!, TRANSPARENT)
    })
  }

  protected override destroySelf(): void {
    this.ctx.off('blur', this.pause)
    this.ctx.off('focus', this.resume)
    super.destroySelf()
  }
}

declare module '@opentui/react' {
  interface OpenTUIComponents {
    'welcome-backdrop': typeof WelcomeBackdropRenderable
  }
}

extend({ 'welcome-backdrop': WelcomeBackdropRenderable })
