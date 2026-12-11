import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Eye,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { useLayoutStore } from '@/shared/layout/layoutStore';
import { cn } from '@/shared/lib/cn';
import { buildHummingbirdRig } from './hummingbirdGeometry';

type RenderMode = 'digits' | 'solid' | 'wireframe';
type CharsetKey = 'digits' | 'binary' | 'ascii';
type PaletteKey = 'mono' | 'ai' | 'matrix' | 'gold';

const CHARSETS: Record<CharsetKey, { label: string; ramp: string }> = {
  digits: { label: '数字 0-9', ramp: ' .·1742356908' },
  binary: { label: '二进制 01', ramp: ' .·:10' },
  ascii: { label: '经典 ASCII', ramp: ' .:-=+*#%@' },
};

const PALETTES: Record<PaletteKey, { label: string; colorVar: string; previewClass: string }> = {
  mono: { label: '极简白', colorVar: '--foreground', previewClass: 'bg-foreground' },
  ai: { label: 'AI 极光紫', colorVar: '--ai', previewClass: 'bg-ai' },
  matrix: { label: '矩阵绿', colorVar: '--buy', previewClass: 'bg-buy' },
  gold: { label: '琥珀金', colorVar: '--warning', previewClass: 'bg-warning' },
};

interface AmbientParticle {
  x: number; // 0..1
  y: number; // 0..1
  speedY: number;
  driftX: number;
  phase: number;
  glyph: string;
  alpha: number;
}

function createAmbientParticles(count: number): AmbientParticle[] {
  const glyphs = ['0', '1', '2', '3', '5', '7', '8', '9', '·', '+'];
  return Array.from({ length: count }, (_, i) => ({
    x: Math.random(),
    y: Math.random(),
    speedY: 0.015 + Math.random() * 0.035,
    driftX: (Math.random() - 0.5) * 0.018,
    phase: Math.random() * Math.PI * 2,
    glyph: glyphs[i % glyphs.length],
    alpha: 0.22 + Math.random() * 0.45,
  }));
}

