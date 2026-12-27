
import { theEngine, sleep, wake } from './engine'
const GRADIENT_ALPHA_MAX = 0.85, GRADIENT_ALPHA_MIN = 0.15
import type { Colors, Plot } from '../gpu'
import { Pen } from './pen'
import { STYLES } from './series'


/**
 * One Blood chart in the page. What it knows and decides is in Blood: see `engine/app.blood`. This file
 * passes on rows, trades and input, and paints what Blood says.
 */

export interface Row { date: string; open?: number; high?: number; low?: number; close?: number; value?: number; volume?: number; [key: string]: unknown }
export interface Theme { up: string; down: string; dim: string; strong: string; card: string; plain: string; edge: string; main: string }
export interface Setup {
  style: 'candles' | 'line' | 'area'
  /** A chart type of `engine/styles.blood` drawn in place of that. */
  kind?: string
  /** The rows are price moves: several can have the same time, and they come and go. */
  events?: boolean
  /** Whether zero is always in view. */
  zero?: boolean
  /** How the price is drawn, for a kind. */
  look?: { opacity: number; width: number; dash?: string }
  /** Seconds in a candle, 0 for weeks and longer. */
  bar: number
  /** Seconds between the rows behind the chart: `bar`, also for price moves. */
  detail: number
  /** The column of the main line. */
  key: string
  lines: { key: string; color: string; name?: string }[]
  scale: Scale
  theme: Theme
  decimals: number
  suffix: string
  levels: boolean
  uprights: boolean
  range?: [number, number]
  volume: boolean
  rsi: number
  /** Colour of the RSI line. */
  accent: string
}
/** The price scale. `extras` is what it shows besides prices, as in `engine/scale.blood`. */
export interface Scale { log: boolean; flip: boolean; extras: number; timeframe: string }
export const EXTRAS = { percentage: 1, distance: 2, priceOnly: 4, line: 8, bounds: 16, labels: 32, marks: 64, pairs: 128, countdown: 256 } as const
const NAME = 32
export interface View { count: number; offset: number }
export interface Events {
  /** The person moved or zoomed the chart, and it stands still again. */
  moved(view: View): void
  /** Double-click: back to the display period. */
  reset(): void
  hover(row: Row | null): void
  /** Where the prices are drawn, in pixels. */
  placed(box: Box): void
  /** A frame was drawn. */
  drawn(): void
  /** Whether this pointer or key is for something that lies on the chart. */
  busy(e: Event): boolean
}
export interface Box { left: number; top: number; width: number; height: number }

/** As in `live.blood`. */
const UNDER = 0, DASHES = 1, RING = 3, TAG = 4, TEXT = 5, FRONT = 6
const MARK = 36, MARKS = 512 * MARK, HEAD = 12, ROW = 10, TAIL = 7, ANSWER = HEAD + 3 * ROW + TAIL
const FIELDS = 6, UNUSED = 1e30, CAP = 16000
const CURSORS = ['crosshair', 'grabbing', 'ns-resize']
/** Most rows a chart takes: there must be room for new candles. */
export const MOST_ROWS = 15000
/** Lines a chart has room for, the main one included. */
export const MOST_LINES = 12
/** Keep drawing this long after something changed, until everything has glided into place. */
const SETTLE = 1200

const number = (hex: string) => parseInt(hex.slice(1, 7), 16)
const known = new Map<number, string>()
function css(color: number) {
  let text = known.get(color)
  if (!text) known.set(color, (text = `#${color.toString(16).padStart(6, '0')}`))
  return text
}
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Where a price is on the page, and the price at a place. */
export function placing({ box, low, high, log, flip }: { box: Box; low: number; high: number; log: boolean; flip: boolean }) {
  const f = log ? Math.log : (v: number) => v, back = log ? Math.exp : (v: number) => v
  const top = f(flip ? low : high), bottom = f(flip ? high : low)
  return Object.assign((v: number) => box.top + ((top - f(v)) / (top - bottom)) * box.height, {
    invert: (y: number) => back(top - ((y - box.top) / box.height) * (top - bottom)),
  })
}

export type BloodChart = ReturnType<typeof bloodChart>

