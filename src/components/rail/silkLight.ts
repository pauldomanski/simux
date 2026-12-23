


/** A whole turn. */
export const TAU = Math.PI * 2;

/** HER MOTIONS, LIVE: each is a phase that turns once a period, in seconds. Per ribbon in turn: the sway of its angle,
 *  its long wave, its ripple, its twist travelling along it, its depth and its colour; then her whole flow's drift
 *  (41.3 and 35.9), her smoke (43.7), her outline (13.1) and her heart's breath (6.3). No two share a period, so she
 *  never visibly loops. */
export const SILK_PERIODS: readonly number[] = [
  23.7, 9.7, 17.3, 7.9, 29.3, 19.3, 31.3, 12.3, 13.7, 10.3, 37.1, 22.9,
  19.9, 11.1, 21.1, 8.7, 33.7, 26.3, 27.1, 14.9, 15.9, 12.7, 25.3, 17.9,
  41.3, 35.9, 43.7, 13.1, 6.3,
];

/** Where each motion starts its turn, spread by the golden ratio as the page spreads them. */
export const SILK_OFFSETS: readonly number[] = SILK_PERIODS.map((_, i) => ((i * 0.618034 + 0.137) % 1) * TAU);

/** Her rest pose: the flow time she is drawn at under Reduce Motion, and her still picture's pose. */
export const SILK_STILL_FLOW = 3.0;
/** Her hover amount eases in over 400 ms and out over 600 ms. */
export const SILK_HOVER_IN_MS = 400;
export const SILK_HOVER_OUT_MS = 600;
/** Her call's whole window, in seconds of her own clock: past it her call is over. She settles by 4.8 s inside it. */
export const SILK_CALL_S = 6;
/** Her canvas, in points: her 60 point face box with 4 points of feather each side. */
export const SILK_POINTS = 68;

/** Her 29 phases at `flow` seconds of her own flow, into `out` (the page's phases, live). */
export function silkPhases(flow: number, out: Float32Array): Float32Array {
  for (let i = 0; i < SILK_PERIODS.length; i += 1) {
    out[i] = ((flow / SILK_PERIODS[i]) % 1) * TAU + SILK_OFFSETS[i];
  }
  return out;
}

