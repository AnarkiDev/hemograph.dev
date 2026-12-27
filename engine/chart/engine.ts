import wasmUrl from '../blood_charts.wasm'
import { gpu, type Colors } from '../gpu'

/** Loads the Blood engine once, and runs one drawing clock and one graphics card connection for all charts. */

type N = number
interface Calls {
  memory: WebAssembly.Memory
  __wasm_call_ctors(): void
  blood_alloc(bytes: N, align: N): N
  blood_free(at: N, bytes: N): void
  b_live_sizes(out: N, n: N): void
  b_live_layout(live: N, n: N, wide: N, high: N, first: N, all: N): void
  b_live_wheel(live: N, n: N, dx: N, dy: N, shift: N, pinch: N, x: N, y: N): void
  b_live_zoom(live: N, n: N, by: N, x: N, y: N): void
  b_live_pan(live: N, n: N, share: N): void
  b_live_now(live: N, n: N): void
  b_live_down(live: N, n: N, id: N, x: N, y: N): void
  b_live_move(live: N, n: N, id: N, x: N, y: N, ms: N): N
  b_live_up(live: N, n: N, id: N, ms: N, touch: N): void
  b_live_leave(live: N, n: N): void
  b_app_start(...args: N[]): void
  b_app_theme(...args: N[]): void
  b_app_lines(...args: N[]): void
  b_app_clear(...args: N[]): void
  b_app_rows(...args: N[]): N
  b_app_feed(live: N, n: N, on: N, since: N): void
  b_app_trade(...args: N[]): void
  b_app_quote(...args: N[]): void
  b_app_view(live: N, n: N, count: N, offset: N, glide: N): void
  b_app_font(ink: N, one: N, widths: N, n: N): void
  b_app_panels(live: N, n: N, volume: N, rsi: N): void
  b_app_sharpness(live: N, n: N, dpr: N): void
  b_app_range(live: N, n: N, fixed: N, low: N, top: N): void
  b_app_frame(...args: N[]): void
  b_app_kind(live: N, n: N, zero: N, detail: N): void
  b_app_scale(live: N, n: N, flip: N, extras: N, closes: N): void
  b_app_names(ink: N, one: N, names: N, n: N): void
  b_app_events(...args: N[]): N
  b_pen_run(...args: N[]): N
  b_style_draw(...args: N[]): N
}
export interface Engine { blood: Calls; alloc(bytes: number): number; screen(): ReturnType<typeof gpu>; surface(): HTMLCanvasElement; recolor(colors: Colors): void }

let state: 'new' | 'loading' | 'ready' | 'failed' = 'new'
let engine: Engine | undefined
const listeners = new Set<() => void>()
const set = (next: typeof state) => {
  state = next
  listeners.forEach(tell => tell())
}

/** For React: whether Blood can draw. Asking for it loads it. */
export const bloodStatus = {
  subscribe(tell: () => void) {
    listeners.add(tell)
    if (state === 'new') void load()
    return () => void listeners.delete(tell)
  },
  get: () => state === 'ready',
}
/** Whether Blood can draw. Loads it, and paints again when it is there. */
export const theEngine = () => engine!

function fail(why: unknown) {
  // The charts fall back to the canvas renderer.
  console.warn('Blood charts are off:', why)
  set('failed')
}

export async function load() {
  state = 'loading'
  try {
    // For comparing, and for tests of the canvas renderer.
    if (localStorage.getItem('chart-engine') === 'canvas') return set('failed')
    if (typeof WebAssembly === 'undefined' || typeof WebGL2RenderingContext === 'undefined') return set('failed')
    const { instance } = await WebAssembly.instantiateStreaming(fetch(wasmUrl))
    const blood = instance.exports as unknown as Calls
    blood.__wasm_call_ctors()
    let canvas: HTMLCanvasElement, screen: ReturnType<typeof gpu> | undefined, dpr = 0, painted: Colors | undefined
    const ready = () => {
      if (screen && dpr === devicePixelRatio) return
      dpr = devicePixelRatio
      painted = undefined
      canvas = document.createElement('canvas')
      canvas.addEventListener('webglcontextlost', () => fail('the graphics card was reset'), { once: true })
      screen = gpu(canvas, true)
    }
    ready()
    engine = {
      blood,
      alloc(bytes) {
        const at = blood.blood_alloc(bytes, 16) >>> 0
        if (!at) throw Error('Blood is out of memory')
        return at
      },
      screen: () => (ready(), screen!),
      surface: () => (ready(), canvas),
      recolor(colors) {
        if (painted !== colors) screen!.recolor((painted = colors))
      },
    }
    set('ready')
  } catch (e) {
    fail(e)
  }
}

/* ---------- one clock for all charts ---------- */

/** Draws, and tells whether it wants the next frame too. */
type Drawer = (ms: number) => boolean
const awake = new Set<Drawer>()
let frame = 0
function run(ms: number) {
  frame = 0
  for (const draw of [...awake]) {
    let more = false
    try {
      more = draw(ms)
    } catch (e) {
      awake.clear()
      return fail(e)
    }
    if (!more) awake.delete(draw)
  }
  if (awake.size) frame = requestAnimationFrame(run)
}
export function wake(draw: Drawer) {
  awake.add(draw)
  frame ||= requestAnimationFrame(run)
}
export const sleep = (draw: Drawer) => void awake.delete(draw)
