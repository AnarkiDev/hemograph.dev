/** Paints what `engine/pen.blood` wrote, with WebGL2. All layers of all charts share one canvas. */

const PRIM = 13, OP = 9, WOUND = 1

const VERTEX = `#version 300 es
layout(location=0) in vec4 place;
layout(location=1) in vec4 extra;
layout(location=2) in vec4 tint;
layout(location=3) in float kind;
uniform vec2 size;
flat out vec4 at;
flat out vec3 nib; // half the width, round start, round end
flat out int what;
out vec4 color;
out vec2 spot;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1), p;
  what = int(kind);
  color = tint;
  at = place;
  nib = extra.xyz;
  if (what == 0) {
    // One pixel larger all round. The other shader draws parts of pixels at the edges.
    p = spot = mix(place.xy - 1.0, place.zw + 1.0, corner);
  } else if (what == 1) {
    vec2 d = place.zw - place.xy;
    float len = length(d), room = extra.x + 1.0;
    vec2 dir = len > 0.0 ? d / len : vec2(1.0, 0.0);
    spot = vec2(mix(-room, len + room, corner.x), mix(-room, room, corner.y));
    at = vec4(len, 0.0, 0.0, 0.0);
    p = place.xy + dir * spot.x + vec2(-dir.y, dir.x) * spot.y;
  } else if (what == 3) {
    p = gl_VertexID == 0 ? place.xy : gl_VertexID == 1 ? place.zw : gl_VertexID == 2 ? extra.zw : extra.xy;
  } else {
    p = mix(place.xy, place.zw, corner);
    if (what == 4) color = mix(tint, extra, corner.y);
    else spot = mix(extra.xy, extra.zw, corner);
  }
  vec2 clip = p / size * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
}`
const FRAGMENT = `#version 300 es
precision highp float;
flat in vec4 at;
flat in vec3 nib;
flat in int what;
in vec4 color;
in vec2 spot;
uniform sampler2D letters;
out vec4 result;
void main() {
  if (what == 0) {
    vec2 part = clamp(min(at.zw, spot + 0.5) - max(at.xy, spot - 0.5), 0.0, 1.0);
    result = color * part.x * part.y;
  } else if (what == 1) {
    float side = spot.y, along = clamp(min(at.x, spot.x + 0.5) - max(0.0, spot.x - 0.5), 0.0, 1.0);
    if (spot.x < 0.0 && nib.y == 1.0) { side = length(spot); along = 1.0; }
    else if (spot.x > at.x && nib.z == 1.0) { side = length(vec2(spot.x - at.x, spot.y)); along = 1.0; }
    else if (nib.y == 1.0 && spot.x < 0.5 || nib.z == 1.0 && spot.x > at.x - 0.5) along = 1.0;
    result = color * along * clamp(min(nib.x, side + 0.5) - max(-nib.x, side - 0.5), 0.0, 1.0);
  } else if (what == 2) result = color * texture(letters, spot).a;
  else if (what == 5) result = texture(letters, spot) * color.a;
  else result = color;
}`
const MARK = [`#version 300 es
layout(location=0) in vec2 place;
uniform vec2 size;
void main() {
  vec2 clip = place / size * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
}`, `#version 300 es
precision mediump float;
out vec4 result;
void main() { result = vec4(0.0); }`] as const

/** Side of the texture with letters. */
export const SHEET = 2048

