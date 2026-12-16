import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { useInView, useReducedMotion } from 'motion/react';

export interface EdgeBlurMarqueeImage {
  src: string;
  alt?: string;
}

export interface EdgeBlurMarqueeHeroProps {
  images?: Array<string | EdgeBlurMarqueeImage>;
  rowImages?: Array<Array<string | EdgeBlurMarqueeImage>>;
  rows?: number;
  directions?: Array<1 | -1>;
  repeatRows?: number;
  speed?: number;
  draggable?: boolean;
  dragMode?: 'row' | 'all';
  hoverPause?: boolean;
  cardWidth?: number;
  cardHeight?: number;
  phoneCardWidth?: number;
  phoneCardHeight?: number;
  cardGap?: number;
  rowGap?: number;
  radius?: number;
  sharp?: number;
  curve?: number;
  depth?: number;
  blur?: number;
  stretch?: number;
  smear?: number;
  rainbow?: number;
  wobble?: number;
  sideFade?: number;
  edgeFade?: number;
  backdrop?: boolean;
  backdropShape?: 'oval' | 'rect';
  backdropWidth?: number;
  backdropHeight?: number;
  backdropSoftness?: number;
  backdropOpacity?: number;
  backdropBlur?: number;
  headline?: string;
  headlineAs?: 'h1' | 'h2' | 'h3';
  subheadline?: string;
  buttonText?: string;
  buttonHref?: string;
  buttonNewTab?: boolean;
  contentWidth?: number;
  phoneTextScale?: number;
  children?: ReactNode;
  background?: string;
  backdropColor?: string;
  headlineColor?: string;
  subheadlineColor?: string;
  buttonColor?: string;
  buttonTextColor?: string;
  className?: string;
  style?: CSSProperties;
}

const VERT = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAG = `
precision highp float;
varying vec2 v_uv;

uniform sampler2D u_atlas;
uniform vec2 u_res;
uniform float u_time;
uniform float u_rows;
uniform float u_cols;
uniform float u_curve;
uniform float u_depth;
uniform float u_blur;
uniform float u_stretch;
uniform float u_smear;
uniform float u_rainbow;
uniform float u_wobble;
uniform float u_sharp;
uniform float u_cardGap;
uniform float u_rowGap;
uniform float u_sideFade;
uniform float u_edgeFade;
uniform float u_offsets[6];
uniform float u_dirs[6];

void main() {
  vec2 uv = v_uv;
  vec2 centered = uv - 0.5;
  float edgeX = abs(centered.x) * 2.0;

  // Tunnel perspective curve + barrel warp
  float r2 = dot(centered, centered);
  vec2 warped = centered * (1.0 + u_curve * 0.22 * r2) + 0.5;
  warped.y += (warped.y - 0.5) * edgeX * edgeX * u_curve * 0.32;

  float rowIdx = floor(clamp(warped.y, 0.0, 0.9999) * u_rows);
  float rowLocalY = fract(warped.y * u_rows);

  float rowOffset = 0.0;
  float dir = 1.0;
  for (int i = 0; i < 6; i++) {
    if (float(i) == rowIdx) {
      rowOffset = u_offsets[i];
      dir = u_dirs[i];
    }
  }

  float wobbleShift = sin(u_time * 1.4 + rowIdx * 2.1 + warped.x * 6.0) * u_wobble * 0.015;
  float scrollX = warped.x * (1.0 + edgeX * u_stretch * 0.2) + (u_time * 0.036 * dir) + rowOffset + wobbleShift;

  float tileCount = max(1.0, u_cols);
  float colF = mod(scrollX * 3.0, tileCount);
  if (colF < 0.0) colF += tileCount;
  float tileIdx = floor(colF);
  float tileU = fract(colF);

  float padX = clamp(u_cardGap * 0.0035, 0.04, 0.16);
  float padY = clamp(u_rowGap * 0.0035, 0.04, 0.16);
  float inCardX = smoothstep(padX, padX + 0.03, tileU) * (1.0 - smoothstep(1.0 - padX - 0.03, 1.0 - padX, tileU));
  float inCardY = smoothstep(padY, padY + 0.03, rowLocalY) * (1.0 - smoothstep(1.0 - padY - 0.03, 1.0 - padY, rowLocalY));
  float cardMask = inCardX * inCardY;

  float rowNormalized = (rowIdx + clamp((rowLocalY - padY) / max(0.1, 1.0 - 2.0 * padY), 0.0, 1.0)) / max(1.0, u_rows);
  vec2 cellUV = vec2(
    (tileIdx + clamp((tileU - padX) / max(0.1, 1.0 - 2.0 * padX), 0.0, 1.0)) / tileCount,
    clamp(rowNormalized, 0.001, 0.999)
  );

  float sharpZone = clamp(u_sharp, 0.2, 0.85);
  float edgeMask = smoothstep(sharpZone, 1.0, edgeX);
  float smearAmt = edgeMask * (u_smear * 0.009 + u_blur * 0.002);
  float caAmt = edgeMask * u_rainbow * 0.0048;

  vec3 col = vec3(0.0);
  float totalW = 0.0;
  for (int s = -2; s <= 2; s++) {
    float fs = float(s);
    float w = 1.0 - abs(fs) * 0.22;
    vec2 shift = vec2(fs * smearAmt, 0.0);
    float r = texture2D(u_atlas, clamp(cellUV + shift + vec2(caAmt, 0.0), 0.001, 0.999)).r;
    float g = texture2D(u_atlas, clamp(cellUV + shift, 0.001, 0.999)).g;
    float b = texture2D(u_atlas, clamp(cellUV + shift - vec2(caAmt, 0.0), 0.001, 0.999)).b;
    col += vec3(r, g, b) * w;
    totalW += w;
  }
  col /= max(0.001, totalW);

  float depthFade = 1.0 - edgeMask * u_depth * 0.45;
  float sideMask = 1.0 - smoothstep(1.0 - clamp(u_sideFade, 0.05, 0.6), 1.0, edgeX) * clamp(u_edgeFade, 0.2, 1.0);
  float alpha = cardMask * depthFade * sideMask;
  gl_FragColor = vec4(col, alpha * 0.78);
}
`;