export function HummingbirdLabPage() {
  const setActivePage = useLayoutStore((s) => s.setActivePage);

  // 调试参数
  const [renderMode, setRenderMode] = useState<RenderMode>('digits');
  const [charset, setCharset] = useState<CharsetKey>('digits');
  const [palette, setPalette] = useState<PaletteKey>('mono');
  const [flapSpeed, setFlapSpeed] = useState(1.1);
  const [autoRotate, setAutoRotate] = useState(true);
  const [cellSize, setCellSize] = useState(9); // 字符网格像素大小（越小越细腻）
  const [shimmer, setShimmer] = useState(true);
  const [showParticles, setShowParticles] = useState(true);
  const [fps, setFps] = useState(60);
  const [gridDims, setGridDims] = useState({ cols: 0, rows: 0 });

  const stageRef = useRef<HTMLDivElement>(null);
  const webglCanvasRef = useRef<HTMLCanvasElement>(null);
  const digitCanvasRef = useRef<HTMLCanvasElement>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);

  // 用 ref 实时向 rAF 渲染循环同步最新调试参数，避免频繁重建 WebGL 上下文
  const paramsRef = useRef({
    renderMode,
    charset,
    palette,
    flapSpeed,
    autoRotate,
    cellSize,
    shimmer,
    showParticles,
  });
  paramsRef.current = {
    renderMode,
    charset,
    palette,
    flapSpeed,
    autoRotate,
    cellSize,
    shimmer,
    showParticles,
  };

  useEffect(() => {
    const stage = stageRef.current;
    const webglCanvas = webglCanvasRef.current;
    const digitCanvas = digitCanvasRef.current;
    if (!stage || !webglCanvas || !digitCanvas) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x000000);

    const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
    camera.position.set(4.6, 1.0, 2.9);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      canvas: webglCanvas,
      antialias: true,
      preserveDrawingBuffer: true,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

    // 高反差影棚三点布光：让 3D 曲面产生清晰明暗层次，映射到数字字符更有立体感
    const ambient = new THREE.AmbientLight(0xffffff, 0.22);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
    keyLight.position.set(4, 5, 4);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xdbe4ff, 1.35);
    rimLight.position.set(-4, 2, -3.5);
    scene.add(rimLight);

    const underLight = new THREE.DirectionalLight(0x9aa6c8, 0.55);
    underLight.position.set(0, -4, 2);
    scene.add(underLight);

    // 构建 3D 蜂鸟
    const rig = buildHummingbirdRig();
    scene.add(rig.root);

    // 交互轨道控制器（绑定在顶层容器上，无论字符模式还是 3D 模式都可丝滑拖拽旋转缩放）
    const controls = new OrbitControls(camera, stage);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.minDistance = 2.2;
    controls.maxDistance = 10;
    controls.autoRotate = true;
    controls.autoRotateSpeed = 1.6;
    controlsRef.current = controls;

    // 低分辨率离屏采样目标（专门给数字字符网格读取亮度，性能极高）
    let sampleTarget = new THREE.WebGLRenderTarget(120, 68, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    let pixelBuffer = new Uint8Array(120 * 68 * 4);
    let currentCols = 120;
    let currentRows = 68;

    const particles = createAmbientParticles(64);
    const ctx2d = digitCanvas.getContext('2d');

    let width = stage.clientWidth || 800;
    let height = stage.clientHeight || 500;

    const syncSizes = () => {
      width = Math.max(1, stage.clientWidth);
      height = Math.max(1, stage.clientHeight);

      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      digitCanvas.width = Math.floor(width * dpr);
      digitCanvas.height = Math.floor(height * dpr);
      if (ctx2d) {
        ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    };

    const ensureSampleGrid = (cell: number) => {
      const charW = Math.max(4, Math.floor(cell * 0.68));
      const charH = Math.max(6, cell);
      const cols = Math.max(24, Math.min(220, Math.floor(width / charW)));
      const rows = Math.max(16, Math.min(140, Math.floor(height / charH)));
      if (cols !== currentCols || rows !== currentRows) {
        currentCols = cols;
        currentRows = rows;
        sampleTarget.dispose();
        sampleTarget = new THREE.WebGLRenderTarget(cols, rows, {
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
        });
        pixelBuffer = new Uint8Array(cols * rows * 4);
        setGridDims({ cols, rows });
      }
      return { cols, rows, charW, charH };
    };

    syncSizes();
    const ro = new ResizeObserver(syncSizes);
    ro.observe(stage);

    const resolveCssColor = (varName: string) => {
      const val = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
      return val || '#eaecef';
    };

    let rafId = 0;
    const clock = new THREE.Clock();
    let frameCount = 0;
    let lastFpsAt = performance.now();

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const elapsed = clock.getElapsedTime();
      const p = paramsRef.current;

      controls.autoRotate = p.autoRotate;
      controls.update();

      // 更新蜂鸟振翅动画
      rig.update(elapsed, p.flapSpeed);

      // 切换材质线框状态
      const wantWireframe = p.renderMode === 'wireframe';
      rig.materials.forEach((m) => {
        if (m.wireframe !== wantWireframe) m.wireframe = wantWireframe;
      });

      if (p.renderMode === 'digits') {
        const { cols, rows, charW, charH } = ensureSampleGrid(p.cellSize);

        // 1. 渲染 3D 场景到低分辨率采样目标
        renderer.setRenderTarget(sampleTarget);
        renderer.render(scene, camera);
        renderer.readRenderTargetPixels(sampleTarget, 0, 0, cols, rows, pixelBuffer);
        renderer.setRenderTarget(null);

        // 2. 在 2D Canvas 上按亮度映射数字字符
        if (ctx2d) {
          ctx2d.fillStyle = resolveCssColor('--background');
          ctx2d.fillRect(0, 0, width, height);

          const baseColor = resolveCssColor(PALETTES[p.palette].colorVar);
          ctx2d.font = `600 ${p.cellSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
          ctx2d.textBaseline = 'top';
          ctx2d.fillStyle = baseColor;

          // 可选漂浮环境数字粒子（致敬参考图四周漂浮微粒氛围）
          if (p.showParticles) {
            for (const pt of particles) {
              const py = ((pt.y - elapsed * pt.speedY) % 1 + 1) % 1;
              const px = ((pt.x + Math.sin(elapsed * 0.9 + pt.phase) * 0.015 + elapsed * pt.driftX) % 1 + 1) % 1;
              ctx2d.globalAlpha = pt.alpha * (0.65 + 0.35 * Math.sin(elapsed * 2 + pt.phase));
              ctx2d.fillText(pt.glyph, px * width, py * height);
            }
          }

          const ramp = CHARSETS[p.charset].ramp;
          const rampMax = ramp.length - 1;
          const offsetX = (width - cols * charW) / 2;
          const offsetY = (height - rows * charH) / 2;
          const shimmerTick = Math.floor(elapsed * 12);

          for (let r = 0; r < rows; r++) {
            // WebGL readPixels 原点在左下角，需要上下翻转
            const srcRow = rows - 1 - r;
            const py = offsetY + r * charH;

            for (let c = 0; c < cols; c++) {
              const idx = (srcRow * cols + c) * 4;
              const lum =
                (pixelBuffer[idx] * 0.299 +
                  pixelBuffer[idx + 1] * 0.587 +
                  pixelBuffer[idx + 2] * 0.114) /
                255;

              if (lum < 0.045) continue;

              // 轻微伽马增强让轮廓与羽翼高光更锐利
              const boosted = Math.pow(lum, 0.78);
              let charIdx = Math.min(rampMax, Math.max(1, Math.round(boosted * rampMax)));

              // 数字微闪烁效果（仅在高亮数字位微调相邻字形，模拟流动数字感）
              if (p.shimmer && charIdx >= 3 && ((r * 31 + c * 17 + shimmerTick) % 23 === 0)) {
                charIdx = Math.max(1, Math.min(rampMax, charIdx + ((r + c) % 2 === 0 ? 1 : -1)));
              }

              ctx2d.globalAlpha = Math.min(1, 0.28 + boosted * 0.85);
              ctx2d.fillText(ramp[charIdx], offsetX + c * charW, py);
            }
          }
          ctx2d.globalAlpha = 1;
        }
      } else {
        renderer.setRenderTarget(null);
        renderer.render(scene, camera);
      }

      // 统计实时 FPS
      frameCount++;
      const now = performance.now();
      if (now - lastFpsAt >= 500) {
        setFps(Math.round((frameCount * 1000) / (now - lastFpsAt)));
        frameCount = 0;
        lastFpsAt = now;
      }
    };

    animate();

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      controls.dispose();
      sampleTarget.dispose();
      renderer.dispose();
    };
  }, []);

  const handleResetView = () => {
    if (cameraRef.current && controlsRef.current) {
      cameraRef.current.position.set(4.6, 1.0, 2.9);
      controlsRef.current.target.set(0, 0, 0);
      controlsRef.current.update();
    }
  };

  return (
    <main className="mx-auto flex min-h-0 w-full max-w-[1920px] flex-1 gap-3 overflow-hidden p-3">
      {/* 左侧主画布：Three.js 3D 数字蜂鸟交互舞台 */}
      <section className="relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-background">
        {/* 左上角状态浮标 */}
        <div className="pointer-events-none absolute top-3 left-3 z-20 flex flex-wrap items-center gap-2 font-tabular">
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card/85 px-2.5 py-1 text-xs font-medium text-foreground backdrop-blur-md">
            <Sparkles className="h-3.5 w-3.5 text-ai" />
            <span>3D 数字蜂鸟 · Three.js</span>
          </div>
          <div className="rounded-lg border border-border bg-card/80 px-2 py-1 text-[11px] text-muted-foreground backdrop-blur-md">
            {fps} FPS
            {renderMode === 'digits' && gridDims.cols > 0 && (
              <span className="ml-2 text-foreground/80">
                {gridDims.cols} × {gridDims.rows} 字符矩阵
              </span>
            )}
          </div>
        </div>

        {/* 右上角快捷操作 */}
        <div className="absolute top-3 right-3 z-20 flex items-center gap-2">
          <button
            type="button"
            onClick={handleResetView}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-card/85 px-2.5 py-1.5 text-xs text-foreground/90 backdrop-blur-md hover:bg-secondary transition-colors cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            重置视角
          </button>
          <button
            type="button"
            onClick={() => setActivePage('terminal')}
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-card/85 px-2.5 py-1.5 text-xs text-foreground/90 backdrop-blur-md hover:bg-secondary transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回交易台
          </button>
        </div>

        {/* 底部交互提示 */}
        <div className="pointer-events-none absolute bottom-3 left-1/2 z-20 -translate-x-1/2 rounded-full border border-border bg-card/80 px-3 py-1 text-[11px] text-muted-foreground backdrop-blur-md">
          左键拖拽 360° 旋转 · 滚轮缩放 · 右键平移
        </div>

        {/* 渲染画布容器 */}
        <div ref={stageRef} className="relative h-full w-full flex-1 cursor-grab active:cursor-grabbing">
          <canvas
            ref={webglCanvasRef}
            className={cn(
              'absolute inset-0 h-full w-full',
              renderMode === 'digits' ? 'opacity-0 pointer-events-none' : 'opacity-100'
            )}
          />
          <canvas
            ref={digitCanvasRef}
            className={cn(
              'absolute inset-0 h-full w-full',
              renderMode === 'digits' ? 'opacity-100' : 'opacity-0 pointer-events-none'
            )}
          />
        </div>
      </section>

      {/* 右侧调试控制台 */}
      <aside className="flex w-[300px] shrink-0 flex-col gap-3 overflow-y-auto rounded-xl border border-border bg-card p-3.5">
        <div className="flex items-center justify-between border-b border-border pb-2.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
            <SlidersHorizontal className="h-3.5 w-3.5 text-ai" />
            <span>蜂鸟渲染调试面板</span>
          </div>
          <span className="rounded bg-ai/15 px-1.5 py-0.5 text-[10px] font-medium text-ai">
            WebGL + ASCII
          </span>
        </div>

        {/* 1. 渲染模式 */}
        <div className="space-y-1.5">
          <label className="flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
            <Eye className="h-3 w-3" /> 渲染模式
          </label>
          <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted/80 p-1 ring-1 ring-border">
            {(
              [
                { id: 'digits', label: '数字字符' },
                { id: 'solid', label: '3D 实体' },
                { id: 'wireframe', label: '3D 线框' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setRenderMode(item.id)}
                className={cn(
                  'rounded-md py-1 text-[11px] font-medium transition-colors cursor-pointer',
                  renderMode === item.id
                    ? 'bg-secondary text-foreground ring-1 ring-input'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {/* 2. 字符集选择 */}
        <div className="space-y-1.5">
          <label className="text-[11px] font-medium text-muted-foreground">字符映射集</label>
          <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted/80 p-1 ring-1 ring-border">
            {(Object.keys(CHARSETS) as CharsetKey[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setCharset(key)}
                className={cn(
                  'rounded-md py-1 text-[11px] font-medium transition-colors cursor-pointer',
                  charset === key
                    ? 'bg-secondary text-foreground ring-1 ring-input'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {CHARSETS[key].label}
              </button>
            ))}
          </div>
        </div>

        {/* 3. 色调 */}
        <div className="space-y-1.5">
          <label className="text-[11px] font-medium text-muted-foreground">字符色调</label>
          <div className="grid grid-cols-2 gap-1.5">
            {(Object.keys(PALETTES) as PaletteKey[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setPalette(key)}
                className={cn(
                  'flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors cursor-pointer',
                  palette === key
                    ? 'border-ai/60 bg-ai/10 text-foreground'
                    : 'border-border bg-muted/50 text-muted-foreground hover:text-foreground'
                )}
              >
                <span className={cn('h-2.5 w-2.5 rounded-full', PALETTES[key].previewClass)} />
                <span>{PALETTES[key].label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* 4. 翅膀拍打频率 */}
        <div className="space-y-1.5 rounded-lg border border-border bg-muted/40 p-2.5 font-tabular">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-muted-foreground">翅膀振翅速度</span>
            <span className="font-semibold text-foreground">
              {flapSpeed === 0 ? '已暂停' : `${flapSpeed.toFixed(1)}x`}
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={3}
            step={0.1}
            value={flapSpeed}
            onChange={(e) => setFlapSpeed(parseFloat(e.target.value))}
            className="w-full accent-ai cursor-pointer"
          />
          <div className="flex justify-between text-[10px] text-muted-foreground/80">
            <span>静止</span>
            <span>慢放调试</span>
            <span>高速悬停</span>
          </div>
        </div>

        {/* 5. 字符精细度 */}
        <div className="space-y-1.5 rounded-lg border border-border bg-muted/40 p-2.5 font-tabular">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-muted-foreground">字符网格尺寸（越小越细）</span>
            <span className="font-semibold text-foreground">{cellSize}px</span>
          </div>
          <input
            type="range"
            min={6}
            max={16}
            step={1}
            value={cellSize}
            onChange={(e) => setCellSize(parseInt(e.target.value, 10))}
            className="w-full accent-ai cursor-pointer"
          />
        </div>

        {/* 6. 快捷开关 */}
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={() => setAutoRotate((v) => !v)}
            className={cn(
              'flex w-full items-center justify-between rounded-lg border px-2.5 py-2 text-xs transition-colors cursor-pointer',
              autoRotate
                ? 'border-buy/40 bg-buy/10 text-foreground'
                : 'border-border bg-muted/40 text-muted-foreground'
            )}
          >
            <span className="inline-flex items-center gap-1.5">
              {autoRotate ? <Play className="h-3.5 w-3.5 text-buy" /> : <Pause className="h-3.5 w-3.5" />}
              自动 360° 旋转
            </span>
            <span className="text-[10px] font-medium">{autoRotate ? '开启' : '关闭'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShimmer((v) => !v)}
            className={cn(
              'flex w-full items-center justify-between rounded-lg border px-2.5 py-2 text-xs transition-colors cursor-pointer',
              shimmer
                ? 'border-ai/40 bg-ai/10 text-foreground'
                : 'border-border bg-muted/40 text-muted-foreground'
            )}
          >
            <span>数字流动微闪烁</span>
            <span className="text-[10px] font-medium">{shimmer ? '开启' : '关闭'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowParticles((v) => !v)}
            className={cn(
              'flex w-full items-center justify-between rounded-lg border px-2.5 py-2 text-xs transition-colors cursor-pointer',
              showParticles
                ? 'border-ai/40 bg-ai/10 text-foreground'
                : 'border-border bg-muted/40 text-muted-foreground'
            )}
          >
            <span>四周漂浮微粒</span>
            <span className="text-[10px] font-medium">{showParticles ? '开启' : '关闭'}</span>
          </button>
        </div>

        <p className="mt-auto rounded-lg bg-muted/50 p-2.5 text-[10px] leading-relaxed text-muted-foreground">
          提示：可先切换至「3D 实体 / 线框」观察蜂鸟体型与 8 字形振翅轨迹，再切回「数字字符」精调密度与振翅频率。
        </p>
      </aside>
    </main>
  );
}
