import wasmUrl from './blood_charts.wasm'
import { BOTTOM, COLORS, FIRST, RIGHT, type Series } from './data'
import type { Chart, Engine } from './engine'
import { gpu, type Plot } from './gpu'

/** Loads the Blood engine. `alloc` gives memory inside it. */
export async function loadBlood<Calls>() {
  const { instance } = await WebAssembly.instantiateStreaming(fetch(wasmUrl))
  const blood = instance.exports as unknown as Calls & {
    memory: WebAssembly.Memory
    __wasm_call_ctors(): void
    blood_alloc(bytes: number, align: number): number
    blood_free(at: number, bytes: number): void
  }
  blood.__wasm_call_ctors()
  const alloc = (bytes: number) => {
    const at = blood.blood_alloc(bytes, 16) >>> 0
    if (!at) throw Error('Blood is out of memory')
    return at
  }
  return { blood, alloc }
}

interface Calls {
  b_chart_pack(...args: number[]): void
  b_chart_index(...args: number[]): void
  b_chart_draw(...args: number[]): number
}

const SHAPE = 12 // bytes for each shape
const PIECE = 4 // bytes for each line piece
const BLOCK = 8 // the same as in charts.blood

/** The engine for the benchmark: the test page owns the prices and Blood turns them into shapes. */
export function bloodEngine(): Engine {
  let charts: Chart[] = []
  let e: Awaited<ReturnType<typeof loadBlood<Calls>>>['blood']
  let alloc: (bytes: number) => number
  let screen: ReturnType<typeof gpu>
  const dpr = devicePixelRatio
  const stored = new Map<Series, { data: number; packed: number; groups: number; blocks: number; blockCount: number }>()
  const plotted: (Plot & { bytes: number; lineBytes: number; range: number })[] = []
  let counts = 0, ends = 0, endCount = 0, crossChart = -1, dirty = false
  /** The crosshair's own layer, over the chart under the pointer. */
  const overlay = document.createElement('canvas')
  const ink = overlay.getContext('2d')!

  function store(s: Series) {
    if (stored.has(s)) return
    const { cap, indicators } = s
    const prices = cap * FIRST
    const groups = Math.ceil(indicators / 4)
    const blockCount = Math.ceil(cap / BLOCK) * (2 + groups * 8)
    const data = alloc(prices * 4), packed = alloc(Math.max(1, groups * 4 * cap) * 4), blocks = alloc(blockCount * 4)
    stored.set(s, { data, packed, groups, blocks, blockCount })
    const lineBytes = Math.max(4, (s.columns.length - prices) * 4)
    const unpacked = alloc(lineBytes)
    new Float32Array(e.memory.buffer, data, prices).set(s.columns.subarray(0, prices))
    new Float32Array(e.memory.buffer, unpacked, s.columns.length - prices).set(s.columns.subarray(prices))
    e.b_chart_pack(unpacked, s.columns.length - prices, cap, indicators, packed, groups * 4 * cap)
    e.blood_free(unpacked, lineBytes)
    e.b_chart_index(data, prices, packed, groups * 4 * cap, cap, groups, 0, s.len, blocks, blockCount)
  }
  /** Makes room for `need` bytes, keeping the place when it is large enough. */
  function room(at: number, bytes: number, need: number) {
    if (need <= bytes) return [at, bytes]
    if (at) e.blood_free(at, bytes)
    return [alloc(need), need]
  }
  /** Runs Blood for one chart. */
  function build(i: number) {
    const { series, start, end } = charts[i], p = plotted[i], [w, h] = p.inner
    const { data, packed, groups, blocks, blockCount } = stored.get(series)!
    // Most shapes a chart can need: two for each candle, a piece for each line point, plus labels.
    const across = Math.min(Math.ceil(end - start) + 2, Math.ceil(w / dpr) + 2)
    ;[p.at, p.bytes] = room(p.at, p.bytes, (across * 2 + 400) * SHAPE)
    ;[p.lineAt, p.lineBytes] = room(p.lineAt, p.lineBytes, Math.max(1, Math.max(across, Math.ceil(w / dpr)) * groups * 4) * PIECE)
    p.shapes = e.b_chart_draw(
      data, series.cap * FIRST, packed, groups * 4 * series.cap, blocks, blockCount, series.cap, groups, series.len, start, end,
      0, 0, w, h, dpr, ...screen.digit, p.at, p.bytes / 2, p.lineAt, p.lineBytes / 4, ends, endCount, counts, 4, p.range, 6,
    )
    ;[p.plot, , p.pieces, p.each] = new Uint32Array(e.memory.buffer, counts, 4)
    const range = new Float32Array(e.memory.buffer, p.range, 4)
    p.walk = [range[2], range[3]]
    dirty = true
  }

  return {
    async init(c, stage) {
      charts = c
      ;({ blood: e, alloc } = await loadBlood<Calls>())
      counts = alloc(16)
      for (const { series } of c) store(series)
      const canvas = document.createElement('canvas')
      stage.append(canvas, overlay)
      screen = gpu(canvas, false)
      screen.recolor(COLORS)
      screen.resize(stage.clientWidth, stage.clientHeight)
      endCount = Math.ceil(Math.max(...c.map(x => x.width))) + 2
      ends = alloc(endCount * 4)
      const box = stage.getBoundingClientRect()
      c.forEach(({ host, width, height }, i) => {
        const b = host.getBoundingClientRect()
        plotted[i] = {
          at: 0, bytes: 0, shapes: 0, plot: 0, lineAt: 0, lineBytes: 0, pieces: 0, each: 1, color: 4, walk: [0, 1], range: alloc(24),
          left: Math.round((b.left - box.left) * dpr), top: Math.round((b.top - box.top) * dpr),
          inner: [(width - RIGHT) * dpr, (height - BOTTOM) * dpr], outer: [width * dpr, height * dpr],
        }
      })
    },
    mount: build,
    draw: build,
    ticked(s) {
      const { data, packed, groups, blocks, blockCount } = stored.get(s)!
      const memory = new Float32Array(e.memory.buffer), { cap, columns } = s
      const i = s.len - 1
      for (let c = 0; c < FIRST; c++) memory[data / 4 + c * cap + i] = columns[c * cap + i]
      for (let k = 0; k < s.indicators; k++) memory[packed / 4 + (k - (k % 4)) * cap + i * 4 + (k % 4)] = columns[(FIRST + k) * cap + i]
      e.b_chart_index(data, cap * FIRST, packed, groups * 4 * cap, cap, groups, i, s.len, blocks, blockCount)
    },
    hover(i, x, y) {
      const { width, height } = charts[i]
      const w = width - RIGHT, h = height - BOTTOM
      if (crossChart !== i) {
        // Resizing also clears the layer and resets its settings.
        crossChart = i
        overlay.width = width * dpr
        overlay.height = height * dpr
        overlay.style.cssText = `position:absolute;left:${plotted[i].left / dpr}px;top:${plotted[i].top / dpr}px;width:${width}px;height:${height}px;pointer-events:none`
        ink.scale(dpr, dpr)
        ink.font = '10px Menlo, monospace'
        ink.textBaseline = 'middle'
      }
      const [lo, hi] = new Float32Array(e.memory.buffer, plotted[i].range, 2)
      const px = Math.round(x * dpr) / dpr, py = Math.round(y * dpr) / dpr
      ink.clearRect(0, 0, width, height)
      ink.fillStyle = COLORS.cross
      ink.fillRect(px, 0, 1 / dpr, h)
      ink.fillRect(0, py, w, 1 / dpr)
      ink.fillStyle = COLORS.text
      ink.fillText((hi - (y / h) * (hi - lo)).toFixed(2), px + 6, py - 8)
    },
    commit() {
      // The crosshair has its own layer, so moving it leaves the charts alone.
      if (dirty) screen.draw(e.memory.buffer, plotted)
      dirty = false
    },
    info: () => screen.renderer,
  }
}
