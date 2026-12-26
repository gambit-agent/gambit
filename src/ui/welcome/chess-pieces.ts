/** Chess pieces as points on their surface, for drawing with dots. */

export const PIECES = ['pawn', 'rook', 'king'] as const
export type Piece = (typeof PIECES)[number]

/** Six numbers per point: its position, and the direction the surface faces. */
export type PointCloud = Float32Array

/** Outlines from the foot to the top, as [radius, height]. A piece is 1 high. */
type Outline = ReadonlyArray<readonly [number, number]>

const FOOT: Outline = [[0, 0], [0.29, 0], [0.31, 0.02], [0.31, 0.07], [0.27, 0.1], [0.27, 0.12], [0.23, 0.15]]

function arc(centre: number, radius: number, from: number, to: number): Outline {
  return Array.from({ length: 17 }, (_, index) => {
    const angle = from + ((to - from) * index) / 16
    return [Math.max(0, radius * Math.cos(angle)), centre + radius * Math.sin(angle)] as const
  })
}

const OUTLINES: Record<Piece, Outline> = {
  pawn: [
    ...FOOT, [0.17, 0.22], [0.13, 0.31], [0.11, 0.42], [0.1, 0.54], [0.12, 0.6], [0.2, 0.625], [0.205, 0.645], [0.18, 0.665],
    ...arc(0.825, 0.175, -1.05, Math.PI / 2),
  ],
  rook: [
    ...FOOT, [0.185, 0.21], [0.16, 0.32], [0.15, 0.46], [0.155, 0.6], [0.18, 0.66], [0.235, 0.7], [0.24, 0.72], [0.24, 0.86],
    [0.165, 0.86], [0.165, 0.8], [0, 0.8],
  ],
  king: [
    ...FOOT, [0.165, 0.21], [0.125, 0.32], [0.105, 0.45], [0.105, 0.55], [0.175, 0.575], [0.18, 0.59], [0.13, 0.61], [0.135, 0.63],
    [0.18, 0.79], [0.175, 0.81], [0.1, 0.845], [0.035, 0.86], [0, 0.86],
  ],
}

class Surface {
  private readonly values: number[] = []

  constructor(private readonly spacing: number) {}

  /** Turns an outline around the axis. `isSolid` leaves gaps at some angles. */
  revolve(outline: Outline, isSolid: (angle: number) => boolean = () => true): void {
    for (let index = 1; index < outline.length; index += 1) {
      const [startRadius, startHeight] = outline[index - 1]!
      const [endRadius, endHeight] = outline[index]!
      const length = Math.hypot(endRadius - startRadius, endHeight - startHeight)
      const steps = Math.ceil(length / this.spacing)
      const outwards = (endHeight - startHeight) / length
      const upwards = (startRadius - endRadius) / length
      for (let step = 0; step < steps; step += 1) {
        const share = (step + 0.5) / steps
        const radius = startRadius + (endRadius - startRadius) * share
        const around = Math.max(1, Math.ceil((2 * Math.PI * radius) / this.spacing))
        for (let turn = 0; turn < around; turn += 1) {
          const angle = (2 * Math.PI * turn) / around
          if (!isSolid(angle)) continue
          const [x, z] = [Math.cos(angle), Math.sin(angle)]
          this.values.push(radius * x, startHeight + (endHeight - startHeight) * share, radius * z, outwards * x, upwards, outwards * z)
        }
      }
    }
  }

  /** A flat rectangle around a centre, spanned by two half edges at right angles. */
  face(centre: readonly number[], right: readonly number[], up: readonly number[]): void {
    const [rightLength, upLength] = [Math.hypot(...right), Math.hypot(...up)]
    const normal = [
      right[1]! * up[2]! - right[2]! * up[1]!,
      right[2]! * up[0]! - right[0]! * up[2]!,
      right[0]! * up[1]! - right[1]! * up[0]!,
    ].map((value) => value / (rightLength * upLength))
    const columns = Math.ceil((2 * rightLength) / this.spacing)
    const rows = Math.ceil((2 * upLength) / this.spacing)
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const [u, v] = [((column + 0.5) / columns) * 2 - 1, ((row + 0.5) / rows) * 2 - 1]
        for (let axis = 0; axis < 3; axis += 1) this.values.push(centre[axis]! + right[axis]! * u + up[axis]! * v)
        this.values.push(normal[0]!, normal[1]!, normal[2]!)
      }
    }
  }

  box([x, y, z]: readonly [number, number, number], width: number, height: number, depth: number): void {
    for (const side of [1, -1]) {
      this.face([x + side * width, y, z], [0, 0, -side * depth], [0, height, 0])
      this.face([x, y, z + side * depth], [side * width, 0, 0], [0, height, 0])
      this.face([x, y + side * height, z], [width, 0, 0], [0, 0, -side * depth])
    }
  }

  build(): PointCloud {
    const points = new Float32Array(this.values)
    // Turning around the middle rather than the foot keeps the piece in place.
    for (let index = 1; index < points.length; index += 6) points[index]! -= 0.5
    return points
  }
}

const TEETH = 6

/** `spacing` is the distance between neighbouring points. */
export function createPiece(piece: Piece, spacing: number): PointCloud {
  const surface = new Surface(spacing)
  surface.revolve(OUTLINES[piece])
  if (piece === 'rook') {
    const isTooth = (angle: number) => (angle * TEETH) / (2 * Math.PI) % 1 < 0.62
    surface.revolve([[0.24, 0.86], [0.24, 0.98], [0.165, 0.98], [0.165, 0.86]], isTooth)
    // The sides of the teeth.
    for (let tooth = 0; tooth < TEETH; tooth += 1) {
      for (const [share, side] of [[0, -1], [0.62, 1]] as const) {
        const angle = ((tooth + share) * 2 * Math.PI) / TEETH
        const [x, z] = [Math.cos(angle), Math.sin(angle)]
        surface.face([0.2025 * x, 0.92, 0.2025 * z], [side * 0.0375 * x, 0, side * 0.0375 * z], [0, 0.06, 0])
      }
    }
  }
  if (piece === 'king') {
    surface.box([0, 0.93, 0], 0.024, 0.07, 0.024)
    surface.box([0, 0.94, 0], 0.065, 0.022, 0.024)
  }
  return surface.build()
}
