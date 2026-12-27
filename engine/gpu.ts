
/** Draws what Blood wrote into its memory, with WebGL2. All charts share one canvas. */

const SHAPE = 12 // bytes for each shape
const PIECE = 4 // bytes for each line piece
const GLYPHS = '0123456789.-'

const HEAD = `#version 300 es
uniform vec2 size;
uniform vec2 origin;
uniform vec4 palette[21];
vec4 place(vec2 p) {
  vec2 clip = (p + origin) / size * 2.0 - 1.0;
  return vec4(clip.x, -clip.y, 0.0, 1.0);
}`

/** Rectangles and digits. */
const SHAPES = [
  HEAD + `
layout(location=0) in vec4 box;
layout(location=1) in vec2 info;
uniform vec4 textColor;
out vec4 color;
out vec3 uv;
#ifdef SOFT
out vec2 at;
flat out vec4 edges;
#endif
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  bool glyph = info.y == 2.0;
  uv = glyph ? vec3((info.x + corner.x) / 12.0, corner.y, 1.0) : vec3(0.0);
  color = glyph ? textColor : palette[int(info.x)];
  vec4 r = box * 0.125 + vec4(4000.0, 0.0, 4000.0, 0.0); // SHIFT in charts.blood
#ifdef SOFT
  // One pixel larger all round. The other shader draws parts of pixels at the edges.
  edges = r;
  at = mix(r.xy - 1.0, r.zw + 1.0, corner);
  gl_Position = place(at);
#else
  gl_Position = place(mix(r.xy, r.zw, corner));
#endif
}`,
  `#version 300 es
precision highp float;
in vec4 color;
in vec3 uv;
#ifdef SOFT
in vec2 at;
flat in vec4 edges;
#endif
uniform sampler2D glyphs;
out vec4 result;
void main() {
  result = color * (uv.z == 1.0 ? texture(glyphs, uv.xy).a : 1.0);
#ifdef SOFT
  vec2 part = clamp(min(edges.zw, at + 0.5) - max(edges.xy, at - 0.5), 0.0, 1.0);
  result *= part.x * part.y;
#endif
}`,
] as const

/** Indicator lines. x and the colour come from the position in the list. */
const LINES = [
  HEAD + `
layout(location=0) in ivec2 y;
uniform float dpr;
uniform vec2 walk; // x of the first piece, distance between pieces
uniform int each; // pieces in each line
uniform int first; // colour of the first line
flat out vec4 color;
out float side;
void main() {
  // Pieces come four lines at a time, column by column.
  int k = (gl_InstanceID >> 2) % each;
  float x = walk.x + float(k) * walk.y;
  vec2 a = vec2((y.x & 1) == 1 ? x - walk.y : x, float(y.x) * 0.125);
  vec2 b = vec2(x, float(y.y) * 0.125);
  vec2 d = b - a;
  float len = length(d);
  vec2 dir = len > 0.0 ? d / len : vec2(1.0, 0.0);
  side = float((gl_VertexID >> 1) * 2 - 1) * (0.5 * dpr + 1.0);
  color = palette[first + ((gl_InstanceID / (4 * each)) * 4 + (gl_InstanceID & 3)) % 12];
  gl_Position = place(mix(a, b, float(gl_VertexID & 1)) + vec2(-dir.y, dir.x) * side);
}`,
  `#version 300 es
precision highp float;
flat in vec4 color;
in float side;
uniform float dpr;
out vec4 result;
void main() { result = color * clamp(0.5 * dpr + 0.5 - abs(side), 0.0, 1.0); }`,
] as const

/** Colours as #rrggbb, or #rrggbbaa for see-through ones. */
export interface Colors { grid: string; up: string; down: string; cross: string; text: string; /** Candles that end where they began, when they have their own colour. */ still?: string; lines: string[] }

function rgb(hex: string) {
  const [r, g, b, a] = [1, 3, 5, 7].map(i => parseInt(hex.slice(i, i + 2) || 'ff', 16) / 255)
  return [r * a, g * a, b * a, a]
}

/** One chart in Blood's memory. Lengths and positions on the canvas are in device pixels. */
export interface Plot {
  /** Address and number of shapes. The first `plot` are candles and grid, the rest labels. */
  at: number
  shapes: number
  plot: number
  /** Address and number of line pieces, and how many each line has. */
  lineAt: number
  pieces: number
  each: number
  /** Colour number of the first line: 4 basic colours come before the lines. */
  color: number
  /** x of the first piece and the distance between pieces. */
  walk: [number, number]
  left: number
  top: number
  /** Size of the area with candles, and of the whole chart. */
  inner: [number, number]
  outer: [number, number]
}

