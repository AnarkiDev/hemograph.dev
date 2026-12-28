// engine/blood_charts.wasm
var blood_charts_default = new URL("./blood_charts.wasm",import.meta.url);

// engine/gpu.ts
var SHAPE = 12;
var PIECE = 4;
var GLYPHS = "0123456789.-";
var HEAD = `#version 300 es
uniform vec2 size;
uniform vec2 origin;
uniform vec4 palette[21];
vec4 place(vec2 p) {
  vec2 clip = (p + origin) / size * 2.0 - 1.0;
  return vec4(clip.x, -clip.y, 0.0, 1.0);
}`;
var SHAPES = [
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
}`
];
var LINES = [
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
void main() { result = color * clamp(0.5 * dpr + 0.5 - abs(side), 0.0, 1.0); }`
];
function rgb(hex) {
  const [r, g, b, a] = [1, 3, 5, 7].map((i) => parseInt(hex.slice(i, i + 2) || "ff", 16) / 255);
  return [r * a, g * a, b * a, a];
}
function gpu(canvas, soft) {
  const dpr = devicePixelRatio;
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: true, premultipliedAlpha: true });
  if (!gl) throw Error("This browser has no WebGL2");
  const debug = gl.getExtension("WEBGL_debug_renderer_info");
  let gw = 0, gh = 0;
  function program([vertex, fragment]) {
    const p = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, soft ? source.replace("\n", "\n#define SOFT\n") : source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s) ?? "Shader error");
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    gl.useProgram(p);
    const at = (name) => gl.getUniformLocation(p, name);
    gl.uniform1f(at("dpr"), dpr);
    return { p, size: at("size"), palette: at("palette"), textColor: at("textColor"), origin: at("origin"), walk: at("walk"), each: at("each"), first: at("first") };
  }
  function glyphs() {
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d");
    const font = `${10 * dpr}px Menlo, monospace`;
    ctx.font = font;
    gw = Math.ceil(ctx.measureText("0").width);
    gh = Math.ceil(12 * dpr);
    c.width = gw * GLYPHS.length;
    c.height = gh;
    ctx.font = font;
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#fff";
    [...GLYPHS].forEach((g, i) => ctx.fillText(g, i * gw, gh / 2));
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  const shapes = program(SHAPES), lines = program(LINES);
  glyphs();
  const shapeBuffer = gl.createBuffer(), lineBuffer = gl.createBuffer();
  gl.enableVertexAttribArray(0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribDivisor(0, 1);
  gl.vertexAttribDivisor(1, 1);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  function upload(buffer, memory, plots, part) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, plots.reduce((n, p) => n + part(p)[1], 0), gl.STREAM_DRAW);
    let offset = 0;
    for (const p of plots) {
      const [at, bytes] = part(p);
      if (bytes) gl.bufferSubData(gl.ARRAY_BUFFER, offset, new Uint8Array(memory, at, bytes));
      offset += bytes;
    }
  }
  function drawShapes(plots, plotOnly) {
    gl.useProgram(shapes.p);
    gl.bindBuffer(gl.ARRAY_BUFFER, shapeBuffer);
    gl.enableVertexAttribArray(1);
    let offset = 0;
    for (const p of plots) {
      const count = plotOnly ? p.plot : p.shapes - p.plot, from = offset + (plotOnly ? 0 : p.plot * SHAPE);
      offset += p.shapes * SHAPE;
      if (!count) continue;
      const [w, h] = plotOnly ? p.inner : p.outer;
      gl.scissor(p.left, canvas.height - p.top - h, w, h);
      gl.uniform2f(shapes.origin, p.left, p.top);
      gl.vertexAttribPointer(0, 4, gl.SHORT, false, SHAPE, from);
      gl.vertexAttribPointer(1, 2, gl.SHORT, false, SHAPE, from + 8);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    }
  }
  return {
    /** Size of a digit in device pixels. */
    digit: [gw, gh],
    renderer: debug ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : "",
    /** Sends the colours to the graphics card. */
    recolor(colors2) {
      for (const { p, palette, textColor } of [shapes, lines]) {
        gl.useProgram(p);
        gl.uniform4fv(palette, [colors2.grid, colors2.up, colors2.down, colors2.cross, ...Array.from({ length: 16 }, (_, i) => colors2.lines[i] ?? "#000000"), colors2.still ?? colors2.up].flatMap(rgb));
        gl.uniform4fv(textColor, rgb(colors2.text));
      }
    },
    resize(w, h) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.cssText = `position:absolute;inset:0;width:${w}px;height:${h}px;pointer-events:none`;
      gl.viewport(0, 0, canvas.width, canvas.height);
      for (const { p, size } of [shapes, lines]) {
        gl.useProgram(p);
        gl.uniform2f(size, canvas.width, canvas.height);
      }
    },
    draw(memory, plots) {
      upload(shapeBuffer, memory, plots, (p) => [p.at, p.shapes * SHAPE]);
      upload(lineBuffer, memory, plots, (p) => [p.lineAt, p.pieces * PIECE]);
      gl.disable(gl.SCISSOR_TEST);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.SCISSOR_TEST);
      drawShapes(plots, true);
      gl.useProgram(lines.p);
      gl.bindBuffer(gl.ARRAY_BUFFER, lineBuffer);
      gl.disableVertexAttribArray(1);
      let offset = 0;
      for (const p of plots) {
        if (!p.pieces) continue;
        gl.scissor(p.left, canvas.height - p.top - p.inner[1], p.inner[0], p.inner[1]);
        gl.uniform2f(lines.origin, p.left, p.top);
        gl.uniform2f(lines.walk, p.walk[0], p.walk[1]);
        gl.uniform1i(lines.each, p.each);
        gl.uniform1i(lines.first, p.color);
        gl.vertexAttribIPointer(0, 2, gl.SHORT, PIECE, offset);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, p.pieces);
        offset += p.pieces * PIECE;
      }
      drawShapes(plots, false);
    }
  };
}

// engine/chart/engine.ts
var state = "new";
var engine;
var listeners = /* @__PURE__ */ new Set();
var set = (next) => {
  state = next;
  listeners.forEach((tell) => tell());
};
var bloodStatus = {
  subscribe(tell) {
    listeners.add(tell);
    if (state === "new") void load();
    return () => void listeners.delete(tell);
  },
  get: () => state === "ready"
};
var theEngine = () => engine;
function fail(why) {
  console.warn("Blood charts are off:", why);
  set("failed");
}
async function load() {
  state = "loading";
  try {
    if (localStorage.getItem("chart-engine") === "canvas") return set("failed");
    if (typeof WebAssembly === "undefined" || typeof WebGL2RenderingContext === "undefined") return set("failed");
    const { instance } = await WebAssembly.instantiateStreaming(fetch(blood_charts_default));
    const blood = instance.exports;
    blood.__wasm_call_ctors();
    let canvas, screen, dpr = 0, painted;
    const ready2 = () => {
      if (screen && dpr === devicePixelRatio) return;
      dpr = devicePixelRatio;
      painted = void 0;
      canvas = document.createElement("canvas");
      canvas.addEventListener("webglcontextlost", () => fail("the graphics card was reset"), { once: true });
      screen = gpu(canvas, true);
    };
    ready2();
    engine = {
      blood,
      alloc(bytes) {
        const at = blood.blood_alloc(bytes, 16) >>> 0;
        if (!at) throw Error("Blood is out of memory");
        return at;
      },
      screen: () => (ready2(), screen),
      surface: () => (ready2(), canvas),
      recolor(colors2) {
        if (painted !== colors2) screen.recolor(painted = colors2);
      }
    };
    set("ready");
  } catch (e) {
    fail(e);
  }
}
var awake = /* @__PURE__ */ new Set();
var frame = 0;
function run(ms) {
  frame = 0;
  for (const draw of [...awake]) {
    let more = false;
    try {
      more = draw(ms);
    } catch (e) {
      awake.clear();
      return fail(e);
    }
    if (!more) awake.delete(draw);
  }
  if (awake.size) frame = requestAnimationFrame(run);
}
function wake(draw) {
  awake.add(draw);
  frame ||= requestAnimationFrame(run);
}
var sleep = (draw) => void awake.delete(draw);

