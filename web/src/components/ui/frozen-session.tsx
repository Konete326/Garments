import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useReducedMotion } from 'motion/react';

/* ==========================================================================
   WebGL IceLayer Engine — Fern Frost Lace + Voronoi 3D Shard Shatter
   ========================================================================== */

const VERT_SRC = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAG_SRC = `
precision mediump float;
varying vec2 v_uv;
uniform float u_frost;
uniform float u_time;
uniform vec2 u_res;
uniform vec3 u_ice;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = p * 2.04 + vec2(13.1, 7.7);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec2 aspect = vec2(u_res.x / max(1.0, u_res.y), 1.0);
  vec2 uv = (v_uv - 0.5) * aspect;
  float dist = length(uv) * 1.38;

  float fern = fbm(uv * 7.5 + vec2(0.0, u_time * 0.02)) * 0.65
             + fbm(uv * 19.0 - vec2(u_time * 0.015, 0.0)) * 0.35;

  float edgeThreshold = mix(1.45, -0.15, clamp(u_frost, 0.0, 1.0));
  float mask = smoothstep(edgeThreshold, edgeThreshold + 0.36, dist + fern * 0.48);

  float crystal = smoothstep(0.45, 0.85, fbm(uv * 28.0));
  vec3 tint = mix(u_ice, vec3(1.0), crystal * 0.42);
  float alpha = mask * (0.28 + crystal * 0.36) * clamp(u_frost * 1.35, 0.0, 1.0);

  gl_FragColor = vec4(tint, alpha);
}
`;

export interface FrostSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  threshold: number;
  width: number;
}

export interface ShardPolygon {
  cx: number;
  cy: number;
  pts: Array<{ dx: number; dy: number }>;
  vx: number;
  vy: number;
  rot: number;
  vRot: number;
  scale: number;
  alpha: number;
}

export function buildFrostSegments(width: number, height: number, count = 72): FrostSegment[] {
  const segments: FrostSegment[] = [];
  const cx = width / 2;
  const cy = height / 2;
  for (let i = 0; i < count; i += 1) {
    const edge = i % 4;
    let sx = 0;
    let sy = 0;
    if (edge === 0) {
      sx = ((i * 73) % 100) / 100 * width;
      sy = 0;
    } else if (edge === 1) {
      sx = width;
      sy = ((i * 59) % 100) / 100 * height;
    } else if (edge === 2) {
      sx = ((i * 89) % 100) / 100 * width;
      sy = height;
    } else {
      sx = 0;
      sy = ((i * 47) % 100) / 100 * height;
    }

    const angleToCenter = Math.atan2(cy - sy, cx - sx) + (((i % 7) - 3) * 0.14);
    let x = sx;
    let y = sy;
    const steps = 4;
    const stepLen = Math.hypot(cx - sx, cy - sy) * 0.14;

    for (let s = 0; s < steps; s += 1) {
      const a = angleToCenter + ((s % 2 === 0 ? 1 : -1) * 0.25);
      const nx = x + Math.cos(a) * stepLen;
      const ny = y + Math.sin(a) * stepLen;
      segments.push({
        x1: x,
        y1: y,
        x2: nx,
        y2: ny,
        threshold: (s / steps) * 0.85,
        width: Math.max(0.6, 1.8 - s * 0.3),
      });
      // Fern side-branch
      const ba = a + (s % 2 === 0 ? 0.65 : -0.65);
      segments.push({
        x1: nx,
        y1: ny,
        x2: nx + Math.cos(ba) * stepLen * 0.55,
        y2: ny + Math.sin(ba) * stepLen * 0.55,
        threshold: (s / steps) * 0.85 + 0.08,
        width: 0.75,
      });
      x = nx;
      y = ny;
    }
  }
  return segments;
}

export function buildShardPolygons(
  width: number,
  height: number,
  originX: number,
  originY: number,
  cols = 8,
  rows = 6
): ShardPolygon[] {
  const shards: ShardPolygon[] = [];
  const cellW = width / cols;
  const cellH = height / rows;

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const cx = (c + 0.5) * cellW + (((r * 13 + c * 7) % 11) - 5) * 3;
      const cy = (r + 0.5) * cellH + (((r * 17 + c * 5) % 11) - 5) * 3;
      const dx = cx - originX;
      const dy = cy - originY;
      const dist = Math.max(24, Math.hypot(dx, dy));
      const speed = 3.2 + (240 / dist) * 4.5;
      const verts = 4 + ((r + c) % 2);
      const pts: Array<{ dx: number; dy: number }> = [];
      for (let v = 0; v < verts; v += 1) {
        const a = (v / verts) * Math.PI * 2 + ((r + c) * 0.4);
        const rad = Math.max(cellW, cellH) * (0.42 + ((v * 19 + r * 7) % 5) * 0.06);
        pts.push({ dx: Math.cos(a) * rad, dy: Math.sin(a) * rad });
      }
      shards.push({
        cx,
        cy,
        pts,
        vx: (dx / dist) * speed + (((c % 3) - 1) * 1.4),
        vy: (dy / dist) * speed - 2.2,
        rot: 0,
        vRot: (((r + c) % 2 === 0 ? 1 : -1) * (0.04 + ((c * 3) % 5) * 0.015)),
        scale: 1,
        alpha: 0.92,
      });
    }
  }
  return shards;
}