/** `soft` smooths the edges of candles, for charts that glide. */
export function gpu(canvas: HTMLCanvasElement, soft: boolean) {
  const dpr = devicePixelRatio
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: true, premultipliedAlpha: true })!
  if (!gl) throw Error('This browser has no WebGL2')
  const debug = gl.getExtension('WEBGL_debug_renderer_info')
  let gw = 0, gh = 0

  function program([vertex, fragment]: readonly [string, string]) {
    const p = gl.createProgram()!
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const s = gl.createShader(type)!
      gl.shaderSource(s, soft ? source.replace('\n', '\n#define SOFT\n') : source)
      gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s) ?? 'Shader error')
      gl.attachShader(p, s)
    }
    gl.linkProgram(p)
    gl.useProgram(p)
    const at = (name: string) => gl.getUniformLocation(p, name)
    gl.uniform1f(at('dpr'), dpr)
    return { p, size: at('size'), palette: at('palette'), textColor: at('textColor'), origin: at('origin'), walk: at('walk'), each: at('each'), first: at('first') }
  }
  /** Digits, point and dash side by side in one texture. */
  function glyphs() {
    const c = document.createElement('canvas')
    const ctx = c.getContext('2d')!
    const font = `${10 * dpr}px Menlo, monospace`
    ctx.font = font
    gw = Math.ceil(ctx.measureText('0').width)
    gh = Math.ceil(12 * dpr)
    c.width = gw * GLYPHS.length
    c.height = gh
    ctx.font = font
    ctx.textBaseline = 'middle'
    ctx.fillStyle = '#fff'
    ;[...GLYPHS].forEach((g, i) => ctx.fillText(g, i * gw, gh / 2))
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  }

  const shapes = program(SHAPES), lines = program(LINES)
  glyphs()
  const shapeBuffer = gl.createBuffer()!, lineBuffer = gl.createBuffer()!
  gl.enableVertexAttribArray(0)
  gl.enableVertexAttribArray(1)
  gl.vertexAttribDivisor(0, 1)
  gl.vertexAttribDivisor(1, 1)
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)

  /** Copies the shapes or line pieces of all charts to the graphics card. */
  function upload(buffer: WebGLBuffer, memory: ArrayBuffer, plots: Plot[], part: (p: Plot) => [at: number, bytes: number]) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, plots.reduce((n, p) => n + part(p)[1], 0), gl.STREAM_DRAW)
    let offset = 0
    for (const p of plots) {
      const [at, bytes] = part(p)
      if (bytes) gl.bufferSubData(gl.ARRAY_BUFFER, offset, new Uint8Array(memory, at, bytes))
      offset += bytes
    }
  }
  function drawShapes(plots: Plot[], plotOnly: boolean) {
    gl.useProgram(shapes.p)
    gl.bindBuffer(gl.ARRAY_BUFFER, shapeBuffer)
    gl.enableVertexAttribArray(1)
    let offset = 0
    for (const p of plots) {
      const count = plotOnly ? p.plot : p.shapes - p.plot, from = offset + (plotOnly ? 0 : p.plot * SHAPE)
      offset += p.shapes * SHAPE
      if (!count) continue
      const [w, h] = plotOnly ? p.inner : p.outer
      gl.scissor(p.left, canvas.height - p.top - h, w, h)
      gl.uniform2f(shapes.origin, p.left, p.top)
      gl.vertexAttribPointer(0, 4, gl.SHORT, false, SHAPE, from)
      gl.vertexAttribPointer(1, 2, gl.SHORT, false, SHAPE, from + 8)
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count)
    }
  }

  return {
    /** Size of a digit in device pixels. */
    digit: [gw, gh] as const,
    renderer: debug ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : '',
    /** Sends the colours to the graphics card. */
    recolor(colors: Colors) {
      for (const { p, palette, textColor } of [shapes, lines]) {
        gl.useProgram(p)
        gl.uniform4fv(palette, [colors.grid, colors.up, colors.down, colors.cross, ...Array.from({ length: 16 }, (_, i) => colors.lines[i] ?? '#000000'), colors.still ?? colors.up].flatMap(rgb))
        gl.uniform4fv(textColor, rgb(colors.text))
      }
    },
    resize(w: number, h: number) {
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      canvas.style.cssText = `position:absolute;inset:0;width:${w}px;height:${h}px;pointer-events:none`
      gl.viewport(0, 0, canvas.width, canvas.height)
      for (const { p, size } of [shapes, lines]) {
        gl.useProgram(p)
        gl.uniform2f(size, canvas.width, canvas.height)
      }
    },
    draw(memory: ArrayBuffer, plots: Plot[]) {
      upload(shapeBuffer, memory, plots, p => [p.at, p.shapes * SHAPE])
      upload(lineBuffer, memory, plots, p => [p.lineAt, p.pieces * PIECE])
      gl.disable(gl.SCISSOR_TEST)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.enable(gl.SCISSOR_TEST)
      drawShapes(plots, true)

      gl.useProgram(lines.p)
      gl.bindBuffer(gl.ARRAY_BUFFER, lineBuffer)
      gl.disableVertexAttribArray(1)
      let offset = 0
      for (const p of plots) {
        if (!p.pieces) continue
        gl.scissor(p.left, canvas.height - p.top - p.inner[1], p.inner[0], p.inner[1])
        gl.uniform2f(lines.origin, p.left, p.top)
        gl.uniform2f(lines.walk, p.walk[0], p.walk[1])
        gl.uniform1i(lines.each, p.each)
        gl.uniform1i(lines.first, p.color)
        gl.vertexAttribIPointer(0, 2, gl.SHORT, PIECE, offset)
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, p.pieces)
        offset += p.pieces * PIECE
      }
      drawShapes(plots, false)
    },
  }
}
