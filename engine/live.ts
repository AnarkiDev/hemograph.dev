import { loadBlood } from './blood'
import { COLORS } from './data'
import { gpu, type Plot } from './gpu'

/**
 * The live chart's link to the browser. Everything it knows and decides is in Blood: see `live.blood`
 * and `market.blood`. This file loads it, passes on input, and paints what it says.
 */

interface Calls {
  b_live_sizes(out: number, n: number): void
  b_live_start(...args: number[]): void
  b_live_layout(live: number, n: number, wide: number, high: number, first: number, all: number): void
  b_live_add(...args: number[]): number
  b_live_remove(...args: number[]): void
  b_live_list(live: number, n: number, out: number, count: number): number
  b_live_name(ink: number, n: number, kinds: number, k: number): number
  b_live_wheel(live: number, n: number, dx: number, dy: number, shift: number, pinch: number, x: number, y: number): void
  b_live_zoom(live: number, n: number, by: number, x: number, y: number): void
  b_live_pan(live: number, n: number, share: number): void
  b_live_now(live: number, n: number): void
  b_live_down(live: number, n: number, id: number, x: number, y: number): void
  b_live_move(live: number, n: number, id: number, x: number, y: number, ms: number): number
  b_live_up(live: number, n: number, id: number, ms: number, touch: number): void
  b_live_leave(live: number, n: number): void
  b_live_frame(...args: number[]): void
}

const FONT = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace'
/** As in `live.blood`: kinds of marks, bytes for each, all their bytes, and the layout of a frame's answer. */
const UNDER = 0, DASHES = 1, RING = 3, TAG = 4, TEXT = 5 // 2 is a dot
const MARK = 36, MARKS = 512 * MARK, HEAD = 12, ROW = 10, ANSWER = HEAD + 12 * ROW
const CURSORS = ['crosshair', 'grabbing', 'ns-resize']
// Use the candle palette for the down-price marks emitted by live.blood.
const BLOOD_DOWN = 0xdc1f3a
// paint_price uses a separate ink for the large live quote.
const BLOOD_QUOTE_DOWN = 0xf23652
const known = new Map<number, string>()
function css(color: number) {
  if (color === BLOOD_DOWN || color === BLOOD_QUOTE_DOWN) return COLORS.down
  let text = known.get(color)
  if (!text) known.set(color, (text = `#${color.toString(16).padStart(6, '0')}`))
  return text
}

export interface Indicator { name: string; color: string }

