import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { BrandMark } from './BrandMark.js';
import {
  BRAND_MARK_BEAK,
  BRAND_MARK_BOX,
  BRAND_MARK_EYES,
  BRAND_MARK_OUTLINE,
  BRAND_MARK_STROKE_WIDTH,
} from './brandPaths.js';
import './orb.css';

const INTRO_SECONDS = 1.1;

const VERTEX = `#version 300 es
in vec2 aPosition;
void main() {
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

/**
 * The React Bits orb shader, retargeted at the Commander Auth mark.
 *
 * The sphere is gone. The same light functions now sample a rasterised bird:
 * `uLogo` is the sharp mark, `uGlow` its tight halo and `uBloom` the wide
 * bloom. Wobble, reach, orbit, trail, echo, intro and click pulse all keep
 * their original meaning.
 */
const FRAGMENT = `#version 300 es
precision highp float;

uniform vec2 uResolution;
uniform float uTime;
uniform vec2 uReach;
uniform float uNear;
uniform float uAwake;
uniform vec3 uColor1;
uniform vec3 uColor2;
uniform vec3 uColor3;
uniform float uScale;
uniform float uWobble;
uniform float uGlow;
uniform float uBleed;
uniform float uHighlight;
uniform float uSwirl;
uniform float uOrbit;
uniform vec2 uEcho;
uniform float uReveal;
uniform float uOpacity;
uniform float uTrail;
uniform sampler2D uLogo;
uniform sampler2D uGlowTex;
uniform sampler2D uBloomTex;
out vec4 outColor;

vec3 hash33(vec3 p3) {
  p3 = fract(p3 * vec3(0.1031, 0.11369, 0.13787));
  p3 += dot(p3, p3.yxz + 19.19);
  return -1.0 + 2.0 * fract(vec3(p3.x + p3.y, p3.x + p3.z, p3.y + p3.z) * p3.zyx);
}

float snoise3(vec3 p) {
  const float K1 = 0.333333333;
  const float K2 = 0.166666667;
  vec3 i = floor(p + (p.x + p.y + p.z) * K1);
  vec3 d0 = p - (i - (i.x + i.y + i.z) * K2);
  vec3 e = step(vec3(0.0), d0 - d0.yzx);
  vec3 i1 = e * (1.0 - e.zxy);
  vec3 i2 = 1.0 - e.zxy * (1.0 - e);
  vec3 d1 = d0 - (i1 - K2);
  vec3 d2 = d0 - (i2 - K1);
  vec3 d3 = d0 - 0.5;
  vec4 h = max(0.6 - vec4(dot(d0, d0), dot(d1, d1), dot(d2, d2), dot(d3, d3)), 0.0);
  vec4 n = h * h * h * h * vec4(dot(d0, hash33(i)), dot(d1, hash33(i + i1)), dot(d2, hash33(i + i2)), dot(d3, hash33(i + 1.0)));
  return dot(vec4(31.316), n);
}

float light1(float intensity, float attenuation, float dist) {
  return intensity / (1.0 + dist * attenuation);
}

float light2(float intensity, float attenuation, float dist) {
  return intensity / (1.0 + dist * dist * attenuation);
}

