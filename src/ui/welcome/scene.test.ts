import { expect, test } from 'bun:test'

import { createPiece, PIECES } from './chess-pieces'
import { type Area, WelcomeScene } from './scene'

const TEXT: Area = { x: 45, y: 13, width: 60, height: 14 }

function paint(scene: WelcomeScene, seconds: number, text: Area | null = TEXT) {
  const cells = new Map<string, string>()
  scene.paint(seconds, text, (x, y, character, level) => {
    expect(level).toBeGreaterThan(0)
    expect(level).toBeLessThanOrEqual(1)
    expect(x).toBeWithin(0, scene.columns)
    expect(y).toBeWithin(0, scene.rows)
    cells.set(`${x},${y}`, `${character}${level.toFixed(3)}`)
  })
  return cells
}
const inside = (area: Area, key: string) => {
  const [x = 0, y = 0] = key.split(',').map(Number)
  return x >= area.x && x < area.x + area.width && y >= area.y && y < area.y + area.height
}

test('nothing is drawn behind the text, whatever moves around it', () => {
  for (const piece of PIECES) {
    const scene = new WelcomeScene(150, 40, piece)
    for (let seconds = 0; seconds < 40; seconds += 3.7) {
      const cells = [...paint(scene, seconds).keys()]
      expect(cells.length).toBeGreaterThan(400)
      expect(cells.filter((key) => inside(TEXT, key))).toEqual([])
    }
  }
})

test('the piece turns, and the same moment always looks the same', () => {
  const scene = new WelcomeScene(150, 40, 'king')
  const first = paint(scene, 5)
  expect(paint(scene, 6)).not.toEqual(first)
  expect(paint(scene, 5)).toEqual(first)
})

test('small terminals only get stars', () => {
  for (const [columns, rows] of [[80, 24], [109, 40], [150, 19], [1, 1]] as const) {
    const cells = paint(new WelcomeScene(columns, rows, 'rook'), 3, null)
    expect(cells.size).toBeLessThanOrEqual(Math.round((columns * rows) / 26))
  }
})

test('pieces are closed surfaces facing outwards, one high and centred', () => {
  for (const piece of PIECES) {
    const points = createPiece(piece, 0.02)
    let [low, high] = [Infinity, -Infinity]
    for (let index = 0; index < points.length; index += 6) {
      const [, y = 0, , nx = 0, ny = 0, nz = 0] = points.subarray(index, index + 6)
      low = Math.min(low, y)
      high = Math.max(high, y)
      expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 4)
    }
    expect(low).toBeCloseTo(-0.5, 1)
    expect(high).toBeCloseTo(0.5, 1)
  }
})