export function resolveCssColor(cssExpr: string): [number, number, number] {
  if (typeof document === 'undefined') return [0.76, 0.9, 0.98];
  try {
    const probe = document.createElement('span');
    probe.style.color = cssExpr;
    probe.style.display = 'none';
    document.body.appendChild(probe);
    const computed = window.getComputedStyle(probe).color;
    probe.remove();
    const match = computed.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
    if (match) {
      return [
        Math.min(1, Number(match[1]) / 255),
        Math.min(1, Number(match[2]) / 255),
        Math.min(1, Number(match[3]) / 255),
      ];
    }
  } catch {
    // Fallback below
  }
  return [0.76, 0.9, 0.98];
}

export interface IceLayerController {
  breakIce: (clientX: number, clientY: number) => void;
}

export interface IceLayerProps {
  frost: number;
  broken: boolean;
  ice?: string;
  zIndex?: number;
  className?: string;
  controllerRef?: React.MutableRefObject<IceLayerController | null>;
}

export function IceLayer({
  frost,
  broken,
  ice = 'color-mix(in oklab, var(--corbel-primary) 16%, white)',
  zIndex = 10,
  className = 'fixed inset-0 pointer-events-none',
  controllerRef,
}: IceLayerProps) {
  const prefersReducedMotion = useReducedMotion();
  const glCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fxCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const frostRef = useRef(frost);
  const brokenRef = useRef(broken);
  const shardsRef = useRef<ShardPolygon[]>([]);
  const segmentsRef = useRef<FrostSegment[]>([]);
  const iceRgbRef = useRef<[number, number, number]>([0.76, 0.9, 0.98]);

  useEffect(() => {
    frostRef.current = frost;
  }, [frost]);

  useEffect(() => {
    brokenRef.current = broken;
  }, [broken]);

  useEffect(() => {
    iceRgbRef.current = resolveCssColor(ice);
  }, [ice]);

  useEffect(() => {
    if (!controllerRef) return;
    controllerRef.current = {
      breakIce: (clientX: number, clientY: number) => {
        const fx = fxCanvasRef.current;
        if (!fx) return;
        const rect = fx.getBoundingClientRect();
        const ox = clientX - rect.left;
        const oy = clientY - rect.top;
        shardsRef.current = buildShardPolygons(
          Math.max(1, rect.width),
          Math.max(1, rect.height),
          ox,
          oy
        );
      },
    };
    return () => {
      controllerRef.current = null;
    };
  }, [controllerRef]);

  useEffect(() => {
    const glCanvas = glCanvasRef.current;
    const fxCanvas = fxCanvasRef.current;
    if (!glCanvas || !fxCanvas) return;

    const resize = () => {
      const rect = fxCanvas.getBoundingClientRect();
      const w = Math.max(1, Math.floor(rect.width || window.innerWidth));
      const h = Math.max(1, Math.floor(rect.height || window.innerHeight));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      glCanvas.width = Math.floor(w * dpr);
      glCanvas.height = Math.floor(h * dpr);
      fxCanvas.width = Math.floor(w * dpr);
      fxCanvas.height = Math.floor(h * dpr);
      segmentsRef.current = buildFrostSegments(w, h);
    };

    resize();
    window.addEventListener('resize', resize);

    const gl = glCanvas.getContext('webgl', { alpha: true, premultipliedAlpha: false });
    let program: WebGLProgram | null = null;
    let uFrost: WebGLUniformLocation | null = null;
    let uTime: WebGLUniformLocation | null = null;
    let uRes: WebGLUniformLocation | null = null;
    let uIce: WebGLUniformLocation | null = null;

    if (gl) {
      const compile = (type: number, src: string) => {
        const shader = gl.createShader(type);
        if (!shader) return null;
        gl.shaderSource(shader, src);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
          gl.deleteShader(shader);
          return null;
        }
        return shader;
      };
      const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
      const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
      if (vs && fs) {
        program = gl.createProgram();
        if (program) {
          gl.attachShader(program, vs);
          gl.attachShader(program, fs);
          gl.linkProgram(program);
          if (gl.getProgramParameter(program, gl.LINK_STATUS)) {
            const buf = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, buf);
            gl.bufferData(
              gl.ARRAY_BUFFER,
              new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
              gl.STATIC_DRAW
            );
            const loc = gl.getAttribLocation(program, 'a_pos');
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
            uFrost = gl.getUniformLocation(program, 'u_frost');
            uTime = gl.getUniformLocation(program, 'u_time');
            uRes = gl.getUniformLocation(program, 'u_res');
            uIce = gl.getUniformLocation(program, 'u_ice');
          } else {
            program = null;
          }
        }
      }
    }

    const ctx2d = fxCanvas.getContext('2d');
    const startedAt = performance.now();
    let rafId = 0;

    const frame = () => {
      const elapsed = (performance.now() - startedAt) / 1000;
      const curFrost = brokenRef.current ? 0 : frostRef.current;
      const [ir, ig, ib] = iceRgbRef.current;

      if (gl && program) {
        gl.viewport(0, 0, glCanvas.width, glCanvas.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(program);
        gl.uniform1f(uFrost, curFrost);
        gl.uniform1f(uTime, elapsed);
        gl.uniform2f(uRes, glCanvas.width, glCanvas.height);
        gl.uniform3f(uIce, ir, ig, ib);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }

      if (ctx2d) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = fxCanvas.width / dpr;
        const h = fxCanvas.height / dpr;
        ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx2d.clearRect(0, 0, w, h);

        const r255 = Math.round(ir * 255);
        const g255 = Math.round(ig * 255);
        const b255 = Math.round(ib * 255);

        if (!brokenRef.current && curFrost > 0.04) {
          ctx2d.strokeStyle = `rgba(${r255}, ${g255}, ${b255}, ${(0.45 * curFrost).toFixed(2)})`;
          for (const seg of segmentsRef.current) {
            if (curFrost < seg.threshold) continue;
            ctx2d.lineWidth = seg.width;
            ctx2d.beginPath();
            ctx2d.moveTo(seg.x1, seg.y1);
            ctx2d.lineTo(seg.x2, seg.y2);
            ctx2d.stroke();
          }
        }

        if (brokenRef.current && shardsRef.current.length > 0) {
          for (const shard of shardsRef.current) {
            if (shard.alpha <= 0.01) continue;
            if (!prefersReducedMotion) {
              shard.cx += shard.vx;
              shard.cy += shard.vy;
              shard.vy += 0.44;
              shard.rot += shard.vRot;
              shard.alpha = Math.max(0, shard.alpha - 0.016);
            } else {
              shard.alpha = Math.max(0, shard.alpha - 0.08);
            }

            ctx2d.save();
            ctx2d.translate(shard.cx, shard.cy);
            ctx2d.rotate(shard.rot);
            ctx2d.beginPath();
            shard.pts.forEach((p, idx) => {
              if (idx === 0) ctx2d.moveTo(p.dx, p.dy);
              else ctx2d.lineTo(p.dx, p.dy);
            });
            ctx2d.closePath();
            ctx2d.fillStyle = `rgba(${r255}, ${g255}, ${b255}, ${(shard.alpha * 0.55).toFixed(2)})`;
            ctx2d.fill();
            ctx2d.strokeStyle = `rgba(255, 255, 255, ${(shard.alpha * 0.78).toFixed(2)})`;
            ctx2d.lineWidth = 1;
            ctx2d.stroke();
            ctx2d.restore();
          }
        }
      }

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, [prefersReducedMotion]);

  return (
    <div className={className} style={{ zIndex }} aria-hidden="true">
      <canvas ref={glCanvasRef} className="absolute inset-0 h-full w-full" />
      <canvas ref={fxCanvasRef} className="absolute inset-0 h-full w-full" />
    </div>
  );
}

export interface FrozenSessionProps {
  frozen: boolean;
  frost: number;
  ice?: string;
  children?: ReactNode;
}

export function FrozenSession({ frozen, frost, ice, children }: FrozenSessionProps) {
  const [broken, setBroken] = useState(false);
  const controllerRef = useRef<IceLayerController | null>(null);

  useEffect(() => {
    if (frozen) setBroken(false);
  }, [frozen]);

  return (
    <div className="relative">
      {children}
      {(frozen || frost > 0) && (
        <IceLayer frost={frost} broken={broken} ice={ice} controllerRef={controllerRef} />
      )}
    </div>
  );
}