export function clamp01(x: number): number { return x < 0 ? 0 : x > 1 ? 1 : x; }
export function sstep(a: number, b: number, x: number): number { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); }
export function easeIO(x: number): number { x = clamp01(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; }

/** One moment of her call: how far she has drawn her light in, how far she surges, and her three waves (radius and
 *  strength each). */
export interface SilkCall { gather: number; surge: number; w: number[] }

/** HER CALL, `c` seconds after it starts: she draws her light in (gather), then surges, and three soft waves of light run
 *  out along her silk and dissolve, 0.85 s apart. She settles by herself by 4.8 s. */
export function silkCallAt(c: number): SilkCall {
  const o: SilkCall = { gather: 0, surge: 0, w: [0, 0, 0, 0, 0, 0] };
  if (c < 0 || c > 6) return o;
  o.gather = sstep(0, 0.35, c) * (1 - sstep(0.35, 0.8, c));
  o.surge = sstep(0.3, 0.9, c) * (1 - sstep(1.5, 4.8, c));
  const starts = [0.4, 1.25, 2.1];
  const amps = [1.5, 1.0, 0.6];
  for (let k = 0; k < 3; k += 1) {
    const q = (c - starts[k]) / 1.15;
    if (q > 0 && q < 1) {
      o.w[k * 2] = 0.03 + 0.52 * (1 - Math.pow(1 - q, 1.6));
      o.w[k * 2 + 1] = amps[k] * sstep(0, 0.12, q) * Math.pow(1 - q, 1.3);
    }
  }
  return o;
}

/** Her pace: her flow quickens to 1.4 times under the pointer and up to 2.4 times as she surges. */
export function silkRateAt(h: number, surge: number): number { return 1 + 0.4 * h + 1.4 * surge; }

/* THE PICTURE OF HER: the page's fragment shader, byte for byte. */
export const SILK_FS = [
  'precision highp float;',
  'uniform vec2 uRes; uniform float uPh[29]; uniform float uHover; uniform vec2 uDir;',
  'uniform float uGather; uniform float uSurge; uniform vec2 uW1; uniform vec2 uW2; uniform vec2 uW3;',
  'uniform float uAA; uniform float uExpo;',
  'const vec3 C1 = vec3(1.0, 0.5608, 0.2902);',
  'const vec3 C2 = vec3(1.0, 0.3529, 0.3333);',
  'const vec3 C3 = vec3(1.0, 0.2941, 0.4745);',
  'const vec3 C4 = vec3(1.0, 0.2275, 0.6235);',
  'vec3 grad(float h) {',
  '  h = clamp(h, 0.0, 1.0);',
  '  vec3 a = mix(C4, C3, smoothstep(0.0, 0.34, h));',
  '  a = mix(a, C2, smoothstep(0.30, 0.66, h));',
  '  return mix(a, C1, smoothstep(0.62, 1.0, h));',
  '}',
  'mat2 rot(float a) { float c = cos(a); float s = sin(a); return mat2(c, s, -s, c); }',
  'float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }',
  'float vnoise(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);',
  '  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y); }',
  /* One ribbon of silk: a soft band along a gently waving line, twisting as it goes (narrow and bright where it turns
     edge on, broad and translucent where it faces us), a fine light along its hems, and light in smoke round it. */
  'void ribbon(vec2 p, float base, float w, float A1, float k1, float A2, float k2, float kt,',
  '  float pr, float p1, float p2, float pt, float pd, float pc, float hb, inout float H, inout float I) {',
  '  float a = base + 0.42 * sin(pr);',
  '  vec2 q = rot(-a) * p;',
  '  float u = q.x;',
  '  float bend = 0.85 * cos(pr + 1.3);',
  '  float off = 0.06 * sin(pd + 0.7);',
  '  float yc = off + bend * u * u + A1 * sin(k1 * u + p1) + A2 * sin(k2 * u - p2);',
  '  float dy = 2.0 * bend * u + A1 * k1 * cos(k1 * u + p1) + A2 * k2 * cos(k2 * u - p2);',
  '  float d = (q.y - yc) * inversesqrt(1.0 + dy * dy);',
  '  float c = cos(kt * u - pt);',
  '  float ac = abs(c);',
  '  float z = sin(pd);',
  '  float hw = w * (0.24 + 0.76 * ac) * (1.0 - 0.16 * z);',
  '  float soft = mix(0.96, 0.66, 0.5 + 0.5 * z);',
  '  float ad = abs(d);',
  '  float band = 1.0 - smoothstep(hw * (1.0 - soft), hw + uAA, ad);',
  '  float sheen = 0.32 + 0.85 * pow(1.0 - ac, 2.0);',
  '  float e = (ad - hw) / (0.012 + uAA);',
  '  float hem = exp(-e * e) * 0.07 * ac;',
  '  float g = ad / (hw + 0.05);',
  '  float glow = exp(-g * g) * 0.10;',
  '  float depth = mix(0.55, 1.12, 0.5 + 0.5 * z);',
  '  float it = (band * sheen + hem + glow) * depth;',
  '  float h = hb + 0.35 * sin(u * 2.6 + pc) + 0.12 * c;',
  '  H += h * it; I += it;',
  '}',
  'void main() {',
  '  vec2 p = (gl_FragCoord.xy / uRes - 0.5) * (68.0 / 60.0);',
  '  vec2 lean = uDir * (0.035 * uHover);',
  '  vec2 pc = p - lean;',
  '  float r = length(pc);',
  '  vec2 pr = pc * (1.0 + 0.10 * uGather - 0.06 * uSurge) - 0.02 * vec2(sin(uPh[24]), cos(uPh[25]));',
  '  float H = 0.0; float I = 0.0;',
  '  ribbon(pr, 0.20, 0.072, 0.10, 4.2, 0.035, 9.0, 7.5, uPh[0], uPh[1], uPh[2], uPh[3], uPh[4], uPh[5], 0.62, H, I);',
  '  ribbon(pr, 0.985, 0.062, 0.09, 5.1, 0.030, 8.0, 9.0, uPh[6], uPh[7], uPh[8], uPh[9], uPh[10], uPh[11], 0.30, H, I);',
  '  ribbon(pr, 1.77, 0.068, 0.11, 3.7, 0.040, 10.0, 6.5, uPh[12], uPh[13], uPh[14], uPh[15], uPh[16], uPh[17], 0.80, H, I);',
  '  ribbon(pr, 2.55, 0.050, 0.08, 4.8, 0.025, 11.0, 10.0, uPh[18], uPh[19], uPh[20], uPh[21], uPh[22], uPh[23], 0.14, H, I);',
  /* Her call: soft waves of light run out along the silk only, so no ring is ever drawn. */
  '  float q1 = (r - uW1.x) / 0.075; float q2 = (r - uW2.x) / 0.075; float q3 = (r - uW3.x) / 0.075;',
  '  float wv = 1.0 + uW1.y * exp(-q1 * q1) + uW2.y * exp(-q2 * q2) + uW3.y * exp(-q3 * q3);',
  '  I *= wv; H *= wv;',
  /* She notices him: the side toward his pointer brightens and warms. */
  '  float side = dot(pc / max(r, 1e-4), uDir) * smoothstep(0.03, 0.30, r);',
  '  float sk = 1.0 + 0.32 * uHover * side;',
  '  I *= sk; H *= sk;',
  '  vec2 hp = pr * 3.2 + 0.6 * vec2(cos(uPh[26]), sin(uPh[26]));',
  '  float n = vnoise(hp) * 0.6 + vnoise(hp * 2.1 + 3.7) * 0.4;',
  '  float hz = n * 0.15 * smoothstep(0.0, 0.6, I);',
  '  H += 0.12 * hz; I += hz;',
  /* No edge: her light thins out into the dark, on a soft outline that changes with angle and time. */
  '  float th = atan(pc.y, pc.x);',
  '  float R = 0.465 + 0.05 * sin(3.0 * th + uPh[27]) + 0.03 * sin(2.0 * th - uPh[24]);',
  '  R *= 1.0 - 0.06 * uGather + 0.03 * uSurge;',
  '  float E = 1.0 - smoothstep(R * 0.30, R, r);',
  '  float ex = E * uExpo * (1.0 + 0.85 * uSurge + 0.12 * uHover);',
  '  I *= ex; H *= ex;',
  '  float hm = H / max(I, 1e-4) + 0.12 * uHover * side;',
  '  float L = 1.0 - exp(-I * 1.7);',
  '  hm *= mix(0.30, 1.0, smoothstep(0.12, 0.70, L));',
  '  vec3 col = grad(hm) * L;',
  '  col = mix(col, vec3(1.0, 0.86, 0.80), smoothstep(1.1, 3.2, I) * 0.45);',
  /* Her heart: a soft white core, warmer when he is near, blooming when she calls. */
  '  float br = 0.5 + 0.5 * sin(uPh[28]);',
  '  float ca = (0.52 + 0.12 * br + 0.30 * uHover + 0.45 * uSurge + 0.25 * uGather) * uExpo;',
  '  float hb2 = (0.30 + 0.25 * uHover + 0.95 * uSurge) * uExpo;',
  '  vec2 cq = pc + lean * 0.5;',
  '  float rc2 = dot(cq, cq);',
  '  float core = exp(-rc2 / 0.0026) * ca;',
  '  float halo = exp(-rc2 / 0.022) * hb2 * 0.42;',
  '  col += grad(0.86) * halo * (1.0 - L * 0.6);',
  '  vec3 cc = mix(vec3(1.0, 0.70, 0.52), vec3(1.0, 0.97, 0.94), smoothstep(0.5, 1.1, core));',
  '  cc = mix(cc, vec3(1.0, 0.76, 0.58), 0.35 * uHover);',
  '  col = mix(col, cc, 1.0 - exp(-core * 1.6));',
  '  col = clamp(col, 0.0, 1.0);',
  '  float al = max(col.r, max(col.g, col.b));',
  '  gl_FragColor = vec4(col, al);',
  '}'
].join('\n');
export const SILK_VS = 'attribute vec2 a; void main() { gl_Position = vec4(a, 0.0, 1.0); }';

/** What one frame of her is drawn from. */
export interface SilkState {
  ph: Float32Array;
  hover: number;
  dir: [number, number];
  gather: number;
  surge: number;
  w: number[];
  expo: number;
}

/** Her rest state at flow time zero, as the page starts her. */
export function silkStartState(): SilkState {
  return { ph: new Float32Array(SILK_PERIODS.length), hover: 0, dir: [1, 0], gather: 0, surge: 0, w: [0, 0, 0, 0, 0, 0], expo: 1 };
}

/** One face of her on one canvas. */
export interface SilkFace {
  /** Sets her backing to `px` pixels square; true when it changed, which clears the canvas. */
  size(px: number): boolean;
  draw(st: SilkState): void;
  dispose(): void;
}

/** One face of her on `canvas`, the page's makeFace: WebGL 1 at highp, one full canvas triangle, a transparent canvas
 *  with premultiplied alpha over her row's own ground. In the app her drawing buffer is NOT preserved (the page keeps it
 *  only so its frames can be filmed). Null where WebGL is missing or her program does not build; nothing is written to
 *  the console either way, and her row stands her still picture instead. */
export function makeSilkFace(canvas: HTMLCanvasElement): SilkFace | null {
  let gl: WebGLRenderingContext | null = null;
  try {
    gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: false, antialias: false });
  } catch {
    gl = null;
  }
  if (!gl) return null;
  const g = gl;
  const shader = (type: number, src: string): WebGLShader | null => {
    const s = g.createShader(type);
    if (!s) return null;
    g.shaderSource(s, src);
    g.compileShader(s);
    return g.getShaderParameter(s, g.COMPILE_STATUS) ? s : null;
  };
  const vs = shader(g.VERTEX_SHADER, SILK_VS);
  const fs = shader(g.FRAGMENT_SHADER, SILK_FS);
  const pg = g.createProgram();
  if (!vs || !fs || !pg) return null;
  g.attachShader(pg, vs);
  g.attachShader(pg, fs);
  g.linkProgram(pg);
  if (!g.getProgramParameter(pg, g.LINK_STATUS)) return null;
  g.useProgram(pg);
  const buffer = g.createBuffer();
  g.bindBuffer(g.ARRAY_BUFFER, buffer);
  g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
  const at = g.getAttribLocation(pg, 'a');
  g.enableVertexAttribArray(at);
  g.vertexAttribPointer(at, 2, g.FLOAT, false, 0, 0);
  const L: Record<string, WebGLUniformLocation | null> = {};
  for (const n of ['uRes', 'uPh', 'uHover', 'uDir', 'uGather', 'uSurge', 'uW1', 'uW2', 'uW3', 'uAA', 'uExpo']) {
    L[n] = g.getUniformLocation(pg, n);
  }
  return {
    size(px: number): boolean {
      const n = Math.max(8, Math.round(px));
      if (canvas.width === n && canvas.height === n) return false;
      canvas.width = n;
      canvas.height = n;
      return true;
    },
    draw(st: SilkState): void {
      const n = canvas.width;
      g.viewport(0, 0, n, n);
      g.clearColor(0, 0, 0, 0);
      g.clear(g.COLOR_BUFFER_BIT);
      g.uniform2f(L.uRes, n, n);
      g.uniform1fv(L.uPh, st.ph);
      g.uniform1f(L.uHover, st.hover);
      g.uniform2f(L.uDir, st.dir[0], st.dir[1]);
      g.uniform1f(L.uGather, st.gather);
      g.uniform1f(L.uSurge, st.surge);
      g.uniform2f(L.uW1, st.w[0], st.w[1]);
      g.uniform2f(L.uW2, st.w[2], st.w[3]);
      g.uniform2f(L.uW3, st.w[4], st.w[5]);
      g.uniform1f(L.uAA, 68 / (60 * n));
      g.uniform1f(L.uExpo, st.expo);
      g.drawArrays(g.TRIANGLES, 0, 3);
    },
    dispose(): void {
      g.deleteProgram(pg);
      g.deleteShader(vs);
      g.deleteShader(fs);
      g.deleteBuffer(buffer);
    },
  };
}