interface GLContextBundle {
  gl: WebGLRenderingContext;
  program: WebGLProgram;
  texture: WebGLTexture;
  uniforms: {
    uAtlas: WebGLUniformLocation | null;
    uRes: WebGLUniformLocation | null;
    uTime: WebGLUniformLocation | null;
    uRows: WebGLUniformLocation | null;
    uCols: WebGLUniformLocation | null;
    uCurve: WebGLUniformLocation | null;
    uDepth: WebGLUniformLocation | null;
    uBlur: WebGLUniformLocation | null;
    uStretch: WebGLUniformLocation | null;
    uSmear: WebGLUniformLocation | null;
    uRainbow: WebGLUniformLocation | null;
    uWobble: WebGLUniformLocation | null;
    uSharp: WebGLUniformLocation | null;
    uCardGap: WebGLUniformLocation | null;
    uRowGap: WebGLUniformLocation | null;
    uSideFade: WebGLUniformLocation | null;
    uEdgeFade: WebGLUniformLocation | null;
    uOffsets: WebGLUniformLocation | null;
    uDirs: WebGLUniformLocation | null;
  };
}

function initGL(canvas: HTMLCanvasElement): GLContextBundle | null {
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true });
  if (!gl) return null;

  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  };

  const vs = compile(gl.VERTEX_SHADER, VERT);
  const fs = compile(gl.FRAGMENT_SHADER, FRAG);
  const program = gl.createProgram();
  if (!vs || !fs || !program) return null;

  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);

  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
    gl.STATIC_DRAW
  );
  const posLoc = gl.getAttribLocation(program, 'a_pos');
  gl.enableVertexAttribArray(posLoc);
  gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

  const texture = gl.createTexture();
  if (!texture) return null;
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  return {
    gl,
    program,
    texture,
    uniforms: {
      uAtlas: gl.getUniformLocation(program, 'u_atlas'),
      uRes: gl.getUniformLocation(program, 'u_res'),
      uTime: gl.getUniformLocation(program, 'u_time'),
      uRows: gl.getUniformLocation(program, 'u_rows'),
      uCols: gl.getUniformLocation(program, 'u_cols'),
      uCurve: gl.getUniformLocation(program, 'u_curve'),
      uDepth: gl.getUniformLocation(program, 'u_depth'),
      uBlur: gl.getUniformLocation(program, 'u_blur'),
      uStretch: gl.getUniformLocation(program, 'u_stretch'),
      uSmear: gl.getUniformLocation(program, 'u_smear'),
      uRainbow: gl.getUniformLocation(program, 'u_rainbow'),
      uWobble: gl.getUniformLocation(program, 'u_wobble'),
      uSharp: gl.getUniformLocation(program, 'u_sharp'),
      uCardGap: gl.getUniformLocation(program, 'u_cardGap'),
      uRowGap: gl.getUniformLocation(program, 'u_rowGap'),
      uSideFade: gl.getUniformLocation(program, 'u_sideFade'),
      uEdgeFade: gl.getUniformLocation(program, 'u_edgeFade'),
      uOffsets: gl.getUniformLocation(program, 'u_offsets'),
      uDirs: gl.getUniformLocation(program, 'u_dirs'),
    },
  };
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function normalizeEntry(entry: string | EdgeBlurMarqueeImage): EdgeBlurMarqueeImage {
  return typeof entry === 'string' ? { src: entry } : entry;
}

