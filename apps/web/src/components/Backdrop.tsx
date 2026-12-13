import { useEffect, useRef } from "react";

const VERT = `#version 300 es
in vec2 p;
void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG = `#version 300 es
precision highp float;
uniform vec2 res;
uniform float t;
uniform vec2 mouse;
uniform vec3 ink;
uniform vec3 tone;
uniform float toneAmt;
uniform float alpha;
out vec4 o;

float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h(i), h(i + vec2(1, 0)), u.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * n(p); p = p * 2.03 + 11.7; a *= 0.5; }
  return v;
}

void main() {
  vec2 uv = gl_FragCoord.xy / res.y;
  vec2 q = uv * 1.35;
  float warp = fbm(q * 1.4 - vec2(t * 0.011, t * 0.007));
  float e = fbm(q + vec2(t * 0.016, -t * 0.009) + warp * 0.9);
  vec2 d = uv - mouse;
  e += 0.06 * exp(-dot(d, d) * 9.0);
  float k = e * 22.0;
  float f = fract(k);
  float w = fwidth(k);
  float line = 1.0 - smoothstep(0.0, w * 1.4, min(f, 1.0 - f));
  float major = 1.0 - step(0.2, fract(k / 5.0 + 0.1));
  vec2 s = gl_FragCoord.xy / res;
  float fade = smoothstep(1.15, 0.15, distance(s, vec2(0.62, 0.92)));
  float a = line * fade * alpha * (0.55 + 0.75 * major);
  vec3 col = mix(ink, tone, toneAmt * smoothstep(0.35, 0.75, e));
  o = vec4(col * a, a);
}`;

function readRgb(name: string): [number, number, number] {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const m = /^#([0-9a-f]{6})$/i.exec(v);
  if (!m) return [0.5, 0.5, 0.5];
  const n = parseInt(m[1]!, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const TONE: Record<string, string> = { holds: "--pass", caution: "--caution", fails: "--fail" };

export function Backdrop() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const gl = canvas?.getContext("webgl2", { antialias: false, premultipliedAlpha: true, alpha: true });
    if (!canvas || !gl) return;

    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const u = (name: string) => gl.getUniformLocation(prog, name);
    const uRes = u("res"), uT = u("t"), uMouse = u("mouse"), uInk = u("ink"), uTone = u("tone"), uToneAmt = u("toneAmt"), uAlpha = u("alpha");

    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let ink = readRgb("--ink");
    let tone = readRgb("--pass");
    let toneTarget = 0;
    let toneAmt = 0;
    let alpha = 0.065;
    const mouse = { x: 0.7, y: 0.6, tx: 0.7, ty: 0.6 };

    const readTheme = () => {
      const root = document.documentElement;
      ink = readRgb("--ink");
      const verdict = root.dataset.verdict ?? "";
      if (TONE[verdict]) tone = readRgb(TONE[verdict]!);
      toneTarget = TONE[verdict] ? 1 : 0;
      alpha = root.dataset.theme === "light" ? 0.075 : 0.065;
    };
    readTheme();
    const themeWatch = new MutationObserver(() => {
      readTheme();
      play();
    });
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-verdict"] });

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.round(window.innerWidth * dpr);
      canvas.height = Math.round(window.innerHeight * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
    };
    resize();
    window.addEventListener("resize", resize);

    const onMove = (e: PointerEvent) => {
      mouse.tx = e.clientX / window.innerHeight;
      mouse.ty = (window.innerHeight - e.clientY) / window.innerHeight;
    };
    window.addEventListener("pointermove", onMove, { passive: true });

    const start = performance.now();
    let raf = 0;
    let last = 0;
    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);
      if (now - last < 33) return;
      last = now;
      mouse.x += (mouse.tx - mouse.x) * 0.06;
      mouse.y += (mouse.ty - mouse.y) * 0.06;
      toneAmt += (toneTarget - toneAmt) * 0.05;
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uT, still.matches ? 40 : (now - start) / 1000);
      gl.uniform2f(uMouse, mouse.x, mouse.y);
      gl.uniform3f(uInk, ink[0], ink[1], ink[2]);
      gl.uniform3f(uTone, tone[0], tone[1], tone[2]);
      gl.uniform1f(uToneAmt, toneAmt);
      gl.uniform1f(uAlpha, alpha);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      canvas.classList.add("is-ready");
      if (still.matches && Math.abs(toneTarget - toneAmt) < 0.01) cancelAnimationFrame(raf);
    };
    const play = () => {
      cancelAnimationFrame(raf);
      if (!document.hidden) raf = requestAnimationFrame(draw);
    };
    play();
    document.addEventListener("visibilitychange", play);

    return () => {
      cancelAnimationFrame(raf);
      themeWatch.disconnect();
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("visibilitychange", play);
    };
  }, []);

  return <canvas ref={ref} className="backdrop" aria-hidden="true" />;
}