// engine/chart/penGpu.ts
var PRIM = 13;
var OP = 9;
var WOUND = 1;
var VERTEX = `#version 300 es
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
}`;
var FRAGMENT = `#version 300 es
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
}`;
var MARK = [`#version 300 es
layout(location=0) in vec2 place;
uniform vec2 size;
void main() {
  vec2 clip = place / size * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
}`, `#version 300 es
precision mediump float;
out vec4 result;
void main() { result = vec4(0.0); }`];
var SHEET = 2048;
function penGpu() {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: true, premultipliedAlpha: true });
  if (!gl) throw Error("This browser has no WebGL2");
  function program(vertex, fragment) {
    const p = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s) ?? "Shader error");
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    return { p, size: gl.getUniformLocation(p, "size") };
  }
  const paint = program(VERTEX, FRAGMENT), mark = program(...MARK);
  const prims = gl.createBuffer(), verts = gl.createBuffer();
  const primArray = gl.createVertexArray(), vertArray = gl.createVertexArray();
  gl.bindVertexArray(vertArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, verts);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(primArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, prims);
  for (let i = 0; i < 4; i++) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribDivisor(i, 1);
  }
  const from = (first) => {
    for (let i = 0; i < 4; i++) gl.vertexAttribPointer(i, i < 3 ? 4 : 1, gl.FLOAT, false, PRIM * 4, (first * PRIM + i * 4) * 4);
  };
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, SHEET, SHEET);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const buffer = gl.createFramebuffer(), color = gl.createRenderbuffer(), stencil = gl.createRenderbuffer();
  const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
  function room(w, h) {
    if (canvas.width >= w && canvas.height >= h) return;
    canvas.width = Math.max(canvas.width, w);
    canvas.height = Math.max(canvas.height, h);
    gl.bindRenderbuffer(gl.RENDERBUFFER, color);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, canvas.width, canvas.height);
    gl.bindRenderbuffer(gl.RENDERBUFFER, stencil);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH24_STENCIL8, canvas.width, canvas.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, stencil);
    for (const { p, size } of [paint, mark]) {
      gl.useProgram(p);
      gl.uniform2f(size, canvas.width, canvas.height);
    }
  }
  canvas.width = canvas.height = 1;
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  return {
    canvas,
    lost: () => gl.isContextLost(),
    /** Puts a word in the texture. */
    word(x, y, word2) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, gl.RGBA, gl.UNSIGNED_BYTE, word2);
    },
    /** Paints the shapes in the top left `w` by `h` pixels of the canvas. */
    draw(w, h, memory, primAt, vertAt, opAt, [primCount, vertCount, opCount]) {
      room(w, h);
      const high = canvas.height;
      gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
      gl.viewport(0, 0, canvas.width, high);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0, high - h, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
      gl.bindBuffer(gl.ARRAY_BUFFER, prims);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(memory, primAt, primCount * PRIM), gl.STREAM_DRAW);
      if (vertCount) {
        gl.bindBuffer(gl.ARRAY_BUFFER, verts);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(memory, vertAt, vertCount * 2), gl.STREAM_DRAW);
      }
      const ops = new Uint32Array(memory, opAt, opCount * OP);
      for (let o = 0; o < ops.length; o += OP) {
        const x0 = Math.min(w, ops[o + 5]), y0 = Math.min(h, ops[o + 6]), x1 = Math.min(w, ops[o + 7]), y1 = Math.min(h, ops[o + 8]);
        if (x1 <= x0 || y1 <= y0) continue;
        gl.scissor(x0, high - y1, x1 - x0, y1 - y0);
        const kind = ops[o];
        if (kind) {
          gl.enable(gl.STENCIL_TEST);
          gl.colorMask(false, false, false, false);
          gl.stencilFunc(gl.ALWAYS, 1, 255);
          if (kind === WOUND) {
            gl.stencilOpSeparate(gl.FRONT, gl.KEEP, gl.KEEP, gl.INCR_WRAP);
            gl.stencilOpSeparate(gl.BACK, gl.KEEP, gl.KEEP, gl.DECR_WRAP);
          } else gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
          gl.useProgram(mark.p);
          gl.bindVertexArray(vertArray);
          gl.drawArrays(gl.TRIANGLES, ops[o + 3], ops[o + 4]);
          gl.colorMask(true, true, true, true);
          gl.stencilFunc(gl.NOTEQUAL, 0, 255);
          gl.stencilOp(gl.KEEP, gl.KEEP, gl.ZERO);
        }
        gl.useProgram(paint.p);
        gl.bindVertexArray(primArray);
        gl.bindBuffer(gl.ARRAY_BUFFER, prims);
        from(ops[o + 1]);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, ops[o + 2]);
        if (kind) gl.disable(gl.STENCIL_TEST);
      }
      gl.disable(gl.SCISSOR_TEST);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, buffer);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      gl.blitFramebuffer(0, high - h, w, high, 0, high - h, w, high, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    }
  };
}

// engine/chart/penPath.ts
var START = 0;
var MOVE = 1;
var LINE = 2;
var CURVE = 3;
var CLOSE = 4;
var ROUND = 0.5522847498;
function oval(s, cx, cy, rx, ry, turn, from, to, joined) {
  const sweep = Math.max(-2 * Math.PI, Math.min(2 * Math.PI, to - from));
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9)), each = sweep / n;
  const k = 4 / 3 * Math.tan(each / 4), cos = Math.cos(turn), sin = Math.sin(turn);
  const put = (x, y) => [cx + x * rx * cos - y * ry * sin, cy + x * rx * sin + y * ry * cos];
  const first = put(Math.cos(from), Math.sin(from));
  if (joined) s.line(...first);
  else s.move(...first);
  for (let i = 0; i < n; i++) {
    const a = from + i * each, b = a + each;
    const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
    s.curve(...put(ca - k * sa, sa + k * ca), ...put(cb + k * sb, sb - k * cb), ...put(cb, sb));
  }
}
function boxed(s, x, y, w, h, radius = 0) {
  const r = Math.min(Math.abs(radius), Math.abs(w) / 2, Math.abs(h) / 2);
  if (!r) {
    s.move(x, y);
    s.line(x + w, y);
    s.line(x + w, y + h);
    s.line(x, y + h);
    return s.close();
  }
  const k = r * (1 - ROUND), X = x + w, Y = y + h;
  s.move(x + r, y);
  s.line(X - r, y);
  s.curve(X - k, y, X, y + k, X, y + r);
  s.line(X, Y - r);
  s.curve(X, Y - k, X - k, Y, X - r, Y);
  s.line(x + r, Y);
  s.curve(x + k, Y, x, Y - k, x, Y - r);
  s.line(x, y + r);
  s.curve(x, y + k, x + k, y, x + r, y);
  s.close();
}