/** The clock her loop runs on: the window's own display frames in the app, a test's own under test. */
export interface SilkClock {
  now(): number;
  request(frame: (now: number) => void): number;
  cancel(id: number): void;
}

/** The window's own clock: performance.now and the display's animation frames. */
export function windowClock(): SilkClock {
  return {
    now: () => performance.now(),
    request: (frame) => window.requestAnimationFrame(frame),
    cancel: (id) => window.cancelAnimationFrame(id),
  };
}

/** Anything that draws one frame of her: her GL face, or a test's own sink. */
export interface SilkSink { draw(st: SilkState): void; size?(px: number): boolean }

const alive = new Set<SilkEngine>();

/** Her engines alive now: read only by the tests and by the prototype's counts of her frames. */
export function silkEnginesForTest(): SilkEngine[] { return [...alive]; }

/** HER FRAME LOOP, the page's live clock. At rest she draws every other display frame; under the pointer and while she
 *  calls, every frame. Under Reduce Motion she is drawn at her rest pose and her loop stops; a hover or a call runs it
 *  only while something changes. Paused, her frame is cancelled and she holds her pose; woken, she carries on from the
 *  phase she held (her first frame back moves her by nothing). */
export class SilkEngine {
  /** Frames her loop has run, and pictures she has drawn. */
  frames = 0;
  draws = 0;
  readonly st: SilkState = silkStartState();
  private raf = 0;
  private last = 0;
  private flow = 0;
  private frameSkip = false;
  private readonly hov = { from: 0, to: 0, t0: 0, value: 0 };
  private callS = -1;
  private readonly ptr = { x: 1, y: 0 };
  private reduce: boolean;
  private front: boolean;
  private disposed = false;
  private face: SilkSink | null;
  private readonly clock: SilkClock;