async function buildAtlas(
  rowGrid: EdgeBlurMarqueeImage[][],
  onReady: (canvas: HTMLCanvasElement, cols: number) => void
) {
  const rowCount = Math.max(1, rowGrid.length);
  const cols = Math.max(1, ...rowGrid.map((r) => r.length));
  const cellW = 224;
  const cellH = 168;

  const atlas = document.createElement('canvas');
  atlas.width = cellW * cols;
  atlas.height = cellH * rowCount;
  const ctx = atlas.getContext('2d');
  if (!ctx) return;

  for (let r = 0; r < rowCount; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      ctx.fillStyle = (r + c) % 2 === 0 ? '#1e293b' : '#334155';
      ctx.fillRect(c * cellW, r * cellH, cellW, cellH);
    }
  }
  onReady(atlas, cols);

  const tasks: Array<Promise<void>> = [];
  for (let r = 0; r < rowCount; r += 1) {
    const row = rowGrid[r];
    for (let c = 0; c < cols; c += 1) {
      const item = row[c % row.length];
      if (!item?.src) continue;
      tasks.push(
        loadImage(item.src).then((img) => {
          if (!img) return;
          try {
            ctx.drawImage(img, c * cellW, r * cellH, cellW, cellH);
          } catch {
            // Keep placeholder if cross-origin tainted
          }
        })
      );
    }
  }

  await Promise.all(tasks);
  onReady(atlas, cols);
}