// engine/chart/pen.ts
var FILL = 5;
var FADE = 6;
var STROKE = 7;
var BOX = 8;
var CLIP = 9;
var LETTER = 11;
var TAKES = [0, 2, 2, 6, 0];
var probe;
var colors = /* @__PURE__ */ new Map();
function rgba(css2) {
  let c = colors.get(css2);
  if (c) return c;
  probe ??= Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = "#000";
  probe.fillStyle = css2;
  const hex = /^#(..)(..)(..)$/.exec(probe.fillStyle), rgb2 = /^rgba\((\d+), (\d+), (\d+), ([\d.e-]+)\)$/.exec(probe.fillStyle);
  const wide = /^color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.e-]+))?\)$/.exec(probe.fillStyle);
  if (hex) c = [1, 2, 3].map((i) => parseInt(hex[i], 16) / 255).concat(1);
  else if (rgb2) c = [Number(rgb2[1]) / 255, Number(rgb2[2]) / 255, Number(rgb2[3]) / 255, Number(rgb2[4])];
  else if (wide) c = [Number(wide[1]), Number(wide[2]), Number(wide[3]), Number(wide[4] ?? 1)];
  else {
    probe.fillRect(0, 0, 1, 1);
    const d = probe.getImageData(0, 0, 1, 1).data;
    c = [d[0] / 255, d[1] / 255, d[2] / 255, d[3] / 255];
  }
  if (colors.size > 4e3) colors.clear();
  colors.set(css2, c);
  return c;
}
var card;
var spaces = { tape: [0, 0], points: [0, 0], prims: [0, 0], verts: [0, 0], ops: [0, 0], counts: [0, 0] };
function space(name, n) {
  const s = spaces[name];
  if (s[1] >= n) return s;
  const { blood, alloc } = theEngine(), want = Math.ceil(n * 1.5);
  if (s[0]) blood.blood_free(s[0], s[1] * 4);
  return spaces[name] = [alloc(want * 4), want];
}
var words = /* @__PURE__ */ new Map();
var shelf = { x: 0, y: 0, h: 0 };
var sheets = 0;
var PAD = 2;
var scratch = document.createElement("canvas");
var writer = () => scratch.getContext("2d");
function word(text, face, points, middle) {
  const key = `${face}|${points}|${middle}|${text}`;
  let found = words.get(key);
  if (found) return found;
  let c = writer();
  const own = `${face.replace(/[\d.]+px/, `${points}px`)}`;
  c.font = own;
  const m = c.measureText(text), left = Math.ceil(Math.max(0, m.actualBoundingBoxLeft)) + PAD;
  const w = Math.min(SHEET, Math.ceil(Math.max(m.width, m.actualBoundingBoxRight)) + left + PAD), h = Math.ceil(points * 1.7), up = Math.round(h * (middle ? 0.5 : 0.72));
  if (shelf.x + w > SHEET) shelf = { x: 0, y: shelf.y + shelf.h, h: 0 };
  if (shelf.y + h > SHEET) return;
  scratch.width = w;
  scratch.height = h;
  c = writer();
  c.font = own;
  c.fillStyle = "#fff";
  c.textBaseline = middle ? "middle" : "alphabetic";
  c.fillText(text, left, up);
  card.word(shelf.x, shelf.y, scratch);
  found = { x: shelf.x, y: shelf.y, w, h, left, up, width: m.width, own: /\p{Emoji_Presentation}/u.test(text) };
  shelf.x += w;
  shelf.h = Math.max(shelf.h, h);
  words.set(key, found);
  return found;
}
function newSheet() {
  words.clear();
  shelf = { x: 0, y: 0, h: 0 };
  sheets++;
}
var tables = /* @__PURE__ */ new Map();
function table(font, points, before) {
  const key = `${font}|${points}`, old = tables.get(key);
  if (old?.sheet === sheets) return old.list;
  const make = () => {
    const list2 = new Float32Array(1 + 96 * 5);
    for (let i = 0; i < 96; i++) {
      const w = word(i === 95 ? "\xD7" : String.fromCharCode(32 + i), font, points, true);
      if (!w) return;
      list2[0] = w.h;
      list2.set([(w.x + w.left - PAD) / SHEET, w.y / SHEET, (w.x + w.left + w.width + PAD) / SHEET, (w.y + w.h) / SHEET, w.width], 1 + i * 5);
    }
    return list2;
  };
  let list = make();
  if (!list) {
    before();
    newSheet();
    list = make();
  }
  tables.set(key, { sheet: sheets, list });
  return list;
}
var Fade = class {
  stops = [];
  top;
  bottom;
  constructor(top, bottom) {
    this.top = top;
    this.bottom = bottom;
  }
  addColorStop(at, color) {
    this.stops.push([at, color]);
  }
};
var defaultFont = () => getComputedStyle(document.documentElement).getPropertyValue("--type-body").trim() || document.createElement("canvas").getContext("2d").font;
var fresh = (font = defaultFont()) => ({
  a: 1,
  b: 0,
  c: 0,
  d: 1,
  e: 0,
  f: 0,
  globalAlpha: 1,
  fillStyle: "#000",
  strokeStyle: "#000",
  lineWidth: 1,
  lineCap: "butt",
  lineJoin: "miter",
  dash: [],
  font,
  textAlign: "start",
  textBaseline: "alphabetic",
  shadowBlur: 0,
  shadowColor: "#000",
  clip: null
});
var CAPS = ["butt", "round", "square"];
var Pen = class {
  s = fresh();
  stack = [];
  path = [];
  tape = new Float32Array(4096);
  used = 0;
  clipped = null;
  wipe = false;
  target;
  /** Set to false for text that glides. */
  snap = true;
  canvas;
  constructor(canvas) {
    this.canvas = canvas;
    this.target = canvas.getContext("2d");
  }
  get globalAlpha() {
    return this.s.globalAlpha;
  }
  set globalAlpha(v) {
    if (v >= 0 && v <= 1) this.s.globalAlpha = v;
  }
  get fillStyle() {
    return this.s.fillStyle;
  }
  set fillStyle(v) {
    this.s.fillStyle = v;
  }
  get strokeStyle() {
    return this.s.strokeStyle;
  }
  set strokeStyle(v) {
    this.s.strokeStyle = v;
  }
  get lineWidth() {
    return this.s.lineWidth;
  }
  set lineWidth(v) {
    if (v > 0) this.s.lineWidth = v;
  }
  get lineCap() {
    return this.s.lineCap;
  }
  set lineCap(v) {
    this.s.lineCap = v;
  }
  get lineJoin() {
    return this.s.lineJoin;
  }
  set lineJoin(v) {
    this.s.lineJoin = v;
  }
  get font() {
    return this.s.font;
  }
  set font(v) {
    this.s.font = v;
  }
  get textAlign() {
    return this.s.textAlign;
  }
  set textAlign(v) {
    this.s.textAlign = v;
  }
  get textBaseline() {
    return this.s.textBaseline;
  }
  set textBaseline(v) {
    this.s.textBaseline = v;
  }
  get shadowBlur() {
    return this.s.shadowBlur;
  }
  set shadowBlur(v) {
    this.s.shadowBlur = v;
  }
  get shadowColor() {
    return this.s.shadowColor;
  }
  set shadowColor(v) {
    this.s.shadowColor = v;
  }
  setLineDash(d) {
    this.s.dash = d.length % 2 ? [...d, ...d] : [...d];
  }
  save() {
    this.stack.push({ ...this.s });
  }
  restore() {
    this.s = this.stack.pop() ?? this.s;
  }
  setTransform(a, b, c, d, e, f) {
    Object.assign(this.s, { a, b, c, d, e, f });
  }
  resetTransform() {
    this.setTransform(1, 0, 0, 1, 0, 0);
  }
  translate(x, y) {
    this.s.e += this.s.a * x + this.s.c * y;
    this.s.f += this.s.b * x + this.s.d * y;
  }
  scale(x, y) {
    this.s.a *= x;
    this.s.b *= x;
    this.s.c *= y;
    this.s.d *= y;
  }
  X(x, y) {
    return this.s.a * x + this.s.c * y + this.s.e;
  }
  Y(x, y) {
    return this.s.b * x + this.s.d * y + this.s.f;
  }
  get size() {
    return Math.hypot(this.s.a, this.s.b);
  }
  /* the tape */
  put(...v) {
    this.room(v.length);
    this.tape.set(v, this.used);
    this.used += v.length;
  }
  room(n) {
    if (this.used + n <= this.tape.length) return;
    const more = new Float32Array(Math.max(this.tape.length * 2, this.used + n));
    more.set(this.tape.subarray(0, this.used));
    this.tape = more;
  }
  inside() {
    const c = this.s.clip, key = c ? c.join() : "";
    if (this.clipped === key) return;
    this.clipped = key;
    this.put(CLIP, ...c ?? [0, 0, 16384, 16384]);
  }
  tint(style, more = 1) {
    const [r, g, b, a] = rgba(style instanceof Fade ? style.stops[0]?.[1] ?? "#000" : style), alpha = a * this.s.globalAlpha * more;
    return [r * alpha, g * alpha, b * alpha, alpha];
  }
  /* paths */
  beginPath() {
    this.path = [];
  }
  move(x, y) {
    if (Number.isFinite(x + y)) this.path.push(MOVE, this.X(x, y), this.Y(x, y));
  }
  line(x, y) {
    if (Number.isFinite(x + y)) this.path.push(this.path.length ? LINE : MOVE, this.X(x, y), this.Y(x, y));
  }
  curve(a, b, c, d, x, y) {
    if (Number.isFinite(a + b + c + d + x + y)) this.path.push(CURVE, this.X(a, b), this.Y(a, b), this.X(c, d), this.Y(c, d), this.X(x, y), this.Y(x, y));
  }
  close() {
    if (this.path.length) this.path.push(CLOSE);
  }
  moveTo(x, y) {
    this.move(x, y);
  }
  lineTo(x, y) {
    this.line(x, y);
  }
  bezierCurveTo(a, b, c, d, x, y) {
    this.curve(a, b, c, d, x, y);
  }
  closePath() {
    this.close();
  }
  rect(x, y, w, h) {
    boxed(this, x, y, w, h);
  }
  roundRect(x, y, w, h, r) {
    boxed(this, x, y, w, h, r);
  }
  arc(x, y, r, from, to) {
    oval(this, x, y, r, r, 0, from, to, this.path.length > 0);
  }
  ellipse(x, y, rx, ry, turn, from, to) {
    oval(this, x, y, rx, ry, turn, from, to, this.path.length > 0);
  }
  placed(p) {
    if (!p) return this.path;
    const out = [], l = p.list;
    for (let i = 0; i < l.length; ) {
      const op = l[i++], end = i + TAKES[op];
      out.push(op);
      for (; i < end; i += 2) out.push(this.X(l[i], l[i + 1]), this.Y(l[i], l[i + 1]));
    }
    return out;
  }
  write(path) {
    this.inside();
    this.room(path.length + 1);
    this.tape[this.used++] = START;
    this.tape.set(path, this.used);
    this.used += path.length;
  }
  /** Clips to the box around the path. The charts only clip to boxes. */
  clip(p) {
    const path = this.placed(p), c = this.s.clip;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < path.length; ) {
      const end = i + 1 + TAKES[path[i]];
      for (i++; i < end; i += 2) {
        x0 = Math.min(x0, path[i]);
        x1 = Math.max(x1, path[i]);
        y0 = Math.min(y0, path[i + 1]);
        y1 = Math.max(y1, path[i + 1]);
      }
    }
    this.s.clip = [Math.max(x0, c?.[0] ?? 0), Math.max(y0, c?.[1] ?? 0), Math.min(x1, c?.[2] ?? 16384), Math.min(y1, c?.[3] ?? 16384)];
  }
  fill(p) {
    const path = this.placed(p), style = this.s.fillStyle;
    if (!path.length) return;
    if (this.s.shadowBlur) this.glow(path);
    this.write(path);
    if (style instanceof Fade && style.stops.length > 1) {
      const [, last] = style.stops[style.stops.length - 1];
      this.put(FADE, this.Y(0, style.top), this.Y(0, style.bottom), ...this.tint(style), ...this.tint(last));
    } else this.put(FILL, ...this.tint(style));
  }
  /** A soft edge around a shape, as a few wide lines. */
  glow(path) {
    const wide = this.s.shadowBlur * 2 * this.size, color = this.tint(this.s.shadowColor, 0.12);
    for (let i = 5; i > 0; i--) {
      this.write(path);
      this.put(STROKE, wide * i / 5, 1, 1, ...color, 0, 0, 0, 0, 0, 0, 0, 0, 0);
    }
  }
  stroke(p) {
    const path = this.placed(p);
    if (path.length) this.line_(path);
  }
  line_(path) {
    const { lineWidth, lineCap, lineJoin, dash, strokeStyle } = this.s, size = this.size;
    this.write(path);
    const d = dash.slice(0, 8).map((v) => v * size);
    this.put(STROKE, lineWidth * size, CAPS.indexOf(lineCap), lineJoin === "miter" ? 0 : 1, ...this.tint(strokeStyle), d.length, ...Array.from({ length: 8 }, (_, i) => d[i] ?? 0));
  }
  fillRect(x, y, w, h) {
    if (this.s.b || this.s.c || this.s.fillStyle instanceof Fade) {
      const kept = this.path;
      this.path = [];
      this.rect(x, y, w, h);
      this.fill();
      this.path = kept;
      return;
    }
    const a = this.X(x, y), b = this.Y(x, y), c = this.X(x + w, y + h), d = this.Y(x + w, y + h);
    if (!Number.isFinite(a + b + c + d)) return;
    this.inside();
    this.put(BOX, Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d), ...this.tint(this.s.fillStyle));
  }
  strokeRect(x, y, w, h) {
    const kept = this.path;
    this.path = [];
    this.rect(x, y, w, h);
    this.line_(this.path);
    this.path = kept;
  }
  clearRect(x, y, w, h) {
    if (this.X(x, y) > 0.5 || this.Y(x, y) > 0.5 || this.X(x + w, y + h) < this.canvas.width - 0.5 || this.Y(x + w, y + h) < this.canvas.height - 0.5) return;
    this.used = 0;
    this.clipped = null;
    this.wipe = true;
  }
  createLinearGradient(_x0, y0, _x1, y1) {
    return new Fade(y0, y1);
  }
  /* text and pictures */
  measureText(text) {
    this.target.font = this.s.font;
    return this.target.measureText(text);
  }
  fillText(text, x, y, room = Infinity) {
    if (!text) return;
    const { font, textAlign } = this.s, size = this.size;
    ready();
    const exact = Number(/([\d.]+)px/.exec(font)?.[1] ?? 10) * size, points = Math.max(1, Math.round(exact * 2) / 2);
    const middle = this.s.textBaseline === "middle";
    let w = word(text, font, points, middle);
    if (!w) {
      this.flush();
      newSheet();
      w = word(text, font, points, middle);
      if (!w) return;
    }
    const fit = exact / points, squeeze = fit * Math.min(1, room * size / (w.width * fit));
    const share = textAlign === "center" ? 0.5 : textAlign === "right" || textAlign === "end" ? 1 : 0;
    let left = this.X(x, y) - w.width * squeeze * share - w.left * squeeze, top = this.Y(x, y) - w.up * fit;
    if (this.snap) {
      left = Math.round(left);
      top = Math.round(top);
    }
    this.inside();
    this.put(LETTER, left, top, left + w.w * squeeze, top + w.h * fit, w.x / SHEET, w.y / SHEET, (w.x + w.w) / SHEET, (w.y + w.h) / SHEET, ...this.tint(this.s.fillStyle), +w.own);
  }
  drawImage(image, ...at) {
    pens.get(image)?.flush();
    this.flush();
    const c = this.target, { a, b, c: k, d, e, f, clip, globalAlpha } = this.s;
    c.save();
    c.resetTransform();
    if (clip) {
      c.beginPath();
      c.rect(clip[0], clip[1], clip[2] - clip[0], clip[3] - clip[1]);
      c.clip();
    }
    c.setTransform(a, b, k, d, e, f);
    c.globalAlpha = globalAlpha;
    c.drawImage(image, ...at);
    c.restore();
  }
  /* chart types */
  /** Draws a series with `engine/styles.blood`, over the whole canvas. */
  series(x) {
    const { blood, alloc } = theEngine();
    ready();
    this.inside();
    const letters = x.letters ? table(x.letters.font, x.letters.points, () => this.flush()) : new Float32Array(0);
    const own = [];
    const send = (list, bytes) => {
      if (!list.length) return [16, 0];
      const at = alloc(list.length * bytes);
      own.push([at, list.length * bytes]);
      new { 1: Uint8Array, 4: Float32Array, 8: Float64Array }[bytes](blood.memory.buffer, at, list.length).set(list);
      return [at, list.length];
    };
    const count = space("counts", 4);
    const args = [
      ...send(x.look, 8),
      ...send(x.candles, 4),
      x.count,
      ...send(x.colors.flatMap((c) => [...rgba(c)]), 4),
      ...send(x.dash, 8),
      ...send(x.extra ?? [], 4),
      ...send(x.bins ?? [], 4),
      ...send(x.names ?? [], 1),
      ...send(letters, 4)
    ];
    let want = 2048 + x.count * 40;
    for (; ; ) {
      const out = space("tape", want);
      if (!blood.b_style_draw(x.style, ...args, ...out, count[0], 1)) {
        const used = new Uint32Array(blood.memory.buffer, count[0], 1)[0];
        this.room(used);
        this.tape.set(new Float32Array(blood.memory.buffer, out[0], used), this.used);
        this.used += used;
        break;
      }
      want = out[1] * 2;
      if (want > 6e7) break;
    }
    for (const [at, bytes] of own) blood.blood_free(at, bytes);
  }
  /** Shows everything drawn so far. */
  flush() {
    const c = this.target, { width: w, height: h } = this.canvas;
    if (!this.used && !this.wipe) return;
    c.save();
    c.resetTransform();
    c.globalAlpha = 1;
    if (this.wipe) c.clearRect(0, 0, w, h);
    this.wipe = false;
    if (this.used && w && h) {
      const { blood } = theEngine(), gl = ready(), tape = space("tape", this.used);
      new Float32Array(blood.memory.buffer, tape[0], this.used).set(this.tape.subarray(0, this.used));
      const count = space("counts", 4);
      let more = 1, full = 1;
      while (full === 1 && more < 5e3) {
        const args = [tape[0], this.used, ...space("points", this.used * 6 * more + 900), ...space("prims", this.used * 3 * more + 1300), ...space("verts", this.used * 3 * more + 1200), ...space("ops", this.used * more + 90), count[0], 3];
        full = blood.b_pen_run(...args);
        more *= 4;
      }
      const memory = blood.memory.buffer;
      gl.draw(w, h, memory, spaces.prims[0], spaces.verts[0], spaces.ops[0], new Uint32Array(memory, count[0], 3));
      c.drawImage(gl.canvas, 0, 0, w, h, 0, 0, w, h);
      this.canvas.dataset.engine = "blood";
    }
    c.restore();
    this.used = 0;
    this.clipped = null;
  }
};
function ready() {
  if (card?.lost()) {
    card = void 0;
    newSheet();
  }
  return card ??= penGpu();
}
var pens = /* @__PURE__ */ new WeakMap();

