import { bloodStatus, theEngine } from './engine'
import { penGpu, SHEET } from './penGpu'
import { boxed, CLOSE, CURVE, LINE, MOVE, oval, PenPath, START, type Sink } from './penPath'

/**
 * Draws with Blood what the charts would draw with the browser's canvas. `Pen` takes the same calls as a
 * canvas context, for the parts that the charts use. The shapes come from `engine/pen.blood`.
 */

const FILL = 5, FADE = 6, STROKE = 7, BOX = 8, CLIP = 9, LETTER = 11
const TAKES = [0, 2, 2, 6, 0]
type Rgba = readonly [number, number, number, number]

let probe: CanvasRenderingContext2D
const colors = new Map<string, Rgba>()
/** Any CSS colour as numbers from 0 to 1. */
export function rgba(css: string): Rgba {
  let c = colors.get(css)
  if (c) return c
  probe ??= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })!
  probe.clearRect(0, 0, 1, 1)
  probe.fillStyle = '#000'
  probe.fillStyle = css
  // Without its own transparency first: one pixel holds few shades of faint colours.
  const hex = /^#(..)(..)(..)$/.exec(probe.fillStyle), rgb = /^rgba\((\d+), (\d+), (\d+), ([\d.e-]+)\)$/.exec(probe.fillStyle)
  const wide = /^color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.e-]+))?\)$/.exec(probe.fillStyle)
  if (hex) c = [1, 2, 3].map(i => parseInt(hex[i], 16) / 255).concat(1) as unknown as Rgba
  else if (rgb) c = [Number(rgb[1]) / 255, Number(rgb[2]) / 255, Number(rgb[3]) / 255, Number(rgb[4])]
  else if (wide) c = [Number(wide[1]), Number(wide[2]), Number(wide[3]), Number(wide[4] ?? 1)]
  else {
    probe.fillRect(0, 0, 1, 1)
    const d = probe.getImageData(0, 0, 1, 1).data
    c = [d[0] / 255, d[1] / 255, d[2] / 255, d[3] / 255]
  }
  if (colors.size > 4000) colors.clear()
  colors.set(css, c)
  return c
}

/* ---------- shared: the graphics card, memory and letters ---------- */

let card: ReturnType<typeof penGpu> | undefined
const spaces = { tape: [0, 0], points: [0, 0], prims: [0, 0], verts: [0, 0], ops: [0, 0], counts: [0, 0] }
/** Room for `n` values of 4 bytes. */
function space(name: keyof typeof spaces, n: number) {
  const s = spaces[name]
  if (s[1] >= n) return s as [number, number]
  const { blood, alloc } = theEngine(), want = Math.ceil(n * 1.5)
  if (s[0]) blood.blood_free(s[0], s[1] * 4)
  return (spaces[name] = [alloc(want * 4), want]) as [number, number]
}

interface Word { x: number; y: number; w: number; h: number; left: number; up: number; width: number; own: boolean }
const words = new Map<string, Word>()
let shelf = { x: 0, y: 0, h: 0 }, sheets = 0
const PAD = 2
const scratch = document.createElement('canvas')
const writer = () => scratch.getContext('2d')!
/** A word in the texture, written at this size. Undefined when the texture is full. */
function word(text: string, face: string, points: number, middle: boolean): Word | undefined {
  const key = `${face}|${points}|${middle}|${text}`
  let found = words.get(key)
  if (found) return found
  let c = writer()
  const own = `${face.replace(/[\d.]+px/, `${points}px`)}`
  c.font = own
  const m = c.measureText(text), left = Math.ceil(Math.max(0, m.actualBoundingBoxLeft)) + PAD
  const w = Math.min(SHEET, Math.ceil(Math.max(m.width, m.actualBoundingBoxRight)) + left + PAD), h = Math.ceil(points * 1.7), up = Math.round(h * (middle ? 0.5 : 0.72))
  if (shelf.x + w > SHEET) shelf = { x: 0, y: shelf.y + shelf.h, h: 0 }
  if (shelf.y + h > SHEET) return
  scratch.width = w
  scratch.height = h
  c = writer()
  c.font = own
  c.fillStyle = '#fff'
  c.textBaseline = middle ? 'middle' : 'alphabetic'
  c.fillText(text, left, up)
  card!.word(shelf.x, shelf.y, scratch)
  found = { x: shelf.x, y: shelf.y, w, h, left, up, width: m.width, own: /\p{Emoji_Presentation}/u.test(text) }
  shelf.x += w
  shelf.h = Math.max(shelf.h, h)
  words.set(key, found)
  return found
}
function newSheet() {
  words.clear()
  shelf = { x: 0, y: 0, h: 0 }
  sheets++
}
const tables = new Map<string, { sheet: number; list: Float32Array<ArrayBuffer> }>()
/** Every letter from space to ~, and the times sign, for text that Blood writes itself. */
function table(font: string, points: number, before: () => void) {
  const key = `${font}|${points}`, old = tables.get(key)
  if (old?.sheet === sheets) return old.list
  const make = () => {
    const list = new Float32Array(1 + 96 * 5)
    for (let i = 0; i < 96; i++) {
      const w = word(i === 95 ? '×' : String.fromCharCode(32 + i), font, points, true)
      if (!w) return
      list[0] = w.h
      list.set([(w.x + w.left - PAD) / SHEET, w.y / SHEET, (w.x + w.left + w.width + PAD) / SHEET, (w.y + w.h) / SHEET, w.width], 1 + i * 5)
    }
    return list
  }
  let list = make()
  if (!list) {
    before()
    newSheet()
    list = make()!
  }
  tables.set(key, { sheet: sheets, list })
  return list
}