  constructor(face: SilkSink | null, clock: SilkClock, opts: { reduce: boolean; front: boolean }) {
    this.face = face;
    this.clock = clock;
    this.reduce = opts.reduce;
    this.front = opts.front;
    alive.add(this);
  }

  /** Seconds of her own flow so far: it moves only while her loop runs. */
  get flowSeconds(): number { return this.flow; }
  /** Seconds into her call, or -1 while she is not calling. */
  get callSeconds(): number { return this.callS; }
  /** True while a frame of hers is asked of the display. */
  get running(): boolean { return this.raf !== 0; }
  /** True while she is paused out of front. */
  get paused(): boolean { return !this.front; }
  get reduced(): boolean { return this.reduce; }

  /** Her first picture, drawn at once (so her row never paints her empty), then her loop. */
  start(): void {
    silkPhases(this.reduce ? SILK_STILL_FLOW : 0, this.st.ph);
    this.paint();
    this.wake();
  }

  /** Her backing at `px` pixels square; a canvas that changed size is drawn again at once, never left clear. */
  resize(px: number): void {
    if (this.face?.size?.(px)) this.paint();
  }

  /** A new face after a lost context comes back, or null while it is lost. */
  setFace(face: SilkSink | null): void {
    this.face = face;
    if (face !== null) {
      this.paint();
      this.wake();
    } else {
      this.stop();
    }
  }

