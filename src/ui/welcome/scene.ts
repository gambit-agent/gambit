import { createPiece, type Piece, type PointCloud } from './chess-pieces'

/**
 * The picture behind the start screen: a chess piece turning in the light, and
 * stars. It is drawn with braille characters, which have 2 by 4 dots each, so
 * a cell has one brightness and eight dots that are there or not.
 */

const DOTS_X = 2
const DOTS_Y = 4
const FIRST_BRAILLE = 0x2800
/** Bits of a braille character by row and column. */
const DOT_BITS = [[0x01, 0x08], [0x02, 0x10], [0x04, 0x20], [0x40, 0x80]] as const
/** Spreads the dots of darker areas evenly. */
const DITHER = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
].map((row) => row.map((value) => (value + 0.5) / 16))

/** Below this width the text needs the room. */
const MIN_PIECE_COLUMNS = 110
const MIN_PIECE_ROWS = 20
const CELLS_PER_STAR = 26
/** From the middle to the end of the text, for the room next to it. */
const HALF_TEXT_COLUMNS = 27

export interface Area {
  x: number
  y: number
  width: number
  height: number
}

/** Called for each cell with something in it. `level` is above 0, up to 1. */
export type PaintCell = (x: number, y: number, character: string, level: number) => void

interface Star {
  x: number
  y: number
  speed: number
  brightness: number
  phase: number
}

function smoothStep(value: number): number {
  const clamped = Math.min(1, Math.max(0, value))
  return clamped * clamped * (3 - 2 * clamped)
}

/** 0 on the text, rising to 1 further away from it. */
function getClearance(area: Area | null, x: number, y: number): number {
  if (!area) return 1
  const across = Math.max(area.x - x, x - (area.x + area.width - 1), 0) / 14
  const down = Math.max(area.y - y, y - (area.y + area.height - 1), 0) / 5
  return smoothStep(Math.hypot(across, down) - 0.12)
}

/** The same stars every time, without a pattern to see. */
function createStars(count: number): Star[] {
  let seed = 20_261_226
  const random = () => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0
    return seed / 2 ** 32
  }
  return Array.from({ length: count }, () => {
    const depth = random()
    return { x: random(), y: random(), speed: 0.2 + depth * 0.9, brightness: 0.16 + depth * depth * 0.4, phase: random() * Math.PI * 2 }
  })
}

export class WelcomeScene {
  private readonly dotColumns: number
  private readonly dotRows: number
  private readonly light: Float32Array
  private readonly depth: Float32Array
  private readonly stars: Star[]
  private readonly points: PointCloud | null
  /** Height of the piece, in dots. */
  private readonly size: number
  private readonly centreX: number

  constructor(readonly columns: number, readonly rows: number, piece: Piece) {
    this.dotColumns = columns * DOTS_X
    this.dotRows = rows * DOTS_Y
    this.light = new Float32Array(this.dotColumns * this.dotRows)
    this.depth = new Float32Array(this.dotColumns * this.dotRows)
    this.stars = createStars(Math.round((columns * rows) / CELLS_PER_STAR))
    const room = Math.max(0, columns / 2 - HALF_TEXT_COLUMNS) * DOTS_X
    this.size = Math.min(this.dotRows * 0.98, Math.max(room * 1.5, this.dotRows * 0.6))
    this.centreX = this.dotColumns - Math.max(room * 0.48, this.size * 0.2)
    this.points = columns >= MIN_PIECE_COLUMNS && rows >= MIN_PIECE_ROWS ? createPiece(piece, 0.8 / this.size) : null
  }