/* ---------- the pen ---------- */

class Fade {
  stops: [number, string][] = []
  readonly top: number
  readonly bottom: number
  constructor(top: number, bottom: number) {
    this.top = top
    this.bottom = bottom
  }
  addColorStop(at: number, color: string) { this.stops.push([at, color]) }
}
const defaultFont = () => getComputedStyle(document.documentElement).getPropertyValue('--type-body').trim() || document.createElement('canvas').getContext('2d')!.font
const fresh = (font = defaultFont()) => ({
  a: 1, b: 0, c: 0, d: 1, e: 0, f: 0, globalAlpha: 1, fillStyle: '#000' as string | Fade, strokeStyle: '#000' as string | Fade, lineWidth: 1,
  lineCap: 'butt', lineJoin: 'miter', dash: [] as number[], font, textAlign: 'start', textBaseline: 'alphabetic',
  shadowBlur: 0, shadowColor: '#000', clip: null as null | readonly [number, number, number, number],
})
const CAPS = ['butt', 'round', 'square']

/** Series for `engine/styles.blood`. Prices, places and colours are explained there. */
export interface Series {
  style: number
  look: number[]
  candles: Float32Array
  count: number
  colors: string[]
  dash: number[]
  extra?: Float32Array
  bins?: Float32Array
  names?: Uint8Array
  /** Letters in the chart, in CSS pixels. */
  letters?: Pick<CanvasRenderingContext2D, 'font'> & { points: number }
}