export async function liveChart(stage: HTMLElement, changed: (away: boolean) => void) {
  const { blood, alloc } = await loadBlood<Calls>()
  const dpr = devicePixelRatio
  const [under, canvas, over] = Array.from({ length: 3 }, () => document.createElement('canvas'))
  for (const c of [under, over]) c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none'
  stage.append(under, canvas, over)
  const back = under.getContext('2d')!, front = over.getContext('2d')!, screen = gpu(canvas, true)

  /* ---------- memory: addresses and lengths, as Blood takes them ---------- */

  const list = [alloc(64 * 4), 64] as const, answer = [alloc(ANSWER * 8), ANSWER] as const
  const words = () => new Uint32Array(blood.memory.buffer, ...list)
  blood.b_live_sizes(...list)
  const [liveBytes, inkBytes, ...counts] = words()
  const live = [alloc(liveBytes), 1] as const, ink = [alloc(inkBytes), 1] as const
  const [data, packed, blocks] = counts.slice(0, 3).map(n => [alloc(n * 4), n] as const)
  let shapes = [0, 0], lines = [0, 0], ends = [0, 0]

  const read = (from: number, count: number) => String.fromCharCode(...new Uint8Array(blood.memory.buffer, ink[0] + MARKS + from, count))
  const names = (kinds: number) => {
    const all: string[] = []
    for (let n; (n = blood.b_live_name(...ink, kinds, all.length)); ) all.push(read(0, n))
    return all
  }

  /* ---------- frames ---------- */

  let first = 0, all = false, away = false, visible = false, running = false
  const meter = { fps: 0, work: 0, frames: 0, spent: 0, since: 0 }

  // Under reduced motion, render an initial still and redraw on interaction.
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let activeUntil = 0
  function redraw() {
    activeUntil = performance.now() + 700
    wake()
  }
  reduced.addEventListener('change', redraw)
  for (const name of ['keydown', 'pointermove', 'pointerleave', 'pointerup', 'wheel', 'dblclick']) {
    stage.addEventListener(name, () => { if (reduced.matches) redraw() })
  }
  let lastFrame = 0
  function frame(ms: number) {
    lastFrame = ms
    const zone = new Date().getTimezoneOffset() * 60
    blood.b_live_frame(...live, ...ink, ...data, ...packed, ...blocks, ...shapes, ...lines, ...ends, chart.zero + ms / 1000, zone, ...answer)
    const memory = blood.memory.buffer, out = new Float64Array(memory, ...answer)
    let at = shapes[0], lineAt = lines[0]
    const plots = Array.from({ length: out[0] }, (_, k): Plot => {
      const [count, pieces, each, x, step, left, top, w, h, color] = out.subarray(HEAD + k * ROW)
      const plot: Plot = { at, shapes: count, plot: count, lineAt, pieces, each, color, walk: [x, step], left, top, inner: [w, h], outer: [w, h] }
      at += count * 12
      lineAt += pieces * 4
      return plot
    })
    screen.draw(memory, plots)
    paint(memory, out[1])
    if (away !== (away = out[2] === 1)) changed(away)
  }

  function paint(memory: ArrayBuffer, count: number) {
    for (const c of [back, front]) c.clearRect(0, 0, stage.clientWidth, stage.clientHeight)
    const whole = new Uint32Array(memory, ink[0], MARKS / 4), parts = new Float32Array(memory, ink[0], MARKS / 4)
    let font = ''
    for (let o = 0; o < count * 9; o += 9) {
      const kind = whole[o], x = parts[o + 1], y = parts[o + 2], w = parts[o + 3], h = parts[o + 4], from = whole[o + 7]
      const c = kind === UNDER ? back : front
      c.fillStyle = css(whole[o + 5])
      c.globalAlpha = parts[o + 6]
      if (kind === UNDER) c.fillRect(x, y, w, h)
      else if (kind === DASHES) for (let d = 0; d < w + h; d += from) h ? c.fillRect(x, y + d, 1 / dpr, 3) : c.fillRect(x + d, y, 3, 1 / dpr)
      else if (kind === TEXT) {
        // Setting the font is slow, also to the one it has.
        const next = `${h} ${w}px ${FONT}`
        if (next !== font) c.font = font = next
        c.fillText(read(from, whole[o + 8]), x, y)
      } else {
        c.beginPath()
        if (kind === TAG) c.roundRect(x, y, w, h, 2)
        else c.arc(x, y, w, 0, 7)
        if (kind === RING) {
          c.strokeStyle = c.fillStyle
          c.fillStyle = '#0a0a0a'
          c.lineWidth = 2.5
        }
        c.fill()
        if (kind === RING) c.stroke()
      }
    }
  }

  function loop(ms: number) {
    if (!visible || document.hidden) return void (running = false)
    const began = performance.now()
    frame(ms)
    meter.frames++
    meter.spent += performance.now() - began
    if (ms - meter.since > 500) {
      Object.assign(meter, { fps: Math.round((meter.frames / (ms - meter.since)) * 1000), work: meter.spent / meter.frames, frames: 0, spent: 0, since: ms })
    }
    if (reduced.matches && ms >= activeUntil) running = false
    else requestAnimationFrame(loop)
  }
  function wake() {
    if (running || !visible || document.hidden) return
    running = true
    Object.assign(meter, { frames: 0, spent: 0, since: performance.now() })
    requestAnimationFrame(loop)
  }

  function layout() {
    const { clientWidth: w, clientHeight: h } = stage
    blood.b_live_layout(...live, w, h, first, all ? 1 : 0)
    screen.resize(w, h)
    for (const c of [back, front]) {
      c.canvas.width = Math.round(w * dpr)
      c.canvas.height = Math.round(h * dpr)
      c.scale(dpr, dpr)
      c.textBaseline = 'middle'
    }
    // Room for four charts of full width: two shapes for each candle and one for its volume, and sixteen lines.
    const across = 4 * (w + 4)
    const room = (was: number[], n: number, bytes: number) => {
      if (n <= was[1]) return was
      if (was[0]) blood.blood_free(was[0], was[1] * bytes)
      return [alloc(n * bytes), n]
    }
    shapes = room(shapes, across * 3 * 6, 2)
    lines = room(lines, across * 16, 4)
    ends = room(ends, across, 4)
    // Resizing clears the canvases, so draw before the browser shows them empty.
    frame(performance.now())
  }

  /* ---------- mouse, touchpad, touch and keys ---------- */

  function listen() {
    const at = (e: { clientX: number; clientY: number }) => {
      const b = stage.getBoundingClientRect()
      return [e.clientX - b.left, e.clientY - b.top] as const
    }
    // A scroll that began on the page keeps scrolling the page, also when the chart passes under the pointer.
    let scrolled = 0, ours = false
    addEventListener('wheel', e => {
      if (e.timeStamp - scrolled > 160) ours = stage.contains(e.target as Node)
      scrolled = e.timeStamp
      if (!ours) return
      e.preventDefault()
      const unit = [1, 16, 400][e.deltaMode]
      blood.b_live_wheel(...live, e.deltaX * unit, e.deltaY * unit, +e.shiftKey, +e.ctrlKey, ...at(e))
    }, { passive: false })
    // Safari sends a pinch as its own event.
    let pinched = 1
    for (const name of ['gesturestart', 'gesturechange']) {
      stage.addEventListener(name, event => {
        const e = event as Event & { scale: number; clientX: number; clientY: number }
        e.preventDefault()
        if (name === 'gesturechange') blood.b_live_zoom(...live, pinched / e.scale, ...at(e))
        pinched = e.scale
      })
    }
    stage.addEventListener('pointerdown', e => {
      if (e.button) return
      stage.setPointerCapture(e.pointerId)
      blood.b_live_down(...live, e.pointerId, ...at(e))
    })
    stage.addEventListener('pointermove', e => (stage.style.cursor = CURSORS[blood.b_live_move(...live, e.pointerId, ...at(e), e.timeStamp)]))
    for (const name of ['pointerup', 'pointercancel'] as const) {
      stage.addEventListener(name, e => blood.b_live_up(...live, e.pointerId, e.timeStamp, +(e.pointerType === 'touch')))
    }
    stage.addEventListener('pointerleave', () => blood.b_live_leave(...live))
    stage.addEventListener('dblclick', () => blood.b_live_now(...live))
    stage.addEventListener('keydown', e => {
      const far = e.shiftKey ? 0.5 : 0.1, zoom = (by: number) => blood.b_live_zoom(...live, by, 1e6, 0)
      if (e.key === 'ArrowLeft') blood.b_live_pan(...live, -far)
      else if (e.key === 'ArrowRight') blood.b_live_pan(...live, far)
      else if (e.key === '+' || e.key === '=' || e.key === 'ArrowUp') zoom(0.8)
      else if (e.key === '-' || e.key === 'ArrowDown') zoom(1.25)
      else if (e.key === 'End' || e.key === 'Home') blood.b_live_now(...live)
      else return
      e.preventDefault()
    })
  }

  /* ---------- what the page uses ---------- */

  function recolor() {
    blood.b_live_list(...live, ...list)
    COLORS.lines = [...words().subarray(48)].map(css)
    screen.recolor(COLORS)
  }
  const chart = {
    /** Seconds since 1970 when the page's clock was 0. */
    zero: Date.now() / 1000 - performance.now() / 1000,
    markets: names(0),
    kinds: names(1),
    meter,
    get indicators(): Indicator[] {
      const count = blood.b_live_list(...live, ...list), w = words()
      return Array.from({ length: count }, (_, i) => ({ name: `${chart.kinds[w[i * 3]]} ${w[i * 3 + 1] || ''}`.trim(), color: css(w[i * 3 + 2]) }))
    },
    /** Returns 1 when the indicator is there already and 2 when there is no room for it. */
    add(kind: number, length: number) {
      const problem = blood.b_live_add(...live, ...data, ...packed, ...blocks, kind, length)
      recolor()
      return problem
    },
    remove(number: number) {
      blood.b_live_remove(...live, ...data, ...packed, ...blocks, number)
      recolor()
    },
    /** Shows one market, or all of them. */
    show(market: number, every: boolean) {
      first = market
      all = every
      blood.b_live_leave(...live)
      layout()
    },
    goLive: () => { blood.b_live_now(...live); redraw() },
    /** The view in numbers, for tests. */
    studySource() {
      if (all) return
      const out = new Float64Array(blood.memory.buffer, ...answer)
      const n = out[4], capacity = data[1] / (4 * 5), base = out[3], end = out[6] + chart.zero + lastFrame / 1000 - base
      return {
        n, start: end - out[5], end, left: out[HEAD + 5] / dpr, width: out[HEAD + 7] / dpr,
        values: new Float32Array(blood.memory.buffer, ...data), offset: first * 5 * capacity, capacity,
        price: (value: number) => value, seconds: (i: number) => base + i,
      }
    },
    get state() {
      const [, , , base, candles, span, end, following, stretch, magnet, x, y] = new Float64Array(blood.memory.buffer, ...answer)
      return { base, candles, span, end, following: following === 1, stretch, magnet, x, y }
    },
  }

  Object.assign(COLORS, { grid: '#1d1d1d', up: '#e8e4dc', down: getComputedStyle(stage).getPropertyValue('--r').trim() || '#ff3d1f' })
  front.font = `100px ${FONT}`
  blood.b_live_start(...live, ...ink, ...data, ...packed, ...blocks, Math.random() * 2 ** 52, chart.zero + performance.now() / 1000, dpr, front.measureText('0').width / 100)
  recolor()
  layout()
  listen()
  new ResizeObserver(layout).observe(stage)
  new IntersectionObserver(([x]) => {
    visible = x.isIntersecting
    wake()
  }).observe(stage)
  document.addEventListener('visibilitychange', wake)
  return chart
}