  /** In front or not: out of front her frame is cancelled and she holds her pose. */
  setFront(front: boolean): void {
    if (front === this.front) return;
    this.front = front;
    if (front) this.wake();
    else this.stop();
  }

  /** Reduce Motion, read live. */
  setReduce(reduce: boolean): void {
    this.reduce = reduce;
    this.wake();
  }

  /** His pointer came onto her row, at (x, y) points from her centre, y up. */
  pointerEnter(x: number, y: number): void {
    this.ptr.x = x;
    this.ptr.y = y;
    this.setHover(true, this.clock.now());
    this.wake();
  }

  pointerMove(x: number, y: number): void {
    this.ptr.x = x;
    this.ptr.y = y;
    /* The page wakes her here under Reduce Motion. A frame already asked is kept, so her call's clock, which counts the
       time between her frames, never stalls under a moving pointer. */
    if (this.reduce && this.raf === 0) this.wake();
  }

  pointerLeave(): void {
    this.setHover(false, this.clock.now());
    this.wake();
  }

  /** She calls him: her call starts from its beginning. Only her wake path calls this. */
  call(): void {
    this.callS = 0;
    this.wake();
  }

  dispose(): void {
    this.stop();
    this.disposed = true;
    this.face = null;
    alive.delete(this);
  }