void main() {
  vec2 uv = (gl_FragCoord.xy - uResolution * 0.5) / min(uResolution.x, uResolution.y) * 2.0;
  uv *= uScale;

  float rawLen = length(uv);
  vec2 dir = rawLen > 0.0001 ? uv / rawLen : vec2(1.0, 0.0);
  float reachAmount = length(uReach);
  vec2 reachDir = reachAmount > 0.00001 ? uReach / reachAmount : vec2(1.0, 0.0);
  float facing = exp((dot(dir, reachDir) - 1.0) * 3.2);
  float len = max(rawLen - reachAmount * facing * smoothstep(0.25, 0.65, rawLen), 0.0);
  uv = dir * len;

  float n1 = snoise3(vec3(uv * 1.7, uTime * 0.42));
  float n2 = snoise3(vec3(uv * 1.7 + 13.7, uTime * 0.36));
  uv += vec2(n1, n2) * 0.007 * uWobble;

  vec2 tuv = uv * 0.5556 + 0.5;
  float body = texture(uLogo, tuv).a;
  float halo = texture(uGlowTex, tuv).a * (0.55 + 0.55 * uBleed) * (0.65 + 0.55 * uGlow);
  float bloom = texture(uBloomTex, tuv).a * (0.45 + 0.4 * uBleed) * (0.65 + 0.5 * uGlow);

  float ang = atan(uv.y, uv.x);
  float cl = cos(ang + uSwirl) * 0.5 + 0.5;
  vec3 colBase = mix(uColor1, uColor2, cl);

  vec2 head = vec2(cos(uOrbit), sin(uOrbit));
  float d = distance(uv, head * 0.74);
  float lag = atan(head.x * uv.y - head.y * uv.x, dot(uv, head));
  float trail = uTrail > 0.0 ? smoothstep(0.0, 0.35, lag) * exp(-max(lag, 0.0) * 2.6 / uTrail) : 0.0;
  float sweep = (light2(1.4, 5.0, d) + trail * 0.55) * uHighlight;
  sweep *= halo * 1.9 + body * 0.18;

  float echoR = 0.72 + uEcho.x * 0.42;
  float echoD = abs(length(uv) - echoR);
  float echo = light1(1.0, 60.0, echoD) * smoothstep(0.13, 0.0, echoD) * uEcho.y * (halo * 1.6 + 0.12);

  float core = 1.0 + uAwake * 0.6 + uNear * 0.3;
  float lit = clamp(halo * 1.2 + body * 0.2, 0.0, 1.0);
  vec3 markCol = mix(uColor3, colBase, lit);
  vec3 bodyCol = mix(markCol, vec3(1.0), 0.5);
  vec3 col = bodyCol * body * core;
  col += colBase * halo * (0.45 + uAwake * 0.3);
  col += mix(uColor3, colBase, 0.72) * bloom * 0.22;
  col += mix(colBase, vec3(1.0), 0.35) * sweep * 1.1;
  col += colBase * echo * 0.8;

  float alpha = clamp(body * 0.98 + halo * 0.42 + bloom * 0.28 + echo * 0.15, 0.0, 1.0);
  float fade = uReveal * uOpacity;
  outColor = vec4(clamp(col, 0.0, 1.0) * fade, alpha * fade);
}`;

type Rgb = [number, number, number];

interface OrbSettings {
  colors: [string, string, string];
  hue: number;
  size: number;
  glow: number;
  bleed: number;
  wobble: number;
  highlight: number;
  trail: number;
  speed: number;
  hoverIntensity: number;
  rotateOnHover: boolean;
  forceHoverState: boolean;
  followCursor: boolean;
  clickPulse: boolean;
  intro: boolean;
  opacity: number;
  paused: boolean;
  dpr?: number;
}

export interface OrbProps {
  colors?: [string, string, string];
  hue?: number;
  size?: number;
  glow?: number;
  bleed?: number;
  wobble?: number;
  highlight?: number;
  trail?: number;
  speed?: number;
  hoverIntensity?: number;
  rotateOnHover?: boolean;
  forceHoverState?: boolean;
  followCursor?: boolean;
  clickPulse?: boolean;
  intro?: boolean;
  opacity?: number;
  paused?: boolean;
  dpr?: number;
  className?: string;
  style?: CSSProperties;
}

interface Program {
  program: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
}

interface OrbTextures {
  logo: WebGLTexture;
  glow: WebGLTexture;
  bloom: WebGLTexture;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
): WebGLShader | null {
  const shader = gl.createShader(type);

  if (!shader) {
    return null;
  }

  gl.shaderSource(shader, source);
  gl.compileShader(shader);

  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    return shader;
  }

  gl.deleteShader(shader);
  return null;
}

function linkProgram(gl: WebGL2RenderingContext): Program | null {
  const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT);
  const program = gl.createProgram();

  if (!vertex || !fragment || !program) {
    return null;
  }

  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.bindAttribLocation(program, 0, 'aPosition');
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }

  const uniforms: Record<string, WebGLUniformLocation | null> = {};
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);

  for (let index = 0; index < count; index += 1) {
    const info = gl.getActiveUniform(program, index);

    if (info) {
      uniforms[info.name] = gl.getUniformLocation(program, info.name);
    }
  }

  return { program, uniforms };
}

/** Draw the vector mark into a square canvas with a small transparent margin. */
function drawBrandMark(ctx: CanvasRenderingContext2D, size: number): void {
  const padding = size * 0.08;
  const scale = (size - padding * 2) / BRAND_MARK_BOX.size;

  ctx.save();
  ctx.setTransform(
    scale,
    0,
    0,
    scale,
    padding - BRAND_MARK_BOX.x * scale,
    padding - BRAND_MARK_BOX.y * scale,
  );
  ctx.strokeStyle = '#ffffff';
  ctx.fillStyle = '#ffffff';
  ctx.lineWidth = BRAND_MARK_STROKE_WIDTH;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.stroke(new Path2D(BRAND_MARK_OUTLINE));

  for (const eye of BRAND_MARK_EYES) {
    ctx.beginPath();
    ctx.ellipse(eye.cx, eye.cy, eye.rx, eye.ry, (eye.rotate * Math.PI) / 180, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fill(new Path2D(BRAND_MARK_BEAK));
  ctx.restore();
}

function blurCanvas(source: HTMLCanvasElement, size: number, radius: number): HTMLCanvasElement {
  const target = document.createElement('canvas');
  target.width = size;
  target.height = size;

  const ctx = target.getContext('2d');

  if (!ctx) {
    return source;
  }

  ctx.filter = `blur(${radius}px)`;
  ctx.drawImage(source, 0, 0, size, size);
  return target;
}

function createTexture(gl: WebGL2RenderingContext, source: HTMLCanvasElement): WebGLTexture | null {
  const texture = gl.createTexture();

  if (!texture) {
    return null;
  }

  gl.bindTexture(gl.TEXTURE_2D, texture);
  // Canvas rows start at the top; WebGL texture rows start at the bottom.
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return texture;
}

function createTextures(gl: WebGL2RenderingContext): OrbTextures | null {
  const sharp = document.createElement('canvas');
  sharp.width = 1024;
  sharp.height = 1024;

  const sharpCtx = sharp.getContext('2d');

  if (!sharpCtx) {
    return null;
  }

  drawBrandMark(sharpCtx, 1024);

  const glow = createTexture(gl, blurCanvas(sharp, 512, 14));
  const bloom = createTexture(gl, blurCanvas(sharp, 256, 26));
  const logo = createTexture(gl, sharp);

  if (!logo || !glow || !bloom) {
    if (logo) {
      gl.deleteTexture(logo);
    }
    if (glow) {
      gl.deleteTexture(glow);
    }
    if (bloom) {
      gl.deleteTexture(bloom);
    }
    return null;
  }

  return { logo, glow, bloom };
}

export function Orb({
  colors = ['#9c43fe', '#4cc2e9', '#101499'],
  hue = 0,
  size = 1,
  glow = 1,
  bleed = 1,
  wobble = 1,
  highlight = 1,
  trail = 1,
  speed = 1,
  hoverIntensity = 1,
  rotateOnHover = true,
  forceHoverState = false,
  followCursor = true,
  clickPulse = true,
  intro = true,
  opacity = 1,
  paused = false,
  dpr,
  className = '',
  style,
}: OrbProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wakeRef = useRef<(() => void) | null>(null);
  const [fallback, setFallback] = useState(false);

  const settings: OrbSettings = {
    colors,
    hue,
    size: clamp(size, 0.1, 3),
    glow: clamp(glow, 0.1, 5),
    bleed: clamp(bleed, 0, 4),
    wobble: Math.max(0, wobble),
    highlight: Math.max(0, highlight),
    trail: Math.max(0, trail),
    speed,
    hoverIntensity: Math.max(0, hoverIntensity),
    rotateOnHover,
    forceHoverState,
    followCursor,
    clickPulse,
    intro,
    opacity: clamp(opacity, 0, 1),
    paused,
    dpr,
  };
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    const gl = canvas?.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
    });

    if (!container || !canvas || !gl) {
      setFallback(true);
      return;
    }

    const program = linkProgram(gl);

    if (!program) {
      setFallback(true);
      return;
    }

    const u = program.uniforms;
    const uniform = (name: string): WebGLUniformLocation | null => u[name] ?? null;
    const textures = createTextures(gl);

    if (!textures) {
      gl.deleteProgram(program.program);
      setFallback(true);
      return;
    }

    const buffer = gl.createBuffer();
    const vao = gl.createVertexArray();

    if (!buffer || !vao) {
      gl.deleteProgram(program.program);
      gl.deleteTexture(textures.logo);
      gl.deleteTexture(textures.glow);
      gl.deleteTexture(textures.bloom);
      setFallback(true);
      return;
    }

    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    // biome-ignore lint/correctness/useHookAtTopLevel: WebGL API call, not a React hook.
    gl.useProgram(program.program);
    gl.uniform1i(uniform('uLogo'), 0);
    gl.uniform1i(uniform('uGlowTex'), 1);
    gl.uniform1i(uniform('uBloomTex'), 2);

    const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const cache = new Map<string, Rgb>();

    const parse = (value: string): Rgb => {
      const cached = cache.get(value);

      if (cached) {
        return cached;
      }

      let rgb: Rgb = [0, 0, 0];

      if (probe) {
        probe.clearRect(0, 0, 1, 1);
        probe.fillStyle = '#000000';
        probe.fillStyle = value;
        probe.fillRect(0, 0, 1, 1);
        const data = probe.getImageData(0, 0, 1, 1).data;
        const r = data[0] ?? 0;
        const g = data[1] ?? 0;
        const b = data[2] ?? 0;
        const a = data[3] ?? 0;
        rgb = a ? [r / 255, g / 255, b / 255] : [0, 0, 0];
      }

      cache.set(value, rgb);
      return rgb;
    };

    const shiftHue = (rgb: Rgb, degrees: number): Rgb => {
      if (!degrees) {
        return rgb;
      }

      const angle = (degrees * Math.PI) / 180;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const [r, g, b] = rgb;
      const y = 0.299 * r + 0.587 * g + 0.114 * b;
      const i = 0.596 * r - 0.274 * g - 0.322 * b;
      const q = 0.211 * r - 0.523 * g + 0.312 * b;
      const ni = i * cos - q * sin;
      const nq = i * sin + q * cos;
      return [
        y + 0.956 * ni + 0.621 * nq,
        y - 0.272 * ni - 0.647 * nq,
        y - 1.106 * ni + 1.703 * nq,
      ];
    };

    const view = { width: 1, height: 1 };
    const pointer = { x: 0, y: 0, inside: false };
    const state = {
      time: 0,
      swirl: 0,
      orbit: 0,
      echo: 1,
      hover: 0,
      near: 0,
      reachX: 0,
      reachY: 0,
      reachSpeedX: 0,
      reachSpeedY: 0,
      pulse: 0,
      pulseSpeed: 0,
      kick: settingsRef.current.intro && !reduce ? 2.5 : 0,
      reveal: settingsRef.current.intro && !reduce ? 0 : 1,
    };
    let raf = 0;
    let last = 0;
    let visible = true;

    const toOrb = (x: number, y: number): [number, number] => {
      const s = settingsRef.current;
      const side = Math.min(view.width, view.height);
      const scale = 1 / (s.size * (1 + state.pulse));
      return [
        ((x - view.width / 2) / side) * 2 * scale,
        ((view.height / 2 - y) / side) * 2 * scale,
      ];
    };

    const render = (): void => {
      const s = settingsRef.current;
      const c1 = shiftHue(parse(s.colors[0]), s.hue);
      const c2 = shiftHue(parse(s.colors[1]), s.hue);
      const c3 = shiftHue(parse(s.colors[2]), s.hue);
      const { reveal } = state;
      const back = reveal - 1;
      const grow = 1 + 2.2 * back * back * back + 1.2 * back * back;
      const easedReveal = Math.min(1, reveal / 0.55);
      const revealAlpha = easedReveal * easedReveal * (3 - 2 * easedReveal);

      gl.viewport(0, 0, canvas.width, canvas.height);
      // biome-ignore lint/correctness/useHookAtTopLevel: WebGL API call, not a React hook.
      gl.useProgram(program.program);
      gl.bindVertexArray(vao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, textures.logo);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, textures.glow);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, textures.bloom);
      gl.uniform2f(uniform('uResolution'), canvas.width, canvas.height);
      gl.uniform1f(uniform('uTime'), state.time);
      gl.uniform2f(uniform('uReach'), state.reachX, state.reachY);
      gl.uniform1f(uniform('uNear'), state.near);
      gl.uniform1f(uniform('uAwake'), state.hover * s.hoverIntensity * 0.18);
      gl.uniform3fv(uniform('uColor1'), c1);
      gl.uniform3fv(uniform('uColor2'), c2);
      gl.uniform3fv(uniform('uColor3'), c3);
      gl.uniform1f(uniform('uScale'), 1 / (s.size * (1 + state.pulse) * (0.62 + 0.38 * grow)));
      gl.uniform1f(uniform('uWobble'), s.wobble);
      gl.uniform1f(uniform('uGlow'), s.glow);
      gl.uniform1f(uniform('uBleed'), s.bleed);
      gl.uniform1f(uniform('uHighlight'), s.highlight);
      gl.uniform2f(uniform('uEcho'), state.echo * 0.55, state.echo < 1 ? (1 - state.echo) ** 2 : 0);
      gl.uniform1f(uniform('uSwirl'), state.swirl);
      gl.uniform1f(uniform('uOrbit'), state.orbit);
      gl.uniform1f(uniform('uReveal'), revealAlpha);
      gl.uniform1f(uniform('uOpacity'), s.opacity);
      gl.uniform1f(uniform('uTrail'), s.trail);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    const frame = (now: number): void => {
      raf = 0;

      if (!visible || document.hidden) {
        return;
      }

      const s = settingsRef.current;
      const dt = last ? clamp((now - last) / 1000, 0.0005, 0.05) : 1 / 60;
      last = now;

      if (s.paused) {
        state.reveal = 1;
        render();
        last = 0;
        return;
      }

      const motion = reduce ? 0 : 1;
      const [px, py] = toOrb(pointer.x, pointer.y);
      const distance = Math.hypot(px, py);
      const region = pointer.inside && motion ? clamp((1.45 - distance) / 0.4, 0, 1) : 0;
      const zone = region * region * (3 - 2 * region);
      const aimed = zone * clamp((distance - 0.15) / 0.45, 0, 1);
      const near = zone > 0.5;
      const target = s.forceHoverState ? 1 : zone;
      state.hover += (target - state.hover) * (1 - Math.exp(-dt / 0.16));
      const reach = 0.075 * s.hoverIntensity * aimed;
      const goalX = distance > 0.0001 ? (px / distance) * reach : 0;
      const goalY = distance > 0.0001 ? (py / distance) * reach : 0;
      state.reachSpeedX += (70 * (goalX - state.reachX) - 7 * state.reachSpeedX) * dt;
      state.reachSpeedY += (70 * (goalY - state.reachY) - 7 * state.reachSpeedY) * dt;
      state.reachX += state.reachSpeedX * dt;
      state.reachY += state.reachSpeedY * dt;
      state.near += (aimed * s.hoverIntensity - state.near) * (1 - Math.exp(-dt / 0.12));

      const step = dt * s.speed * motion;
      state.time += step;
      state.swirl += step * 2 * (1 + state.kick);
      state.echo = Math.min(1, state.echo + dt / 1.2);

      if (s.rotateOnHover) {
        state.swirl += dt * 1.4 * state.hover * motion;
      }

      const aim = Math.atan2(py, px);

      if (s.followCursor && near && motion) {
        const delta = Math.atan2(Math.sin(aim - state.orbit), Math.cos(aim - state.orbit));
        state.orbit += delta * (1 - Math.exp(-dt * 6));
      } else {
        state.orbit -= step;
      }

      state.orbit = Math.atan2(Math.sin(state.orbit), Math.cos(state.orbit));

      state.pulseSpeed += (-170 * state.pulse - 11 * state.pulseSpeed) * dt;
      state.pulse += state.pulseSpeed * dt;
      state.kick *= Math.exp(-dt * 2.5);

      if (!s.intro || reduce) {
        state.reveal = 1;
      } else if (state.reveal < 1) {
        state.reveal = Math.min(1, state.reveal + dt / INTRO_SECONDS);
      }

      render();
      raf = requestAnimationFrame(frame);
    };

    const wake = (): void => {
      if (!raf && visible && !document.hidden) {
        raf = requestAnimationFrame(frame);
      }
    };

    const resize = (): void => {
      const s = settingsRef.current;
      const width = Math.max(1, container.clientWidth);
      const height = Math.max(1, container.clientHeight);
      const ratio = Math.min(s.dpr || window.devicePixelRatio || 1, 2);
      view.width = width;
      view.height = height;
      canvas.width = Math.max(1, Math.round(width * ratio));
      canvas.height = Math.max(1, Math.round(height * ratio));
      render();
      wake();
    };

    const locate = (event: PointerEvent): void => {
      const rect = container.getBoundingClientRect();
      pointer.x = event.clientX - rect.left;
      pointer.y = event.clientY - rect.top;
      pointer.inside =
        pointer.x >= 0 && pointer.y >= 0 && pointer.x <= rect.width && pointer.y <= rect.height;
    };

    const onPointerMove = (event: PointerEvent): void => {
      locate(event);

      if (!settingsRef.current.paused) {
        wake();
      }
    };

    const onPointerDown = (event: PointerEvent): void => {
      const s = settingsRef.current;
      locate(event);

      if (!pointer.inside || !s.clickPulse || s.paused || reduce) {
        return;
      }

      const [px, py] = toOrb(pointer.x, pointer.y);

      if (Math.hypot(px, py) > 1) {
        return;
      }

      state.pulseSpeed += 0.9;
      state.kick = 2.2;
      state.echo = 0;
      wake();
    };

    const onPointerUp = (event: PointerEvent): void => {
      if (event.pointerType !== 'mouse') {
        pointer.inside = false;
      }
    };

    const onPointerLeave = (): void => {
      pointer.inside = false;
    };

    const onVisibility = (): void => {
      last = 0;
      wake();
    };

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(container);
    const intersection = new IntersectionObserver((entries) => {
      visible = entries.some((entry) => entry.isIntersecting);

      if (visible) {
        last = 0;
        wake();
      }
    });
    intersection.observe(container);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('pointercancel', onPointerUp, { passive: true });
    document.documentElement.addEventListener('pointerleave', onPointerLeave);
    document.addEventListener('visibilitychange', onVisibility);
    resize();

    let lastDpr = settingsRef.current.dpr;
    wakeRef.current = () => {
      const s = settingsRef.current;

      if (s.dpr !== lastDpr) {
        lastDpr = s.dpr;
        resize();
        return;
      }

      if (!raf) {
        render();
      }

      wake();
    };

    return () => {
      cancelAnimationFrame(raf);
      wakeRef.current = null;
      resizeObserver.disconnect();
      intersection.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      document.documentElement.removeEventListener('pointerleave', onPointerLeave);
      document.removeEventListener('visibilitychange', onVisibility);
      gl.deleteProgram(program.program);
      gl.deleteBuffer(buffer);
      gl.deleteVertexArray(vao);
      gl.deleteTexture(textures.logo);
      gl.deleteTexture(textures.glow);
      gl.deleteTexture(textures.bloom);

      if (!canvas.isConnected) {
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      }
    };
  }, []);

  useEffect(() => {
    wakeRef.current?.();
  });

  return (
    <div
      ref={containerRef}
      className={`orb-container${className ? ` ${className}` : ''}`}
      style={style}
      aria-hidden="true"
    >
      <canvas ref={canvasRef} className="orb-canvas" />
      {fallback ? <BrandMark className="orb-fallback" /> : null}
    </div>
  );
}