  /** Draws the scene as it is after `seconds`. `text` stays free. */
  paint(seconds: number, text: Area | null, paintCell: PaintCell): void {
    this.light.fill(0)
    this.depth.fill(-Infinity)
    if (this.points) this.drawPiece(this.points, seconds)
    this.drawStars(seconds)

    for (let row = 0; row < this.rows; row += 1) {
      for (let column = 0; column < this.columns; column += 1) {
        const clearance = getClearance(text, column, row)
        if (clearance === 0) continue
        let bits = 0
        let sum = 0
        let count = 0
        for (let y = 0; y < DOTS_Y; y += 1) {
          for (let x = 0; x < DOTS_X; x += 1) {
            const dotX = column * DOTS_X + x
            const dotY = row * DOTS_Y + y
            const index = dotY * this.dotColumns + dotX
            const light = this.light[index]! * clearance
            // Stars are single dots, which dithering would switch on and off.
            const isStar = this.depth[index] === -Infinity
            if (light <= (isStar ? 0.05 : DITHER[dotY % 4]![dotX % 4]! * 0.42)) continue
            bits |= DOT_BITS[y]![x]!
            sum += light
            count += 1
          }
        }
        if (bits > 0) paintCell(column, row, String.fromCharCode(FIRST_BRAILLE + bits), Math.min(1, sum / count))
      }
    }
  }

  private drawPiece(points: PointCloud, seconds: number): void {
    const { dotColumns, dotRows, light, depth, size, centreX } = this
    const turn = seconds * 0.4
    const tilt = 0.4 + Math.sin(seconds * 0.23) * 0.12
    const lean = 0.27 + Math.sin(seconds * 0.17) * 0.1
    // Turn around its own axis, tilt towards the viewer, then lean to the side.
    const [a, b] = [Math.sin(turn), Math.cos(turn)]
    const [c, d] = [Math.sin(tilt), Math.cos(tilt)]
    const [e, f] = [Math.sin(lean), Math.cos(lean)]
    const [xx, xy, xz] = [b * f + a * c * e, d * e, a * f - b * c * e]
    const [yx, yy, yz] = [a * c * f - b * e, d * f, -b * c * f - a * e]
    const [zx, zy, zz] = [-a * d, c, b * d]
    const centreY = dotRows * 0.5
    // The light wanders, so that the shine moves over the piece.
    const lightAngle = 2.35 + Math.sin(seconds * 0.31) * 0.55
    const lightX = Math.cos(lightAngle) * 0.75
    const lightY = Math.sin(lightAngle) * 0.75
    const lightZ = 0.66
    // Halfway between the light and the viewer, which is where it shines.
    const halfLength = Math.hypot(lightX, lightY, lightZ + 1)
    const [halfX, halfY, halfZ] = [lightX / halfLength, lightY / halfLength, (lightZ + 1) / halfLength]

    for (let index = 0; index < points.length; index += 6) {
      const nx = points[index + 3]!
      const ny = points[index + 4]!
      const nz = points[index + 5]!
      const facing = nx * zx + ny * zy + nz * zz
      if (facing <= 0) continue
      const px = points[index]!
      const py = points[index + 1]!
      const pz = points[index + 2]!
      const x = Math.round(centreX + (px * xx + py * xy + pz * xz) * size)
      const y = Math.round(centreY - (px * yx + py * yy + pz * yz) * size)
      if (x < 0 || y < 0 || x >= dotColumns || y >= dotRows) continue
      const target = y * dotColumns + x
      const distance = px * zx + py * zy + pz * zz
      if (distance <= depth[target]!) continue
      depth[target] = distance
      const normalX = nx * xx + ny * xy + nz * xz
      const normalY = nx * yx + ny * yy + nz * yz
      const diffuse = Math.max(0, normalX * lightX + normalY * lightY + facing * lightZ)
      const shine = Math.max(0, normalX * halfX + normalY * halfY + facing * halfZ) ** 26
      const edge = (1 - facing) ** 3
      light[target] = Math.min(1, 0.05 + diffuse * diffuse * 0.42 + shine * 0.75 + edge * 0.16)
    }
  }

  private drawStars(seconds: number): void {
    for (const { x, y, speed, brightness, phase } of this.stars) {
      const column = Math.floor((((x * this.dotColumns - seconds * speed) % this.dotColumns) + this.dotColumns) % this.dotColumns)
      const row = Math.floor((y * this.dotRows + seconds * speed * 0.35) % this.dotRows)
      const index = row * this.dotColumns + column
      if (this.depth[index] === -Infinity) this.light[index] = brightness * (0.75 + 0.25 * Math.sin(seconds * 1.3 + phase))
    }
  }
}