export class Pen implements Sink {
  private s = fresh()
  private stack: ReturnType<typeof fresh>[] = []
  private path: number[] = []
  private tape = new Float32Array(4096)
  private used = 0
  private clipped: string | null = null
  private wipe = false
  readonly target: CanvasRenderingContext2D
  /** Set to false for text that glides. */
  snap = true
  readonly canvas: HTMLCanvasElement
  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    this.target = canvas.getContext('2d')!
  }

  get globalAlpha() { return this.s.globalAlpha } set globalAlpha(v) { if (v >= 0 && v <= 1) this.s.globalAlpha = v }
  get fillStyle() { return this.s.fillStyle } set fillStyle(v) { this.s.fillStyle = v }
  get strokeStyle() { return this.s.strokeStyle } set strokeStyle(v) { this.s.strokeStyle = v }
  get lineWidth() { return this.s.lineWidth } set lineWidth(v) { if (v > 0) this.s.lineWidth = v }
  get lineCap() { return this.s.lineCap } set lineCap(v) { this.s.lineCap = v }
  get lineJoin() { return this.s.lineJoin } set lineJoin(v) { this.s.lineJoin = v }
  get font() { return this.s.font } set font(v) { this.s.font = v }
  get textAlign() { return this.s.textAlign } set textAlign(v) { this.s.textAlign = v }
  get textBaseline() { return this.s.textBaseline } set textBaseline(v) { this.s.textBaseline = v }
  get shadowBlur() { return this.s.shadowBlur } set shadowBlur(v) { this.s.shadowBlur = v }
  get shadowColor() { return this.s.shadowColor } set shadowColor(v) { this.s.shadowColor = v }
  setLineDash(d: number[]) { this.s.dash = d.length % 2 ? [...d, ...d] : [...d] }

  save() { this.stack.push({ ...this.s }) }
  restore() { this.s = this.stack.pop() ?? this.s }
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number) { Object.assign(this.s, { a, b, c, d, e, f }) }
  resetTransform() { this.setTransform(1, 0, 0, 1, 0, 0) }
  translate(x: number, y: number) {
    this.s.e += this.s.a * x + this.s.c * y
    this.s.f += this.s.b * x + this.s.d * y
  }
  scale(x: number, y: number) {
    this.s.a *= x
    this.s.b *= x
    this.s.c *= y
    this.s.d *= y
  }
  private X(x: number, y: number) { return this.s.a * x + this.s.c * y + this.s.e }
  private Y(x: number, y: number) { return this.s.b * x + this.s.d * y + this.s.f }
  private get size() { return Math.hypot(this.s.a, this.s.b) }

  /* the tape */

  private put(...v: number[]) {
    this.room(v.length)
    this.tape.set(v, this.used)
    this.used += v.length
  }
  private room(n: number) {
    if (this.used + n <= this.tape.length) return
    const more = new Float32Array(Math.max(this.tape.length * 2, this.used + n))
    more.set(this.tape.subarray(0, this.used))
    this.tape = more
  }
  private inside() {
    const c = this.s.clip, key = c ? c.join() : ''
    if (this.clipped === key) return
    this.clipped = key
    this.put(CLIP, ...(c ?? [0, 0, 16384, 16384]))
  }
  private tint(style: string | Fade, more = 1): Rgba {
    const [r, g, b, a] = rgba(style instanceof Fade ? style.stops[0]?.[1] ?? '#000' : style), alpha = a * this.s.globalAlpha * more
    return [r * alpha, g * alpha, b * alpha, alpha]
  }

  /* paths */

  beginPath() { this.path = [] }
  move(x: number, y: number) { if (Number.isFinite(x + y)) this.path.push(MOVE, this.X(x, y), this.Y(x, y)) }
  line(x: number, y: number) { if (Number.isFinite(x + y)) this.path.push(this.path.length ? LINE : MOVE, this.X(x, y), this.Y(x, y)) }
  curve(a: number, b: number, c: number, d: number, x: number, y: number) { if (Number.isFinite(a + b + c + d + x + y)) this.path.push(CURVE, this.X(a, b), this.Y(a, b), this.X(c, d), this.Y(c, d), this.X(x, y), this.Y(x, y)) }
  close() { if (this.path.length) this.path.push(CLOSE) }
  moveTo(x: number, y: number) { this.move(x, y) }
  lineTo(x: number, y: number) { this.line(x, y) }
  bezierCurveTo(a: number, b: number, c: number, d: number, x: number, y: number) { this.curve(a, b, c, d, x, y) }
  closePath() { this.close() }
  rect(x: number, y: number, w: number, h: number) { boxed(this, x, y, w, h) }
  roundRect(x: number, y: number, w: number, h: number, r: number) { boxed(this, x, y, w, h, r) }
  arc(x: number, y: number, r: number, from: number, to: number) { oval(this, x, y, r, r, 0, from, to, this.path.length > 0) }
  ellipse(x: number, y: number, rx: number, ry: number, turn: number, from: number, to: number) { oval(this, x, y, rx, ry, turn, from, to, this.path.length > 0) }
  private placed(p?: PenPath) {
    if (!p) return this.path
    const out: number[] = [], l = p.list
    for (let i = 0; i < l.length;) {
      const op = l[i++], end = i + TAKES[op]
      out.push(op)
      for (; i < end; i += 2) out.push(this.X(l[i], l[i + 1]), this.Y(l[i], l[i + 1]))
    }
    return out
  }
  private write(path: number[]) {
    this.inside()
    this.room(path.length + 1)
    this.tape[this.used++] = START
    this.tape.set(path, this.used)
    this.used += path.length
  }
  /** Clips to the box around the path. The charts only clip to boxes. */
  clip(p?: PenPath) {
    const path = this.placed(p), c = this.s.clip
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (let i = 0; i < path.length;) {
      const end = i + 1 + TAKES[path[i]]
      for (i++; i < end; i += 2) {
        x0 = Math.min(x0, path[i]); x1 = Math.max(x1, path[i])
        y0 = Math.min(y0, path[i + 1]); y1 = Math.max(y1, path[i + 1])
      }
    }
    this.s.clip = [Math.max(x0, c?.[0] ?? 0), Math.max(y0, c?.[1] ?? 0), Math.min(x1, c?.[2] ?? 16384), Math.min(y1, c?.[3] ?? 16384)]
  }
  fill(p?: PenPath) {
    const path = this.placed(p), style = this.s.fillStyle
    if (!path.length) return
    if (this.s.shadowBlur) this.glow(path)
    this.write(path)
    if (style instanceof Fade && style.stops.length > 1) {
      const [, last] = style.stops[style.stops.length - 1]
      this.put(FADE, this.Y(0, style.top), this.Y(0, style.bottom), ...this.tint(style), ...this.tint(last))
    } else this.put(FILL, ...this.tint(style))
  }
  /** A soft edge around a shape, as a few wide lines. */
  private glow(path: number[]) {
    const wide = this.s.shadowBlur * 2 * this.size, color = this.tint(this.s.shadowColor, 0.12)
    for (let i = 5; i > 0; i--) {
      this.write(path)
      this.put(STROKE, (wide * i) / 5, 1, 1, ...color, 0, 0, 0, 0, 0, 0, 0, 0, 0)
    }
  }
  stroke(p?: PenPath) {
    const path = this.placed(p)
    if (path.length) this.line_(path)
  }
  private line_(path: number[]) {
    const { lineWidth, lineCap, lineJoin, dash, strokeStyle } = this.s, size = this.size
    this.write(path)
    const d = dash.slice(0, 8).map(v => v * size)
    this.put(STROKE, lineWidth * size, CAPS.indexOf(lineCap), lineJoin === 'miter' ? 0 : 1, ...this.tint(strokeStyle), d.length, ...Array.from({ length: 8 }, (_, i) => d[i] ?? 0))
  }
  fillRect(x: number, y: number, w: number, h: number) {
    if (this.s.b || this.s.c || this.s.fillStyle instanceof Fade) {
      const kept = this.path
      this.path = []
      this.rect(x, y, w, h)
      this.fill()
      this.path = kept
      return
    }
    const a = this.X(x, y), b = this.Y(x, y), c = this.X(x + w, y + h), d = this.Y(x + w, y + h)
    if (!Number.isFinite(a + b + c + d)) return
    this.inside()
    this.put(BOX, Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d), ...this.tint(this.s.fillStyle))
  }
  strokeRect(x: number, y: number, w: number, h: number) {
    const kept = this.path
    this.path = []
    this.rect(x, y, w, h)
    this.line_(this.path)
    this.path = kept
  }
  clearRect(x: number, y: number, w: number, h: number) {
    // The charts clear everything before they paint.
    if (this.X(x, y) > 0.5 || this.Y(x, y) > 0.5 || this.X(x + w, y + h) < this.canvas.width - 0.5 || this.Y(x + w, y + h) < this.canvas.height - 0.5) return
    this.used = 0
    this.clipped = null
    this.wipe = true
  }
  createLinearGradient(_x0: number, y0: number, _x1: number, y1: number) { return new Fade(y0, y1) }

  /* text and pictures */

  measureText(text: string) {
    this.target.font = this.s.font
    return this.target.measureText(text)
  }
  fillText(text: string, x: number, y: number, room = Infinity) {
    if (!text) return
    const { font, textAlign } = this.s, size = this.size
    ready()
    // Sizes in half pixels, so that a slow zoom does not fill the texture.
    const exact = Number(/([\d.]+)px/.exec(font)?.[1] ?? 10) * size, points = Math.max(1, Math.round(exact * 2) / 2)
    const middle = this.s.textBaseline === 'middle'
    let w = word(text, font, points, middle)
    if (!w) {
      this.flush()
      newSheet()
      w = word(text, font, points, middle)
      if (!w) return
    }
    const fit = exact / points, squeeze = fit * Math.min(1, (room * size) / (w.width * fit))
    const share = textAlign === 'center' ? 0.5 : textAlign === 'right' || textAlign === 'end' ? 1 : 0
    let left = this.X(x, y) - w.width * squeeze * share - w.left * squeeze, top = this.Y(x, y) - w.up * fit
    if (this.snap) {
      left = Math.round(left)
      top = Math.round(top)
    }
    this.inside()
    this.put(LETTER, left, top, left + w.w * squeeze, top + w.h * fit, w.x / SHEET, w.y / SHEET, (w.x + w.w) / SHEET, (w.y + w.h) / SHEET, ...this.tint(this.s.fillStyle), +w.own)
  }
  drawImage(image: HTMLCanvasElement, ...at: number[]) {
    pens.get(image)?.flush()
    this.flush()
    const c = this.target, { a, b, c: k, d, e, f, clip, globalAlpha } = this.s
    c.save()
    c.resetTransform()
    if (clip) {
      c.beginPath()
      c.rect(clip[0], clip[1], clip[2] - clip[0], clip[3] - clip[1])
      c.clip()
    }
    c.setTransform(a, b, k, d, e, f)
    c.globalAlpha = globalAlpha
    ;(c.drawImage as (...v: unknown[]) => void)(image, ...at)
    c.restore()
  }

  /* chart types */

  /** Draws a series with `engine/styles.blood`, over the whole canvas. */
  series(x: Series) {
    const { blood, alloc } = theEngine()
    ready()
    this.inside()
    const letters = x.letters ? table(x.letters.font, x.letters.points, () => this.flush()) : new Float32Array(0)
    const own: [number, number][] = []
    const send = (list: ArrayLike<number>, bytes: 1 | 4 | 8): [number, number] => {
      if (!list.length) return [16, 0]
      const at = alloc(list.length * bytes)
      own.push([at, list.length * bytes])
      new ({ 1: Uint8Array, 4: Float32Array, 8: Float64Array }[bytes])(blood.memory.buffer, at, list.length).set(list)
      return [at, list.length]
    }
    const count = space('counts', 4)
    const args = [
      ...send(x.look, 8), ...send(x.candles, 4), x.count, ...send(x.colors.flatMap(c => [...rgba(c)]), 4), ...send(x.dash, 8), ...send(x.extra ?? [], 4),
      ...send(x.bins ?? [], 4), ...send(x.names ?? [], 1), ...send(letters, 4),
    ]
    let want = 2048 + x.count * 40
    for (;;) {
      const out = space('tape', want)
      if (!blood.b_style_draw(x.style, ...args, ...out, count[0], 1)) {
        const used = new Uint32Array(blood.memory.buffer, count[0], 1)[0]
        this.room(used)
        this.tape.set(new Float32Array(blood.memory.buffer, out[0], used), this.used)
        this.used += used
        break
      }
      want = out[1] * 2
      if (want > 6e7) break
    }
    for (const [at, bytes] of own) blood.blood_free(at, bytes)
  }

  /** Shows everything drawn so far. */
  flush() {
    const c = this.target, { width: w, height: h } = this.canvas
    if (!this.used && !this.wipe) return
    c.save()
    c.resetTransform()
    c.globalAlpha = 1
    if (this.wipe) c.clearRect(0, 0, w, h)
    this.wipe = false
    if (this.used && w && h) {
      const { blood } = theEngine(), gl = ready(), tape = space('tape', this.used)
      new Float32Array(blood.memory.buffer, tape[0], this.used).set(this.tape.subarray(0, this.used))
      const count = space('counts', 4)
      let more = 1, full = 1
      while (full === 1 && more < 5000) {
        const args = [tape[0], this.used, ...space('points', this.used * 6 * more + 900), ...space('prims', this.used * 3 * more + 1300), ...space('verts', this.used * 3 * more + 1200), ...space('ops', this.used * more + 90), count[0], 3]
        full = blood.b_pen_run(...args)
        more *= 4
      }
      const memory = blood.memory.buffer
      gl.draw(w, h, memory, spaces.prims[0], spaces.verts[0], spaces.ops[0], new Uint32Array(memory, count[0], 3))
      c.drawImage(gl.canvas, 0, 0, w, h, 0, 0, w, h)
      this.canvas.dataset.engine = 'blood'
    }
    c.restore()
    this.used = 0
    this.clipped = null
  }
}

function ready() {
  if (card?.lost()) {
    card = undefined
    newSheet()
  }
  return (card ??= penGpu())
}

const pens = new WeakMap<HTMLCanvasElement, Pen>()
/** A context for this canvas: Blood's, or the browser's where Blood cannot run. */
export function contextOf(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
  if (!bloodStatus.get()) return canvas.getContext('2d')
  let pen = pens.get(canvas)
  if (!pen) pens.set(canvas, (pen = new Pen(canvas)))
  return pen as unknown as CanvasRenderingContext2D
}
export const penOf = (ctx: CanvasRenderingContext2D) => ((ctx as unknown) instanceof Pen ? (ctx as unknown as Pen) : undefined)
/** An empty path that this context can draw and clip to. */
export const pathFor = (ctx: CanvasRenderingContext2D) => (penOf(ctx) ? new PenPath() : new Path2D()) as Path2D
/** Shows what was drawn. The browser's own context has done so already. */
export const show = (ctx: CanvasRenderingContext2D) => penOf(ctx)?.flush()
export { PenPath }