// engine/chart/series.ts
var STYLES = {
  candlestick: 0,
  heikin: 0,
  "ohlc-bars": 1,
  hollow: 2,
  "volume-candles": 3,
  line: 4,
  markers: 5,
  step: 6,
  spline: 7,
  scatter: 8,
  area: 9,
  hlc: 10,
  baseline: 11,
  bar: 12,
  "high-low": 13,
  composed: 14,
  lollipop: 15,
  footprint: 16,
  tpo: 17,
  profile: 18,
  renko: 19,
  range: 19,
  break: 19,
  kagi: 20,
  pnf: 21
};

// engine/chart/chart.ts
var GRADIENT_ALPHA_MAX = 0.85;
var GRADIENT_ALPHA_MIN = 0.15;
var EXTRAS = { percentage: 1, distance: 2, priceOnly: 4, line: 8, bounds: 16, labels: 32, marks: 64, pairs: 128, countdown: 256 };
var NAME = 32;
var UNDER = 0;
var DASHES = 1;
var RING = 3;
var TAG = 4;
var TEXT = 5;
var FRONT = 6;
var MARK2 = 36;
var MARKS = 512 * MARK2;
var HEAD2 = 12;
var ROW = 10;
var TAIL = 7;
var ANSWER = HEAD2 + 3 * ROW + TAIL;
var FIELDS = 6;
var UNUSED = 1e30;
var CAP = 16e3;
var CURSORS = ["crosshair", "grabbing", "ns-resize"];
var MOST_LINES = 12;
var SETTLE = 1200;
var number = (hex) => parseInt(hex.slice(1, 7), 16);
var known = /* @__PURE__ */ new Map();
function css(color) {
  let text = known.get(color);
  if (!text) known.set(color, text = `#${color.toString(16).padStart(6, "0")}`);
  return text;
}
var finite = (v) => typeof v === "number" && Number.isFinite(v);
function bloodChart(host, events) {
  const { blood, alloc, screen, surface, recolor } = theEngine();
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none";
  canvas.setAttribute("data-market-layer", "");
  host.prepend(canvas);
  const paint = canvas.getContext("2d"), pen = new Pen(canvas);
  let dpr = 0, width = 0, height = 0;
  const mine = [];
  const take = (count, bytes) => {
    const at2 = alloc(count * bytes);
    mine.push([at2, count * bytes]);
    return [at2, count];
  };
  const [liveBytes, inkBytes, data4, packed4, blocks4] = (() => {
    const at2 = alloc(64);
    blood.b_live_sizes(at2, 16);
    const sizes = new Uint32Array(blood.memory.buffer, at2, 5).slice();
    blood.blood_free(at2, 64);
    return sizes;
  })();
  const live = [take(1, liveBytes)[0], 1], ink = [take(1, inkBytes)[0], 1];
  const data = take(data4 / 4, 4), packed = take(packed4 / 4, 4), blocks = take(blocks4 / 4, 4);
  const times = take(CAP, 8), answer = take(ANSWER, 8), small = take(100, 8);
  let shapes = [0, 0], lines = [0, 0], ends = [0, 0];
  let setup, rows = [], fields = [], origin = 0, log = false, closes = 0, room = 46;
  let visible = false, gone = false, until = 0, touched = 0, unsaved = false, hovered = -1;
  const trading = false;
  const read = () => new Float64Array(blood.memory.buffer, ...answer);
  const tail = HEAD2 + 3 * ROW;
  const stir = (time = SETTLE) => {
    until = Math.max(until, performance.now() + time);
    if (visible && !gone && rows.length > 1 && width > 0) wake(frame2);
  };
  const values = (r) => {
    const close = r.close ?? r.value;
    if (setup.style !== "candles") {
      const v = r[setup.key];
      return [v, v, v, v];
    }
    return [r.open ?? r.value, r.high ?? close, r.low ?? close, close];
  };
  function same(a, b) {
    if (a === b) return true;
    if (a.date !== b.date || a.volume !== b.volume) return false;
    const x = values(a), y = values(b);
    return x.every((v, i) => v === y[i]) && fields.every((k) => a[k] === b[k]);
  }
  function startOf(list, i) {
    let t = Date.parse(list[i].date) / 1e3;
    if (setup.events) for (let j = i - 1; j >= 0 && list[j].date === list[i].date; j--) t += 1e-3;
    return t;
  }
  function send(from, list, smooth) {
    const each = FIELDS + fields.length;
    const wide = new Float64Array((list.length - from) * each);
    let o = 0;
    for (let i = from; i < list.length; i++) {
      const r = list[i], v = values(r);
      const t = startOf(list, i);
      if (!v.every(finite) || !finite(t)) continue;
      wide[o] = t;
      for (let k = 0; k < 4; k++) wide[o + 1 + k] = v[k];
      wide[o + 5] = finite(r.volume) ? r.volume : 0;
      for (let k = 0; k < fields.length; k++) {
        const x = r[fields[k]];
        wide[o + FIELDS + k] = finite(x) ? x : UNUSED;
      }
      o += each;
    }
    if (!o) return;
    const at2 = o <= small[1] ? small[0] : alloc(o * 8);
    new Float64Array(blood.memory.buffer, at2, o).set(wide.subarray(0, o));
    blood.b_app_rows(...live, ...ink, ...data, ...times, ...packed, ...blocks, at2, o, each, +smooth);
    if (at2 !== small[0]) blood.blood_free(at2, o * 8);
  }
  function setRows(next) {
    const was = rows;
    rows = next;
    if (!next.length || next === was) return;
    const left = was.findIndex((r) => r.date === next[0].date);
    if (left >= 0 && next.length >= was.length - left) {
      let from = 0;
      while (from + left < was.length && same(was[from + left], next[from])) from++;
      const newest = was.length - 1 - left;
      if (setup.events && from >= newest - 1 && from <= newest) {
        const len = read()[tail], starts = new Float64Array(blood.memory.buffer, ...times);
        for (let i = from; i <= newest; i++) if (len - 1 - newest + i >= 0) starts[len - 1 - newest + i] = startOf(next, i);
      }
      const inserted = setup.events && from < newest - 1 && from < next.length && was[from + left].date !== next[from].date;
      if (!inserted) {
        if (from < next.length) send(from, next, true);
        return;
      }
    }
    const added = left < 0 && was.length ? Math.max(0, next.findIndex((r) => r.date === was[0].date)) : 0;
    blood.b_app_clear(...live, ...packed, -added);
    send(0, next, false);
  }
  const family = getComputedStyle(host).fontFamily;
  let shares = [0.2, 0.2];
  function letters() {
    paint.save();
    paint.font = `100px ${family}`;
    const widths = Array.from({ length: 95 }, (_, i) => paint.measureText(String.fromCharCode(32 + i)).width / 100);
    paint.restore();
    new Float64Array(blood.memory.buffer, small[0], 95).set(widths);
    blood.b_app_font(...ink, small[0], 95);
    digit = Math.max(...widths.slice(16, 26));
  }
  let digit = 0.65;
  void document.fonts?.load(`12px ${family}`).then(() => {
    if (gone || !setup) return;
    letters();
    look(rows);
    stir();
  });
  let palette;
  function update(next, list, view2) {
    const old = setup;
    const restart = !old || !rows.length || old.style !== next.style || old.kind !== next.kind || old.bar !== next.bar || old.key !== next.key || old.decimals !== next.decimals || old.scale.log !== next.scale.log;
    if (!restart && JSON.stringify(old) === JSON.stringify(next)) {
      setRows(list);
      return stir();
    }
    setup = next;
    log = next.scale.log;
    canvas.dataset.chartStyle = next.kind ?? (next.style === "candles" ? "candlestick" : next.style);
    const { theme: t } = next, candles = next.style === "candles";
    const all = [...candles ? [] : [{ key: next.key, color: t.main }], ...next.lines].slice(0, MOST_LINES);
    const relined = fields.join() !== all.map((l) => l.key).join();
    fields = all.map((l) => l.key);
    palette = {
      grid: t.edge,
      up: t.up,
      down: t.down,
      cross: `${t.main}2e`,
      text: t.dim,
      still: `${t.dim}b0`,
      lines: [...Array.from({ length: MOST_LINES }, (_, i) => (i || candles || !next.kind ? all[i]?.color : "#00000000") ?? "#000000"), next.accent, next.accent, `${t.up}80`, `${t.down}80`]
    };
    if (restart) {
      blood.b_app_start(...live, ...ink, ...packed, devicePixelRatio, 0.6, next.bar, ["candles", "line", "area"].indexOf(next.style));
      letters();
      blood.b_app_panels(...live, ...shares);
      const closes2 = list.map((r) => values(r)[3]).filter(finite), last = closes2[closes2.length - 1] ?? 0;
      origin = log ? Math.log(last) : Math.min(...closes2) > last / 2 ? last : 0;
    }
    blood.b_app_kind(...live, +!!next.zero, next.detail);
    look(list);
    new Uint32Array(blood.memory.buffer, small[0], MOST_LINES).set(all.map((l) => number(l.color)));
    blood.b_app_lines(...live, +log, ...data, ...packed, ...blocks, small[0], all.length, +(next.volume && candles), candles ? next.rsi : 0);
    blood.b_app_range(...live, +!!next.range, next.range?.[0] ?? 0, next.range?.[1] ?? 0);
    const names = new Uint8Array(blood.memory.buffer, small[0], MOST_LINES * NAME).fill(0);
    all.forEach((l, i) => names.set(new TextEncoder().encode((l.name ?? "").replace(/[^ -~]/g, "")).subarray(0, NAME), i * NAME));
    blood.b_app_names(...ink, small[0], names.length);
    closes = 0;
    scale(Date.now() / 1e3);
    layout();
    if (restart) {
      rows = list;
      send(0, list, false);
      blood.b_app_view(...live, view2.count, view2.offset, 0);
    } else {
      if (relined) send(0, rows, true);
      setRows(list);
    }
    stir();
  }
  let ticking = 0;
  function scale(now) {
    const { flip, extras, timeframe } = setup.scale, counts = !!(extras & EXTRAS.countdown);
    blood.b_app_scale(...live, +flip, extras, closes);
    clearInterval(ticking);
    if (counts) ticking = window.setInterval(() => stir(50), 1e3);
  }
  function look(list) {
    const { theme: t, decimals, suffix, levels, uprights } = setup;
    const widest = Math.max(1, ...list.slice(-600).map((r) => Math.abs(Number(values(r)[1])) || 0));
    let chars = Math.floor(widest * 1.02).toLocaleString("en-US").length + (decimals ? decimals + 1 : 0) + suffix.length;
    const every = list.map((r) => values(r)[3]).filter((v) => finite(v) && v !== 0).map(Math.abs);
    const least = every.reduce((a, b) => Math.min(a, b), Infinity), most = every.reduce((a, b) => Math.max(a, b), 0);
    if (log && least < 0.1) chars = Math.max(chars, 8);
    if (setup.scale.extras & EXTRAS.percentage && every.length) chars = Math.max("-100.00%".length, `${Math.floor(most / least * 100).toLocaleString("en-US")}.00%`.length);
    room = Math.max(46, Math.ceil(chars * 12 * digit) + 11);
    new Float64Array(blood.memory.buffer, small[0], 17).set([
      ...[t.up, t.down, t.dim, t.strong, t.card, t.plain, t.edge, t.edge, t.dim].map(number),
      suffix.charCodeAt(0) || 0,
      decimals,
      origin,
      room,
      +levels,
      +uprights,
      +list.some((r) => finite(r.volume) && r.volume % 1 !== 0),
      +log
    ]);
    blood.b_app_theme(...live, ...ink, small[0], 17);
  }
  function layout() {
    dpr = devicePixelRatio;
    width = host.clientWidth;
    height = host.clientHeight;
    if (!width || !height) return;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    blood.b_app_sharpness(...live, dpr);
    blood.b_live_layout(...live, width, height, 0, 0);
    const across = width + 4;
    const larger = (was, n, bytes) => {
      if (n <= was[1]) return was;
      if (was[0]) blood.blood_free(was[0], was[1] * bytes);
      return [alloc(n * bytes), n];
    };
    shapes = larger(shapes, across * 3 * 6, 2);
    lines = larger(lines, across * 16, 4);
    ends = larger(ends, across, 4);
  }
  function draw(ms) {
    const now = (performance.timeOrigin + ms) / 1e3;
    if (setup.scale.extras & EXTRAS.countdown && now >= closes) scale(now);
    blood.b_app_frame(...live, ...ink, ...data, ...times, ...packed, ...blocks, ...shapes, ...lines, ...ends, now, ...answer);
    const memory = blood.memory.buffer, out = read();
    let at2 = shapes[0], lineAt = lines[0];
    const plots = Array.from({ length: out[0] }, (_, k) => {
      const [all, pieces, each, x, step, left, top, w, h, color] = out.subarray(HEAD2 + k * ROW);
      const count = k || !setup.kind ? all : 0;
      const plot = { at: at2, shapes: count, plot: count, lineAt, pieces, each, color, walk: [x, step], left, top, inner: [w, h], outer: [w, h] };
      at2 += all * 12;
      lineAt += pieces * 4;
      return plot;
    });
    const gl = surface(), card2 = screen();
    if (gl.width < canvas.width || gl.height < canvas.height) {
      card2.resize(Math.max(gl.width / dpr, width), Math.max(gl.height / dpr, height));
    }
    recolor(palette);
    card2.draw(memory, plots);
    ink2(memory, out[1], gl, out.slice());
  }
  function drawKind(out) {
    const { kind, theme: t, look: look2 } = setup, len = out[tail], span = out[5], end = out[tail + 6];
    const [left, top, w, h] = out.subarray(HEAD2 + 5, HEAD2 + 9);
    const from = Math.max(0, Math.floor(end - span) - 3), to = Math.min(len, Math.ceil(end) + 3), n = to - from;
    if (n < 1 || !(w > 0) || !(h > 0)) return;
    const all = new Float32Array(blood.memory.buffer, ...data), candles = new Float32Array(5 * n);
    for (let c = 0; c < 5; c++) candles.set(all.subarray(c * CAP + from, c * CAP + to), c * n);
    const zero = log ? Math.exp(origin) : origin, plain = (v) => log ? Math.exp(v + origin) - zero : v;
    if (log) for (let i = 0; i < 4 * n; i++) candles[i] = plain(candles[i]);
    const f = log ? Math.log : (v) => v, low = f(out[tail + 4]), high = f(out[tail + 5]);
    let extra;
    if (kind === "kagi" || kind === "pnf") {
      extra = new Float32Array(6 * n);
      for (let i = 0; i < n; i++) {
        const r = eventAt(from + i);
        extra[n + i] = r?.rising == null ? -1 : +r.rising;
        extra[2 * n + i] = +!!r?.thick;
        extra[3 * n + i] = r?.turn == null ? UNUSED : r.turn - zero;
        extra[4 * n + i] = r?.boxes ?? 1;
      }
    }
    const step = w / span, first = Math.max(0, Math.ceil(end - span));
    pen.save();
    pen.beginPath();
    pen.rect(left, top, w, h);
    pen.clip();
    pen.series({
      style: STYLES[kind],
      count: n,
      candles,
      extra,
      look: [left + (from + 0.5 - (end - span)) * step, step, low, high - low, h, +log, +setup.scale.flip, zero, dpr, look2.opacity, look2.width * dpr, 0, GRADIENT_ALPHA_MAX, GRADIENT_ALPHA_MIN, 2, plain(all[3 * CAP + Math.min(first, len - 1)])],
      colors: [t.up, t.down, t.main, t.dim, t.dim, t.strong],
      dash: look2.dash?.split(" ").map((v) => Number(v) * dpr) ?? []
    });
    pen.restore();
    pen.flush();
  }
  function ink2(memory, count, gl, out) {
    const c = paint;
    let whole = new Uint32Array(memory, ink[0], MARKS / 4), parts = new Float32Array(memory, ink[0], MARKS / 4);
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.clearRect(0, 0, canvas.width, canvas.height);
    c.scale(dpr, dpr);
    c.textBaseline = "middle";
    let font = "";
    for (const front of [false, true]) {
      if (front) {
        if (setup.kind) {
          drawKind(out);
          memory = blood.memory.buffer;
          whole = new Uint32Array(memory, ink[0], MARKS / 4);
          parts = new Float32Array(memory, ink[0], MARKS / 4);
        }
        c.globalAlpha = 1;
        c.drawImage(gl, 0, 0, canvas.width, canvas.height, 0, 0, canvas.width / dpr, canvas.height / dpr);
      }
      for (let o = 0; o < count * 9; o += 9) {
        const kind = whole[o];
        if (kind !== UNDER !== front) continue;
        const x = parts[o + 1], y = parts[o + 2], w = parts[o + 3], h = parts[o + 4], from = whole[o + 7];
        c.fillStyle = css(whole[o + 5]);
        c.globalAlpha = parts[o + 6];
        if (kind === UNDER || kind === FRONT) c.fillRect(x, y, w, h);
        else if (kind === DASHES) for (let d = 0; d < w + h; d += from) {
          if (h) c.fillRect(x, y + d, 1 / dpr, 3);
          else c.fillRect(x + d, y, 3, 1 / dpr);
        }
        else if (kind === TEXT) {
          const next = `${w}px ${family}`;
          if (next !== font) c.font = font = next;
          c.fillText(String.fromCharCode(...new Uint8Array(memory, ink[0] + MARKS + from, whole[o + 8])), x, y);
        } else {
          c.beginPath();
          if (kind === TAG) c.roundRect(x, y, w, h, 4);
          else c.arc(x, y, w, 0, 7);
          if (kind === RING) {
            c.strokeStyle = c.fillStyle;
            c.fillStyle = setup.theme.card;
            c.lineWidth = 2.5;
          }
          c.fill();
          if (kind === RING) c.stroke();
        }
      }
    }
  }
  let box = { left: 0, top: 0, width: 0, height: 0 };
  const meter = { frames: 0, spent: 0 };
  function frame2(ms) {
    if (gone || !visible || !setup || rows.length < 2 || !width) return false;
    if (dpr !== devicePixelRatio) layout();
    const began = performance.now();
    draw(ms);
    meter.frames++;
    meter.spent += performance.now() - began;
    const out = read();
    const [left, top, w, h] = Array.from(out.subarray(HEAD2 + 5, HEAD2 + 9), (v) => v / dpr);
    if (left !== box.left || top !== box.top || w !== box.width || h !== box.height) events.placed(box = { left, top, width: w, height: h });
    const candle = out[tail + 1];
    if (candle !== hovered) {
      hovered = candle;
      events.hover(candle < 0 ? null : setup.events ? eventAt(candle) ?? null : rowAt(new Float64Array(blood.memory.buffer, ...times)[candle]));
    }
    events.drawn();
    const still = Math.abs(out[tail + 2] - out[5]) < out[5] * 2e-3;
    if (unsaved && still && ms - touched > 220) {
      unsaved = false;
      events.moved(view());
    }
    return unsaved || performance.now() < until;
  }
  const eventAt = (candle) => rows[candle - (read()[tail] - rows.length)];
  function rowAt(time) {
    let lo = 0, hi = rows.length;
    while (lo < hi) {
      const mid = lo + hi >> 1;
      if (Date.parse(rows[mid].date) / 1e3 < time) lo = mid + 1;
      else hi = mid;
    }
    return rows[Math.min(lo, rows.length - 1)] ?? null;
  }
  function view() {
    const out = read(), following = out[7] === 1;
    return { count: Math.round(out[5] * 0.93), offset: following ? 0 : Math.max(0, Math.round(out[tail] - out[tail + 6])) };
  }
  const stop = new AbortController();
  const on = (name, act, passive = true) => host.addEventListener(name, act, { signal: stop.signal, passive });
  const at = (e) => {
    const b = host.getBoundingClientRect();
    return [e.clientX - b.left, e.clientY - b.top];
  };
  const moved = () => {
    touched = performance.now();
    unsaved = true;
    stir();
  };
  let scrolled = 0, ours = false;
  addEventListener("wheel", (e) => {
    if (e.timeStamp - scrolled > 160) ours = host.contains(e.target);
    scrolled = e.timeStamp;
  }, { signal: stop.signal, passive: true, capture: true });
  on("wheel", (e) => {
    if (!ours || events.busy(e)) return;
    e.preventDefault();
    const unit = [1, 16, 400][e.deltaMode];
    blood.b_live_wheel(...live, e.deltaX * unit, e.deltaY * unit, +e.shiftKey, +e.ctrlKey, ...at(e));
    moved();
  }, false);
  let pinched = 1;
  for (const name of ["gesturestart", "gesturechange"]) {
    host.addEventListener(name, (event) => {
      const e = event;
      e.preventDefault();
      if (name === "gesturechange") blood.b_live_zoom(...live, pinched / e.scale, ...at(e));
      pinched = e.scale;
      moved();
    }, { signal: stop.signal });
  }
  let dragging = 0;
  on("pointerdown", (e) => {
    if (e.button || events.busy(e)) return;
    host.setPointerCapture(e.pointerId);
    blood.b_live_down(...live, e.pointerId, ...at(e));
    dragging++;
    stir();
  });
  on("pointermove", (e) => {
    host.style.cursor = CURSORS[blood.b_live_move(...live, e.pointerId, ...at(e), e.timeStamp)];
    if (dragging) moved();
    else stir();
  });
  for (const name of ["pointerup", "pointercancel"]) {
    on(name, (e) => {
      dragging = Math.max(0, dragging - 1);
      blood.b_live_up(...live, e.pointerId, e.timeStamp, +(e.pointerType === "touch"));
      stir(1500);
    });
  }
  on("pointerleave", () => {
    blood.b_live_leave(...live);
    stir();
  });
  on("dblclick", (e) => {
    if (events.busy(e)) return;
    blood.b_live_now(...live);
    unsaved = false;
    stir();
    events.reset();
  });
  on("keydown", (e) => {
    if (events.busy(e)) return;
    const far = e.shiftKey ? 0.5 : 0.1, zoom = (by) => blood.b_live_zoom(...live, by, 1e6, 0);
    if (e.key === "ArrowLeft") blood.b_live_pan(...live, -far);
    else if (e.key === "ArrowRight") blood.b_live_pan(...live, far);
    else if (e.key === "+" || e.key === "=" || e.key === "ArrowUp") zoom(0.8);
    else if (e.key === "-" || e.key === "ArrowDown") zoom(1.25);
    else if (e.key === "End" || e.key === "Home") blood.b_live_now(...live);
    else return;
    e.preventDefault();
    moved();
  }, false);
  const sized = new ResizeObserver(() => {
    if (!setup) return;
    layout();
    if (visible && rows.length > 1 && width) draw(performance.now());
    stir();
  });
  sized.observe(host);
  const seen = new IntersectionObserver(([x]) => {
    visible = x.isIntersecting;
    stir();
  });
  seen.observe(host);
  document.addEventListener("visibilitychange", () => stir(), { signal: stop.signal });
  return {
    update,
    /** Newer rows for the same chart. */
    rows(list) {
      if (!setup) return;
      setRows(list);
      stir();
    },
    /** Glides to another part of the history. */
    show(view2) {
      unsaved = false;
      blood.b_app_view(...live, view2.count, view2.offset, 1);
      stir();
    },
    /** How much of the height volume and RSI take. */
    panels(volume, rsi) {
      shares = [volume, rsi];
      blood.b_app_panels(...live, volume, rsi);
      stir();
    },
    /** Shows this price range, or fits the prices again. */
    range(range) {
      blood.b_app_range(...live, +!!range, range?.[0] ?? 0, range?.[1] ?? 0);
      stir();
    },
    /** The view in numbers, also for tests. */
    get state() {
      const out = read();
      return {
        ...view(),
        width,
        height,
        box,
        candles: out[tail],
        end: out[tail + 6],
        span: out[5],
        newest: out[tail + 3],
        low: out[tail + 4],
        high: out[tail + 5],
        following: out[7] === 1,
        magnet: out[9],
        x: out[10],
        y: out[11],
        trading,
        log,
        flip: !!setup?.scale.flip
      };
    },
    /** The newest candle as built from trades, and as shown, for tests. */
    studySource() {
      if (!setup || setup.style !== "candles" || setup.events) return;
      const out = read(), n = out[tail], end = out[tail + 6];
      const dates = new Float64Array(blood.memory.buffer, ...times);
      return {
        n,
        start: end - out[5],
        end,
        left: box.left,
        width: box.width,
        capacity: CAP,
        offset: 0,
        values: new Float32Array(blood.memory.buffer, ...data),
        price: (value) => log ? Math.exp(value + origin) : value + origin,
        seconds: (i) => dates[i],
        extra: (i, field) => {
          const row = rows[rows.length - n + i];
          return row && Date.parse(row.date) / 1e3 === dates[i] ? row[field] : void 0;
        }
      };
    },
    get candles() {
      const real = (v) => log ? Math.exp(v + origin) : v + origin;
      const len = read()[tail], d = new Float32Array(blood.memory.buffer, ...data), t = new Float64Array(blood.memory.buffer, ...times);
      return Array.from({ length: Math.min(len, 60) }, (_, k) => {
        const i = len - Math.min(len, 60) + k;
        return { time: t[i], open: real(d[i]), high: real(d[CAP + i]), low: real(d[2 * CAP + i]), close: real(d[3 * CAP + i]), volume: d[4 * CAP + i] };
      });
    },
    meter,
    destroy() {
      gone = true;
      clearInterval(ticking);
      sleep(frame2);
      stop.abort();
      sized.disconnect();
      seen.disconnect();
      canvas.remove();
      for (const [at2, bytes] of mine) blood.blood_free(at2, bytes);
      for (const [[at2, n], bytes] of [[shapes, 2], [lines, 4], [ends, 4]]) if (at2) blood.blood_free(at2, n * bytes);
    }
  };
}
export {
  EXTRAS,
  bloodChart,
  bloodStatus,
  load
};