export function EdgeBlurMarqueeHero({
  images,
  rowImages,
  rows = 3,
  directions,
  repeatRows = 1,
  speed = 32,
  draggable = true,
  dragMode = 'all',
  hoverPause = false,
  cardWidth = 280,
  cardHeight = 210,
  phoneCardWidth = 140,
  phoneCardHeight = 108,
  cardGap = 22,
  rowGap = 22,
  radius = 20,
  sharp = 52,
  curve = 90,
  depth = 70,
  blur = 18,
  stretch = 140,
  smear = 55,
  rainbow = 75,
  wobble = 20,
  sideFade = 28,
  edgeFade = 85,
  backdrop = true,
  backdropShape = 'oval',
  backdropWidth = 54,
  backdropHeight = 58,
  backdropSoftness = 22,
  backdropOpacity = 88,
  backdropBlur = 10,
  headline,
  headlineAs = 'h2',
  subheadline,
  buttonText,
  buttonHref,
  buttonNewTab = false,
  contentWidth = 520,
  phoneTextScale = 0.9,
  children,
  background = 'var(--corbel-bg)',
  backdropColor,
  headlineColor = 'var(--corbel-fg)',
  subheadlineColor = 'var(--corbel-muted-fg)',
  buttonColor = 'var(--corbel-primary)',
  buttonTextColor = 'var(--corbel-primary-fg)',
  className = '',
  style,
}: EdgeBlurMarqueeHeroProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const prefersReducedMotion = useReducedMotion();
  const inView = useInView(containerRef, { amount: 0.05 });

  const [webglFailed, setWebglFailed] = useState(false);
  const [hovered, setHovered] = useState(false);

  const rowCount = Math.max(1, Math.min(6, rows * Math.max(1, repeatRows)));

  const normalizedGrid = useMemo<EdgeBlurMarqueeImage[][]>(() => {
    if (rowImages && rowImages.length > 0) {
      const grid: EdgeBlurMarqueeImage[][] = [];
      for (let i = 0; i < rowCount; i += 1) {
        const sourceRow = rowImages[i % rowImages.length] || [];
        const cleaned = sourceRow.map(normalizeEntry).filter((x) => Boolean(x.src?.trim()));
        grid.push(cleaned.length > 0 ? cleaned : [{ src: '/brand-logo.png', alt: 'ELiteDev Garments' }]);
      }
      return grid;
    }

    const flat = (images || []).map(normalizeEntry).filter((x) => Boolean(x.src?.trim()));
    const safeFlat = flat.length > 0 ? flat : [{ src: '/brand-logo.png', alt: 'ELiteDev Garments' }];
    const grid: EdgeBlurMarqueeImage[][] = [];
    for (let r = 0; r < rowCount; r += 1) {
      const rotated = [...safeFlat.slice(r % safeFlat.length), ...safeFlat.slice(0, r % safeFlat.length)];
      grid.push(rotated);
    }
    return grid;
  }, [images, rowImages, rowCount]);

  const rowDirs = useMemo(() => {
    return Array.from({ length: 6 }, (_, i) => {
      if (directions && directions[i] !== undefined) return directions[i];
      return i % 2 === 0 ? 1 : -1;
    });
  }, [directions]);

  const rowOffsetsRef = useRef<number[]>([0, 0.25, 0.5, 0.15, 0.4, 0.65]);
  const dragVelocityRef = useRef(0);
  const draggingRef = useRef<{ active: boolean; lastX: number; rowIdx: number }>({
    active: false,
    lastX: 0,
    rowIdx: 0,
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const bundle = initGL(canvas);
    if (!bundle) {
      setWebglFailed(true);
      return;
    }

    const { gl, texture, uniforms } = bundle;
    let atlasCols = Math.max(1, normalizedGrid[0]?.length || 1);
    let disposed = false;

    void buildAtlas(normalizedGrid, (atlasCanvas, cols) => {
      if (disposed) return;
      atlasCols = cols;
      gl.bindTexture(gl.TEXTURE_2D, texture);
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlasCanvas);
      } catch {
        setWebglFailed(true);
      }
    });

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    };
    resize();
    window.addEventListener('resize', resize);

    let rafId = 0;
    let lastTime = performance.now();
    let clock = 0;

    const render = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const paused = prefersReducedMotion || !inView || (hoverPause && hovered);
      if (!paused) {
        clock += dt * (speed / 32);
      }

      if (Math.abs(dragVelocityRef.current) > 0.0001) {
        for (let i = 0; i < rowOffsetsRef.current.length; i += 1) {
          if (dragMode === 'row' && i !== draggingRef.current.rowIdx) continue;
          rowOffsetsRef.current[i] += dragVelocityRef.current * rowDirs[i];
        }
        dragVelocityRef.current *= 0.94;
      }

      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      gl.uniform1i(uniforms.uAtlas, 0);
      gl.uniform2f(uniforms.uRes, canvas.width, canvas.height);
      gl.uniform1f(uniforms.uTime, clock);
      gl.uniform1f(uniforms.uRows, rowCount);
      gl.uniform1f(uniforms.uCols, atlasCols);
      gl.uniform1f(uniforms.uCurve, curve / 100);
      gl.uniform1f(uniforms.uDepth, depth / 100);
      gl.uniform1f(uniforms.uBlur, blur / 24);
      gl.uniform1f(uniforms.uStretch, stretch / 100);
      gl.uniform1f(uniforms.uSmear, smear / 100);
      gl.uniform1f(uniforms.uRainbow, rainbow / 100);
      gl.uniform1f(uniforms.uWobble, wobble / 100);
      gl.uniform1f(uniforms.uSharp, sharp / 100);
      gl.uniform1f(uniforms.uCardGap, cardGap);
      gl.uniform1f(uniforms.uRowGap, rowGap);
      gl.uniform1f(uniforms.uSideFade, sideFade / 100);
      gl.uniform1f(uniforms.uEdgeFade, edgeFade / 100);
      gl.uniform1fv(uniforms.uOffsets, new Float32Array(rowOffsetsRef.current));
      gl.uniform1fv(uniforms.uDirs, new Float32Array(rowDirs));

      gl.drawArrays(gl.TRIANGLES, 0, 6);
      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);

    return () => {
      disposed = true;
      window.removeEventListener('resize', resize);
      window.cancelAnimationFrame(rafId);
    };
  }, [
    normalizedGrid,
    rowCount,
    rowDirs,
    speed,
    curve,
    depth,
    blur,
    stretch,
    smear,
    rainbow,
    wobble,
    sharp,
    cardGap,
    rowGap,
    sideFade,
    edgeFade,
    dragMode,
    hoverPause,
    hovered,
    inView,
    prefersReducedMotion,
  ]);

  const handlePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!draggable) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const relY = Math.max(0, Math.min(0.999, (e.clientY - rect.top) / Math.max(1, rect.height)));
      const rowIdx = Math.floor(relY * rowCount);
      draggingRef.current = { active: true, lastX: e.clientX, rowIdx };
    },
    [draggable, rowCount]
  );

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!draggable || !draggingRef.current.active) return;
      const dx = e.clientX - draggingRef.current.lastX;
      draggingRef.current.lastX = e.clientX;
      const delta = -dx * 0.0012;
      dragVelocityRef.current = delta;
      for (let i = 0; i < rowOffsetsRef.current.length; i += 1) {
        if (dragMode === 'row' && i !== draggingRef.current.rowIdx) continue;
        rowOffsetsRef.current[i] += delta * rowDirs[i];
      }
    },
    [draggable, dragMode, rowDirs]
  );

  const handlePointerUp = useCallback(() => {
    draggingRef.current.active = false;
  }, []);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (!draggable) return;
      if (e.key === 'ArrowLeft') {
        dragVelocityRef.current = -0.012;
      } else if (e.key === 'ArrowRight') {
        dragVelocityRef.current = 0.012;
      }
    },
    [draggable]
  );

  const HeadingTag = headlineAs;
  const resolvedBackdropBg = backdropColor || background;

  return (
    <div
      ref={containerRef}
      tabIndex={draggable ? 0 : undefined}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={() => {
        handlePointerUp();
        setHovered(false);
      }}
      onPointerEnter={() => setHovered(true)}
      onKeyDown={handleKeyDown}
      className={`relative flex items-center justify-center overflow-hidden outline-none ${
        draggable ? 'cursor-grab active:cursor-grabbing' : ''
      } ${className}`}
      style={{ background, ...style }}
    >
      {!webglFailed ? (
        <canvas
          ref={canvasRef}
          className="pointer-events-none absolute inset-0 h-full w-full"
          aria-hidden="true"
        />
      ) : (
        <div
          className="pointer-events-none absolute inset-0 flex flex-col justify-center opacity-25"
          style={{ gap: `${rowGap}px` }}
          aria-hidden="true"
        >
          {normalizedGrid.map((row, r) => (
            <div key={r} className="flex justify-center overflow-hidden" style={{ gap: `${cardGap}px` }}>
              {row.slice(0, 6).map((img, i) => (
                <img
                  key={`${r}-${i}`}
                  src={img.src}
                  alt={img.alt || ''}
                  className="shrink-0 object-cover"
                  style={{
                    width: `clamp(${phoneCardWidth}px, 18vw, ${cardWidth}px)`,
                    height: `clamp(${phoneCardHeight}px, 14vw, ${cardHeight}px)`,
                    borderRadius: `${radius}px`,
                  }}
                />
              ))}
            </div>
          ))}
        </div>
      )}

      {/* Soft Edge Blur Overlays */}
      <div
        className="pointer-events-none absolute inset-y-0 left-0 w-20"
        style={{
          backdropFilter: `blur(${Math.round(blur * 0.4)}px)`,
          background: `linear-gradient(to right, ${background} 10%, transparent 100%)`,
        }}
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute inset-y-0 right-0 w-20"
        style={{
          backdropFilter: `blur(${Math.round(blur * 0.4)}px)`,
          background: `linear-gradient(to left, ${background} 10%, transparent 100%)`,
        }}
        aria-hidden="true"
      />

      {/* Center Backdrop + Content */}
      <div
        className={`relative z-10 flex flex-col items-center justify-center px-6 py-6 text-center ${
          backdrop
            ? backdropShape === 'oval'
              ? 'rounded-[999px] border shadow-xl'
              : 'rounded-3xl border shadow-xl'
            : ''
        }`}
        style={
          backdrop
            ? {
                width: `min(90%, ${Math.max(contentWidth, backdropWidth * 8)}px)`,
                minHeight: `${Math.min(82, backdropHeight)}%`,
                backgroundColor: `color-mix(in srgb, ${resolvedBackdropBg} ${backdropOpacity}%, transparent)`,
                backdropFilter: `blur(${backdropBlur}px)`,
                borderColor: 'var(--corbel-border)',
                boxShadow: `0 20px 50px -12px rgba(0,0,0,0.25), 0 0 ${backdropSoftness}px 0 rgba(0,0,0,0.08)`,
              }
            : { maxWidth: `${contentWidth}px`, transform: `scale(${phoneTextScale})` }
        }
      >
        {children ?? (
          <>
            {headline && (
              <HeadingTag className="text-xl font-bold tracking-tight" style={{ color: headlineColor }}>
                {headline}
              </HeadingTag>
            )}
            {subheadline && (
              <p className="mt-1.5 text-xs" style={{ color: subheadlineColor }}>
                {subheadline}
              </p>
            )}
            {buttonText && buttonHref && (
              <a
                href={buttonHref}
                target={buttonNewTab ? '_blank' : undefined}
                rel={buttonNewTab ? 'noreferrer' : undefined}
                className="mt-3 inline-flex items-center rounded-xl px-4 py-2 text-xs font-semibold"
                style={{ backgroundColor: buttonColor, color: buttonTextColor }}
              >
                {buttonText}
              </a>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default EdgeBlurMarqueeHero;