export function bloodChart(host: HTMLElement, events: Events) {
  const { blood, alloc, screen, surface, recolor } = theEngine()
  const canvas = document.createElement('canvas')
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none'
  canvas.setAttribute('data-market-layer', '')
  host.prepend(canvas)
  const paint = canvas.getContext('2d')!, pen = new Pen(canvas)
  let dpr = 0, width = 0, height = 0

  /* ---------- memory: addresses and lengths, as Blood takes them ---------- */

  const mine: [at: number, bytes: number][] = []
  const take = (count: number, bytes: number) => {
    const at = alloc(count * bytes)
    mine.push([at, count * bytes])
    return [at, count] as const
  }
  const [liveBytes, inkBytes, data4, packed4, blocks4] = (() => {
    const at = alloc(64)
    blood.b_live_sizes(at, 16)
    const sizes = new Uint32Array(blood.memory.buffer, at, 5).slice()
    blood.blood_free(at, 64)
    return sizes
  })()
  const live = [take(1, liveBytes)[0], 1] as const, ink = [take(1, inkBytes)[0], 1] as const
  // Blood tells the sizes of four markets.
  const data = take(data4 / 4, 4), packed = take(packed4 / 4, 4), blocks = take(blocks4 / 4, 4)
  const times = take(CAP, 8), answer = take(ANSWER, 8), small = take(100, 8)
  let shapes = [0, 0], lines = [0, 0], ends = [0, 0]

  /* ---------- state ---------- */

  let setup: Setup | undefined, rows: Row[] = [], fields: string[] = [], origin = 0, log = false, closes = 0, room = 46
  let visible = false, gone = false, until = 0, touched = 0, unsaved = false, hovered = -1
  const trading = false
  const read = () => new Float64Array(blood.memory.buffer, ...answer)
  const tail = HEAD + 3 * ROW

  const stir = (time = SETTLE) => {
    until = Math.max(until, performance.now() + time)
    if (visible && !gone && rows.length > 1 && width > 0) wake(frame)
  }

  /* ---------- rows ---------- */

  const values = (r: Row) => {
    const close = r.close ?? r.value
    if (setup!.style !== 'candles') {
      const v = r[setup!.key]
      return [v, v, v, v]
    }
    return [r.open ?? r.value, r.high ?? close, r.low ?? close, close]
  }
  function same(a: Row, b: Row) {
    if (a === b) return true
    if (a.date !== b.date || a.volume !== b.volume) return false
    const x = values(a), y = values(b)
    return x.every((v, i) => v === y[i]) && fields.every(k => a[k] === b[k])
  }
  /** When a row begins, in seconds. Moves of one moment stay in order. */
  function startOf(list: Row[], i: number) {
    let t = Date.parse(list[i].date) / 1000
    if (setup!.events) for (let j = i - 1; j >= 0 && list[j].date === list[i].date; j--) t += 0.001
    return t
  }
  function send(from: number, list: Row[], smooth: boolean) {
    const each = FIELDS + fields.length
    const wide = new Float64Array((list.length - from) * each)
    let o = 0
    for (let i = from; i < list.length; i++) {
      const r = list[i], v = values(r)
      const t = startOf(list, i)
      if (!v.every(finite) || !finite(t)) continue
      wide[o] = t
      for (let k = 0; k < 4; k++) wide[o + 1 + k] = v[k] as number
      wide[o + 5] = finite(r.volume) ? r.volume : 0
      for (let k = 0; k < fields.length; k++) {
        const x = r[fields[k]]
        wide[o + FIELDS + k] = finite(x) ? x : UNUSED
      }
      o += each
    }
    if (!o) return
    const at = o <= small[1] ? small[0] : alloc(o * 8)
    new Float64Array(blood.memory.buffer, at, o).set(wide.subarray(0, o))
    blood.b_app_rows(...live, ...ink, ...data, ...times, ...packed, ...blocks, at, o, each, +smooth)
    if (at !== small[0]) blood.blood_free(at, o * 8)
  }
  /**
   * Sends what is new. The server's window slides along, so rows that left at the front stay in the chart.
   * Rows with older ones before them start the candles over, in the same place on screen.
   */
  function setRows(next: Row[]) {
    const was = rows
    rows = next
    if (!next.length || next === was) return
    const left = was.findIndex(r => r.date === next[0].date)
    if (left >= 0 && next.length >= was.length - left) {
      let from = 0
      while (from + left < was.length && same(was[from + left], next[from])) from++
      // The newest move goes on, and is named for its newest price. It stays the same move.
      const newest = was.length - 1 - left
      if (setup!.events && from >= newest - 1 && from <= newest) {
        const len = read()[tail], starts = new Float64Array(blood.memory.buffer, ...times)
        for (let i = from; i <= newest; i++) if (len - 1 - newest + i >= 0) starts[len - 1 - newest + i] = startOf(next, i)
      }
      const inserted = setup!.events && from < newest - 1 && from < next.length && was[from + left].date !== next[from].date
      if (!inserted) {
        if (from < next.length) send(from, next, true)
        return
      }
    }
    const added = left < 0 && was.length ? Math.max(0, next.findIndex(r => r.date === was[0].date)) : 0
    blood.b_app_clear(...live, ...packed, -added)
    send(0, next, false)
  }

  /* ---------- how it looks ---------- */

  /** The page's own font. */
  const family = getComputedStyle(host).fontFamily
  let shares: [number, number] = [0.2, 0.2]
  /** Blood lines up text, so it needs to know how wide it is. */
  function letters() {
    paint.save()
    paint.font = `100px ${family}`
    const widths = Array.from({ length: 95 }, (_, i) => paint.measureText(String.fromCharCode(32 + i)).width / 100)
    paint.restore()
    new Float64Array(blood.memory.buffer, small[0], 95).set(widths)
    blood.b_app_font(...ink, small[0], 95)
    digit = Math.max(...widths.slice(16, 26))
  }
  let digit = 0.65
  void document.fonts?.load(`12px ${family}`).then(() => {
    if (gone || !setup) return
    letters()
    look(rows)
    stir()
  })

  let palette: Colors
  /** Shows these rows this way. Only what changed is sent. */
  function update(next: Setup, list: Row[], view: View) {
    const old = setup
    const restart = !old || !rows.length || old.style !== next.style || old.kind !== next.kind || old.bar !== next.bar || old.key !== next.key || old.decimals !== next.decimals || old.scale.log !== next.scale.log
    if (!restart && JSON.stringify(old) === JSON.stringify(next)) {
      setRows(list)
      return stir()
    }
    setup = next
    log = next.scale.log
    canvas.dataset.chartStyle = next.kind ?? (next.style === 'candles' ? 'candlestick' : next.style)
    const { theme: t } = next, candles = next.style === 'candles'
    const all = [...(candles ? [] : [{ key: next.key, color: t.main }]), ...next.lines].slice(0, MOST_LINES)
    const relined = fields.join() !== all.map(l => l.key).join()
    fields = all.map(l => l.key)
    palette = {
      grid: t.edge, up: t.up, down: t.down, cross: `${t.main}2e`, text: t.dim, still: `${t.dim}b0`,
      lines: [...Array.from({ length: MOST_LINES }, (_, i) => (i || candles || !next.kind ? all[i]?.color : '#00000000') ?? '#000000'), next.accent, next.accent, `${t.up}80`, `${t.down}80`],
    }
    if (restart) {
      blood.b_app_start(...live, ...ink, ...packed, devicePixelRatio, 0.6, next.bar, ['candles', 'line', 'area'].indexOf(next.style))
      letters()
      blood.b_app_panels(...live, ...shares)
      // 32 bits hold seven digits. They reach furthest near the newest price, but not when old prices were tiny.
      const closes = list.map(r => values(r)[3]).filter(finite), last = closes[closes.length - 1] ?? 0
      origin = log ? Math.log(last) : Math.min(...closes) > last / 2 ? last : 0
    }
    blood.b_app_kind(...live, +!!next.zero, next.detail)
    look(list)
    new Uint32Array(blood.memory.buffer, small[0], MOST_LINES).set(all.map(l => number(l.color)))
    blood.b_app_lines(...live, +log, ...data, ...packed, ...blocks, small[0], all.length, +(next.volume && candles), candles ? next.rsi : 0)
    blood.b_app_range(...live, +!!next.range, next.range?.[0] ?? 0, next.range?.[1] ?? 0)
    const names = new Uint8Array(blood.memory.buffer, small[0], MOST_LINES * NAME).fill(0)
    all.forEach((l, i) => names.set(new TextEncoder().encode((l.name ?? '').replace(/[^ -~]/g, '')).subarray(0, NAME), i * NAME))
    blood.b_app_names(...ink, small[0], names.length)
    closes = 0
    scale(Date.now() / 1000)
    layout()
    if (restart) {
      rows = list
      send(0, list, false)
      blood.b_app_view(...live, view.count, view.offset, 0)
    } else {
      if (relined) send(0, rows, true)
      setRows(list)
    }
    stir()
  }
  let ticking = 0
  /** Tells Blood how the scale looks, and when the running candle ends. */
  function scale(now: number) {
    const { flip, extras, timeframe } = setup!.scale, counts = !!(extras & EXTRAS.countdown)
    blood.b_app_scale(...live, +flip, extras, closes)
    clearInterval(ticking)
    // A chart at rest counts down too.
    if (counts) ticking = window.setInterval(() => stir(50), 1000)
  }
  function look(list: Row[]) {
    const { theme: t, decimals, suffix, levels, uprights } = setup!
    const widest = Math.max(1, ...list.slice(-600).map(r => Math.abs(Number(values(r)[1])) || 0))
    let chars = Math.floor(widest * 1.02).toLocaleString('en-US').length + (decimals ? decimals + 1 : 0) + suffix.length
    const every = list.map(r => values(r)[3]).filter((v): v is number => finite(v) && v !== 0).map(Math.abs)
    const least = every.reduce((a, b) => Math.min(a, b), Infinity), most = every.reduce((a, b) => Math.max(a, b), 0)
    if (log && least < 0.1) chars = Math.max(chars, 8)
    // The largest change that can come into view.
    if (setup!.scale.extras & EXTRAS.percentage && every.length) chars = Math.max('-100.00%'.length, `${Math.floor(most / least * 100).toLocaleString('en-US')}.00%`.length)
    room = Math.max(46, Math.ceil(chars * 12 * digit) + 11)
    new Float64Array(blood.memory.buffer, small[0], 17).set([
      ...[t.up, t.down, t.dim, t.strong, t.card, t.plain, t.edge, t.edge, t.dim].map(number),
      suffix.charCodeAt(0) || 0, decimals, origin, room, +levels, +uprights, +list.some(r => finite(r.volume) && r.volume % 1 !== 0), +log,
    ])
    blood.b_app_theme(...live, ...ink, small[0], 17)
  }

  /* ---------- frames ---------- */

  function layout() {
    dpr = devicePixelRatio
    width = host.clientWidth
    height = host.clientHeight
    if (!width || !height) return
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    blood.b_app_sharpness(...live, dpr)
    blood.b_live_layout(...live, width, height, 0, 0)
    const across = width + 4
    const larger = (was: number[], n: number, bytes: number) => {
      if (n <= was[1]) return was
      if (was[0]) blood.blood_free(was[0], was[1] * bytes)
      return [alloc(n * bytes), n]
    }
    shapes = larger(shapes, across * 3 * 6, 2)
    lines = larger(lines, across * 16, 4)
    ends = larger(ends, across, 4)
  }

  function draw(ms: number) {
    const now = (performance.timeOrigin + ms) / 1000
    if (setup!.scale.extras & EXTRAS.countdown && now >= closes) scale(now)
    blood.b_app_frame(...live, ...ink, ...data, ...times, ...packed, ...blocks, ...shapes, ...lines, ...ends, now, ...answer)
    const memory = blood.memory.buffer, out = read()
    let at = shapes[0], lineAt = lines[0]
    const plots = Array.from({ length: out[0] }, (_, k): Plot => {
      const [all, pieces, each, x, step, left, top, w, h, color] = out.subarray(HEAD + k * ROW)
      // A kind draws the price itself.
      const count = k || !setup!.kind ? all : 0
      const plot: Plot = { at, shapes: count, plot: count, lineAt, pieces, each, color, walk: [x, step], left, top, inner: [w, h], outer: [w, h] }
      at += all * 12
      lineAt += pieces * 4
      return plot
    })
    const gl = surface(), card = screen()
    if (gl.width < canvas.width || gl.height < canvas.height) {
      // One surface for all charts, as large as the largest.
      card.resize(Math.max(gl.width / dpr, width), Math.max(gl.height / dpr, height))
    }
    recolor(palette)
    card.draw(memory, plots)
    ink2(memory, out[1], gl, out.slice())
  }

  /** The price as one of the chart types in `engine/styles.blood`. */
  function drawKind(out: Float64Array) {
    const { kind, theme: t, look } = setup!, len = out[tail], span = out[5], end = out[tail + 6]
    const [left, top, w, h] = out.subarray(HEAD + 5, HEAD + 9)
    // A few more on both sides, for what reaches in from there.
    const from = Math.max(0, Math.floor(end - span) - 3), to = Math.min(len, Math.ceil(end) + 3), n = to - from
    if (n < 1 || !(w > 0) || !(h > 0)) return
    const all = new Float32Array(blood.memory.buffer, ...data), candles = new Float32Array(5 * n)
    for (let c = 0; c < 5; c++) candles.set(all.subarray(c * CAP + from, c * CAP + to), c * n)
    // The styles take prices, not their logarithms.
    const zero = log ? Math.exp(origin) : origin, plain = (v: number) => (log ? Math.exp(v + origin) - zero : v)
    if (log) for (let i = 0; i < 4 * n; i++) candles[i] = plain(candles[i])
    const f = log ? Math.log : (v: number) => v, low = f(out[tail + 4]), high = f(out[tail + 5])
    let extra: Float32Array | undefined
    if (kind === 'kagi' || kind === 'pnf') {
      extra = new Float32Array(6 * n)
      for (let i = 0; i < n; i++) {
        const r = eventAt(from + i) as { rising?: boolean; thick?: boolean; turn?: number; boxes?: number } | undefined
        extra[n + i] = r?.rising == null ? -1 : +r.rising
        extra[2 * n + i] = +!!r?.thick
        extra[3 * n + i] = r?.turn == null ? UNUSED : r.turn - zero
        extra[4 * n + i] = r?.boxes ?? 1
      }
    }
    const step = w / span, first = Math.max(0, Math.ceil(end - span))
    pen.save()
    pen.beginPath()
    pen.rect(left, top, w, h)
    pen.clip()
    pen.series({
      style: STYLES[kind!], count: n, candles, extra,
      look: [left + (from + 0.5 - (end - span)) * step, step, low, high - low, h, +log, +setup!.scale.flip, zero, dpr, look!.opacity, look!.width * dpr, 0, GRADIENT_ALPHA_MAX, GRADIENT_ALPHA_MIN, 2, plain(all[3 * CAP + Math.min(first, len - 1)])],
      colors: [t.up, t.down, t.main, t.dim, t.dim, t.strong],
      dash: look!.dash?.split(' ').map(v => Number(v) * dpr) ?? [],
    })
    pen.restore()
    pen.flush()
  }

  function ink2(memory: ArrayBuffer, count: number, gl: HTMLCanvasElement, out: Float64Array) {
    const c = paint
    let whole = new Uint32Array(memory, ink[0], MARKS / 4), parts = new Float32Array(memory, ink[0], MARKS / 4)
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.globalAlpha = 1
    c.clearRect(0, 0, canvas.width, canvas.height)
    c.scale(dpr, dpr)
    c.textBaseline = 'middle'
    let font = ''
    for (const front of [false, true]) {
      if (front) {
        if (setup!.kind) {
          drawKind(out)
          memory = blood.memory.buffer
          whole = new Uint32Array(memory, ink[0], MARKS / 4)
          parts = new Float32Array(memory, ink[0], MARKS / 4)
        }
        c.globalAlpha = 1
        c.drawImage(gl, 0, 0, canvas.width, canvas.height, 0, 0, canvas.width / dpr, canvas.height / dpr)
      }
      for (let o = 0; o < count * 9; o += 9) {
        const kind = whole[o]
        if ((kind !== UNDER) !== front) continue
        const x = parts[o + 1], y = parts[o + 2], w = parts[o + 3], h = parts[o + 4], from = whole[o + 7]
        c.fillStyle = css(whole[o + 5])
        c.globalAlpha = parts[o + 6]
        if (kind === UNDER || kind === FRONT) c.fillRect(x, y, w, h)
        else if (kind === DASHES) for (let d = 0; d < w + h; d += from) {
          if (h) c.fillRect(x, y + d, 1 / dpr, 3)
          else c.fillRect(x + d, y, 3, 1 / dpr)
        }
        else if (kind === TEXT) {
          // Setting the font is slow, also to the one it has.
          const next = `${w}px ${family}`
          if (next !== font) c.font = font = next
          c.fillText(String.fromCharCode(...new Uint8Array(memory, ink[0] + MARKS + from, whole[o + 8])), x, y)
        } else {
          c.beginPath()
          if (kind === TAG) c.roundRect(x, y, w, h, 4)
          else c.arc(x, y, w, 0, 7)
          if (kind === RING) {
            c.strokeStyle = c.fillStyle
            c.fillStyle = setup!.theme.card
            c.lineWidth = 2.5
          }
          c.fill()
          if (kind === RING) c.stroke()
        }
      }
    }
  }

  let box: Box = { left: 0, top: 0, width: 0, height: 0 }
  const meter = { frames: 0, spent: 0 }
  function frame(ms: number) {
    if (gone || !visible || !setup || rows.length < 2 || !width) return false
    if (dpr !== devicePixelRatio) layout()
    const began = performance.now()
    draw(ms)
    meter.frames++
    meter.spent += performance.now() - began
    const out = read()
    // The first plot is the price. Blood gives screen pixels, the page places things in its own.
    const [left, top, w, h] = Array.from(out.subarray(HEAD + 5, HEAD + 9), v => v / dpr)
    if (left !== box.left || top !== box.top || w !== box.width || h !== box.height) events.placed((box = { left, top, width: w, height: h }))
    const candle = out[tail + 1]
    if (candle !== hovered) {
      hovered = candle
      events.hover(candle < 0 ? null : setup.events ? eventAt(candle) ?? null : rowAt(new Float64Array(blood.memory.buffer, ...times)[candle]))
    }
    events.drawn()
    const still = Math.abs(out[tail + 2] - out[5]) < out[5] * 0.002
    if (unsaved && still && ms - touched > 220) {
      unsaved = false
      events.moved(view())
    }
    // A live chart always moves: time passes. Others rest when everything is in place.
    return unsaved || performance.now() < until
  }
  /** The row of a candle, for price moves: there the chart has no candles of its own. */
  const eventAt = (candle: number): Row | undefined => rows[candle - (read()[tail] - rows.length)]
  function rowAt(time: number) {
    let lo = 0, hi = rows.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (Date.parse(rows[mid].date) / 1000 < time) lo = mid + 1
      else hi = mid
    }
    return rows[Math.min(lo, rows.length - 1)] ?? null
  }
  function view(): View {
    const out = read(), following = out[7] === 1
    return { count: Math.round(out[5] * 0.93), offset: following ? 0 : Math.max(0, Math.round(out[tail] - out[tail + 6])) }
  }

  /* ---------- mouse, touchpad, touch and keys ---------- */

  const stop = new AbortController()
  const on = <K extends keyof HTMLElementEventMap>(name: K, act: (e: HTMLElementEventMap[K]) => void, passive = true) =>
    host.addEventListener(name, act as EventListener, { signal: stop.signal, passive })
  const at = (e: { clientX: number; clientY: number }) => {
    const b = host.getBoundingClientRect()
    return [e.clientX - b.left, e.clientY - b.top] as const
  }
  const moved = () => {
    touched = performance.now()
    unsaved = true
    stir()
  }
  let scrolled = 0, ours = false
  addEventListener('wheel', e => {
    // A scroll that began on the page keeps scrolling the page, also when the chart passes under the pointer.
    if (e.timeStamp - scrolled > 160) ours = host.contains(e.target as Node)
    scrolled = e.timeStamp
  }, { signal: stop.signal, passive: true, capture: true })
  on('wheel', e => {
    if (!ours || events.busy(e)) return
    e.preventDefault()
    const unit = [1, 16, 400][e.deltaMode]
    blood.b_live_wheel(...live, e.deltaX * unit, e.deltaY * unit, +e.shiftKey, +e.ctrlKey, ...at(e))
    moved()
  }, false)
  // Safari sends a pinch as its own event.
  let pinched = 1
  for (const name of ['gesturestart', 'gesturechange']) {
    host.addEventListener(name, event => {
      const e = event as Event & { scale: number; clientX: number; clientY: number }
      e.preventDefault()
      if (name === 'gesturechange') blood.b_live_zoom(...live, pinched / e.scale, ...at(e))
      pinched = e.scale
      moved()
    }, { signal: stop.signal })
  }
  let dragging = 0
  on('pointerdown', e => {
    if (e.button || events.busy(e)) return
    host.setPointerCapture(e.pointerId)
    blood.b_live_down(...live, e.pointerId, ...at(e))
    dragging++
    stir()
  })
  on('pointermove', e => {
    host.style.cursor = CURSORS[blood.b_live_move(...live, e.pointerId, ...at(e), e.timeStamp)]
    if (dragging) moved()
    else stir()
  })
  for (const name of ['pointerup', 'pointercancel'] as const) {
    on(name, e => {
      dragging = Math.max(0, dragging - 1)
      blood.b_live_up(...live, e.pointerId, e.timeStamp, +(e.pointerType === 'touch'))
      stir(1500)
    })
  }
  on('pointerleave', () => {
    blood.b_live_leave(...live)
    stir()
  })
  on('dblclick', e => {
    if (events.busy(e)) return
    blood.b_live_now(...live)
    unsaved = false
    stir()
    events.reset()
  })
  on('keydown', e => {
    if (events.busy(e)) return
    const far = e.shiftKey ? 0.5 : 0.1, zoom = (by: number) => blood.b_live_zoom(...live, by, 1e6, 0)
    if (e.key === 'ArrowLeft') blood.b_live_pan(...live, -far)
    else if (e.key === 'ArrowRight') blood.b_live_pan(...live, far)
    else if (e.key === '+' || e.key === '=' || e.key === 'ArrowUp') zoom(0.8)
    else if (e.key === '-' || e.key === 'ArrowDown') zoom(1.25)
    else if (e.key === 'End' || e.key === 'Home') blood.b_live_now(...live)
    else return
    e.preventDefault()
    moved()
  }, false)

  const sized = new ResizeObserver(() => {
    if (!setup) return
    layout()
    // Resizing clears the canvas, so draw before the browser shows it empty.
    if (visible && rows.length > 1 && width) draw(performance.now())
    stir()
  })
  sized.observe(host)
  const seen = new IntersectionObserver(([x]) => {
    visible = x.isIntersecting
    stir()
  })
  seen.observe(host)
  document.addEventListener('visibilitychange', () => stir(), { signal: stop.signal })

  return {
    update,
    /** Newer rows for the same chart. */
    rows(list: Row[]) {
      if (!setup) return
      setRows(list)
      stir()
    },
    /** Glides to another part of the history. */
    show(view: View) {
      unsaved = false
      blood.b_app_view(...live, view.count, view.offset, 1)
      stir()
    },
    /** How much of the height volume and RSI take. */
    panels(volume: number, rsi: number) {
      shares = [volume, rsi]
      blood.b_app_panels(...live, volume, rsi)
      stir()
    },
    /** Shows this price range, or fits the prices again. */
    range(range: [number, number] | null) {
      blood.b_app_range(...live, +!!range, range?.[0] ?? 0, range?.[1] ?? 0)
      stir()
    },
    /** The view in numbers, also for tests. */
    get state() {
      const out = read()
      return {
        ...view(), width, height, box, candles: out[tail], end: out[tail + 6], span: out[5], newest: out[tail + 3], low: out[tail + 4], high: out[tail + 5],
        following: out[7] === 1, magnet: out[9], x: out[10], y: out[11], trading, log, flip: !!setup?.scale.flip,
      }
    },
    /** The newest candle as built from trades, and as shown, for tests. */
    studySource() {
      if (!setup || setup.style !== 'candles' || setup.events) return
      const out = read(), n = out[tail], end = out[tail + 6]
      const dates = new Float64Array(blood.memory.buffer, ...times)
      return {
        n, start: end - out[5], end, left: box.left, width: box.width, capacity: CAP, offset: 0,
        values: new Float32Array(blood.memory.buffer, ...data),
        price: (value: number) => log ? Math.exp(value + origin) : value + origin,
        seconds: (i: number) => dates[i],
        extra: (i: number, field: string) => {
          const row = rows[rows.length - n + i]
          return row && Date.parse(row.date) / 1000 === dates[i] ? row[field] : undefined
        },
      }
    },
    get candles() {
      const real = (v: number) => (log ? Math.exp(v + origin) : v + origin)
      const len = read()[tail], d = new Float32Array(blood.memory.buffer, ...data), t = new Float64Array(blood.memory.buffer, ...times)
      return Array.from({ length: Math.min(len, 60) }, (_, k) => {
        const i = len - Math.min(len, 60) + k
        return { time: t[i], open: real(d[i]), high: real(d[CAP + i]), low: real(d[2 * CAP + i]), close: real(d[3 * CAP + i]), volume: d[4 * CAP + i] }
      })
    },
    meter,
    destroy() {
      gone = true
      clearInterval(ticking)

      sleep(frame)
      stop.abort()
      sized.disconnect()
      seen.disconnect()
      canvas.remove()
      for (const [at, bytes] of mine) blood.blood_free(at, bytes)
      for (const [[at, n], bytes] of [[shapes, 2], [lines, 4], [ends, 4]] as const) if (at) blood.blood_free(at, n * bytes)
    },
  }
}