  private hoverValue(now: number): number {
    const k = clamp01((now - this.hov.t0) / (this.hov.to > this.hov.from ? SILK_HOVER_IN_MS : SILK_HOVER_OUT_MS));
    this.hov.value = this.hov.from + (this.hov.to - this.hov.from) * easeIO(k);
    return this.hov.value;
  }

  private setHover(on: boolean, now: number): void {
    const v = on ? 1 : 0;
    if (this.hov.to === v) return;
    this.hov.from = this.hoverValue(now);
    this.hov.to = v;
    this.hov.t0 = now;
  }

  private readonly frame = (now: number): void => {
    this.raf = 0;
    if (this.disposed) return;
    this.frames += 1;
    const gap = this.last ? (now - this.last) / 1000 : 0;
    const dt = Math.min(0.05, gap);
    this.last = now;
    const h = this.hoverValue(now);
    if (this.callS >= 0) this.callS += gap;
    let c = this.callS;
    if (c > SILK_CALL_S) { this.callS = -1; c = -1; }
    const cs = silkCallAt(c);
    this.flow += dt * silkRateAt(h, cs.surge);
    const reduce = this.reduce;
    const st = this.st;
    silkPhases(reduce ? SILK_STILL_FLOW : this.flow, st.ph);
    st.hover = h;
    st.gather = reduce ? 0 : cs.gather;
    st.surge = reduce ? Math.min(cs.surge, 0.4) : cs.surge;
    st.w = reduce ? [0, 0, 0, 0, 0, 0] : cs.w;
    const m = Math.sqrt(this.ptr.x * this.ptr.x + this.ptr.y * this.ptr.y) || 1;
    st.dir = reduce ? [0, 0] : [this.ptr.x / m, this.ptr.y / m];
    /* At rest she draws every other display frame; under the pointer and while she calls, every frame. */
    const busy = h > 0.001 || c >= 0 || this.hov.to > 0;
    this.frameSkip = !this.frameSkip;
    if (busy || !this.frameSkip || reduce) this.paint();
    if (reduce) {
      if (busy && (this.hov.value !== this.hov.to || c >= 0)) this.schedule();
      return;
    }
    this.schedule();
  };

  private paint(): void {
    if (this.face === null || this.disposed) return;
    this.draws += 1;
    this.face.draw(this.st);
  }

  private schedule(): void {
    if (this.raf === 0 && this.front && !this.disposed && this.face !== null) this.raf = this.clock.request(this.frame);
  }

  private stop(): void {
    if (this.raf !== 0) {
      this.clock.cancel(this.raf);
      this.raf = 0;
    }
    this.last = 0;
  }

  private wake(): void {
    this.stop();
    this.schedule();
  }
}