export function penGpu() {
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: true, premultipliedAlpha: true })!
  if (!gl) throw Error('This browser has no WebGL2')
  function program(vertex: string, fragment: string) {
    const p = gl.createProgram()!
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const s = gl.createShader(type)!
      gl.shaderSource(s, source)
      gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s) ?? 'Shader error')
      gl.attachShader(p, s)
    }
    gl.linkProgram(p)
    return { p, size: gl.getUniformLocation(p, 'size') }
  }
  const paint = program(VERTEX, FRAGMENT), mark = program(...MARK)
  const prims = gl.createBuffer()!, verts = gl.createBuffer()!
  const primArray = gl.createVertexArray()!, vertArray = gl.createVertexArray()!
  gl.bindVertexArray(vertArray)
  gl.bindBuffer(gl.ARRAY_BUFFER, verts)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  gl.bindVertexArray(primArray)
  gl.bindBuffer(gl.ARRAY_BUFFER, prims)
  for (let i = 0; i < 4; i++) {
    gl.enableVertexAttribArray(i)
    gl.vertexAttribDivisor(i, 1)
  }
  const from = (first: number) => {
    for (let i = 0; i < 4; i++) gl.vertexAttribPointer(i, i < 3 ? 4 : 1, gl.FLOAT, false, PRIM * 4, (first * PRIM + i * 4) * 4)
  }

  const texture = gl.createTexture()!
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, SHEET, SHEET)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)

  // Several samples for each pixel make the edges of filled shapes smooth.
  const buffer = gl.createFramebuffer()!, color = gl.createRenderbuffer()!, stencil = gl.createRenderbuffer()!
  const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) as number)
  function room(w: number, h: number) {
    if (canvas.width >= w && canvas.height >= h) return
    canvas.width = Math.max(canvas.width, w)
    canvas.height = Math.max(canvas.height, h)
    gl.bindRenderbuffer(gl.RENDERBUFFER, color)
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, canvas.width, canvas.height)
    gl.bindRenderbuffer(gl.RENDERBUFFER, stencil)
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH24_STENCIL8, canvas.width, canvas.height)
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, stencil)
    for (const { p, size } of [paint, mark]) {
      gl.useProgram(p)
      gl.uniform2f(size, canvas.width, canvas.height)
    }
  }
  canvas.width = canvas.height = 1
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)

  return {
    canvas,
    lost: () => gl.isContextLost(),
    /** Puts a word in the texture. */
    word(x: number, y: number, word: HTMLCanvasElement) { gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, gl.RGBA, gl.UNSIGNED_BYTE, word) },
    /** Paints the shapes in the top left `w` by `h` pixels of the canvas. */
    draw(w: number, h: number, memory: ArrayBuffer, primAt: number, vertAt: number, opAt: number, [primCount, vertCount, opCount]: Iterable<number>) {
      room(w, h)
      const high = canvas.height
      gl.bindFramebuffer(gl.FRAMEBUFFER, buffer)
      gl.viewport(0, 0, canvas.width, high)
      gl.enable(gl.SCISSOR_TEST)
      gl.scissor(0, high - h, w, h)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT)
      gl.bindBuffer(gl.ARRAY_BUFFER, prims)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(memory, primAt, primCount * PRIM), gl.STREAM_DRAW)
      if (vertCount) {
        gl.bindBuffer(gl.ARRAY_BUFFER, verts)
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(memory, vertAt, vertCount * 2), gl.STREAM_DRAW)
      }
      const ops = new Uint32Array(memory, opAt, opCount * OP)
      for (let o = 0; o < ops.length; o += OP) {
        const x0 = Math.min(w, ops[o + 5]), y0 = Math.min(h, ops[o + 6]), x1 = Math.min(w, ops[o + 7]), y1 = Math.min(h, ops[o + 8])
        if (x1 <= x0 || y1 <= y0) continue
        gl.scissor(x0, high - y1, x1 - x0, y1 - y0)
        const kind = ops[o]
        if (kind) {
          gl.enable(gl.STENCIL_TEST)
          gl.colorMask(false, false, false, false)
          gl.stencilFunc(gl.ALWAYS, 1, 255)
          if (kind === WOUND) {
            gl.stencilOpSeparate(gl.FRONT, gl.KEEP, gl.KEEP, gl.INCR_WRAP)
            gl.stencilOpSeparate(gl.BACK, gl.KEEP, gl.KEEP, gl.DECR_WRAP)
          } else gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE)
          gl.useProgram(mark.p)
          gl.bindVertexArray(vertArray)
          gl.drawArrays(gl.TRIANGLES, ops[o + 3], ops[o + 4])
          gl.colorMask(true, true, true, true)
          gl.stencilFunc(gl.NOTEQUAL, 0, 255)
          gl.stencilOp(gl.KEEP, gl.KEEP, gl.ZERO)
        }
        gl.useProgram(paint.p)
        gl.bindVertexArray(primArray)
        gl.bindBuffer(gl.ARRAY_BUFFER, prims)
        from(ops[o + 1])
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, ops[o + 2])
        if (kind) gl.disable(gl.STENCIL_TEST)
      }
      gl.disable(gl.SCISSOR_TEST)
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, buffer)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null)
      gl.blitFramebuffer(0, high - h, w, high, 0, high - h, w, high, gl.COLOR_BUFFER_BIT, gl.NEAREST)
    },
  }
}
