import { useEffect, useRef } from 'react';
import * as THREE from 'three';

export interface NeuralPulseEvent {
  nonce: number;
  channelIndex: number; // 0..4 (left input channel)
  tone: 'bull' | 'bear' | 'gold' | 'cyan';
  fireOutput?: boolean;
}

interface NeuralShellCanvasProps {
  bias: 'LONG' | 'SHORT' | 'NEUTRAL';
  activityLevel: number; // 0..1
  pulseEvent: NeuralPulseEvent;
  hudTopLabel: string;
  hudCenterLabel: string;
  hudBottomLabel: string;
}

const CHANNEL_COLORS = [
  '#f59e0b', // 0: Crypto News (amber)
  '#60a5fa', // 1: Macro & Cal (blue)
  '#e2e8f0', // 2: Orderbook (ice white)
  '#34d399', // 3: Smart Money (emerald)
  '#fbbf24', // 4: AI Conviction (gold)
];

/**
 * 复刻高频量化终端「NEURAL SHELL」核心视觉：
 * 1. WebGL Three.js 高密度 3D 点云环面 (Torus Lattice, ~5200 发光粒子，蓝白外脊 + 金琥珀内环)
 * 2. 表面 680 根动态径向光针/脉冲射线 (Needles / Spikes)，信号触发时沿环面与右侧输出口爆发金/绿/红射线
 * 3. 2D Canvas 同步渲染左侧 5 路输入曲线导管 (Bezier Synapse Fibers) + 流动光粒 + 右侧输出放电射线 + HUD 浮标
 */
export function NeuralShellCanvas({
  bias,
  activityLevel,
  pulseEvent,
  hudTopLabel,
  hudCenterLabel,
  hudBottomLabel,
}: NeuralShellCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const webglCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const stateRef = useRef({
    bias,
    activityLevel,
    hudTopLabel,
    hudCenterLabel,
    hudBottomLabel,
    burstEnergy: 0.45,
    outputBurst: 0.65,
    lastChannel: 0,
    lastTone: 'gold' as NeuralPulseEvent['tone'],
  });

  stateRef.current.bias = bias;
  stateRef.current.activityLevel = activityLevel;
  stateRef.current.hudTopLabel = hudTopLabel;
  stateRef.current.hudCenterLabel = hudCenterLabel;
  stateRef.current.hudBottomLabel = hudBottomLabel;

  useEffect(() => {
    stateRef.current.burstEnergy = 1.0;
    stateRef.current.lastChannel = pulseEvent.channelIndex % 5;
    stateRef.current.lastTone = pulseEvent.tone;
    if (pulseEvent.fireOutput) {
      stateRef.current.outputBurst = 1.0;
    }
  }, [pulseEvent.nonce, pulseEvent.channelIndex, pulseEvent.tone, pulseEvent.fireOutput]);

  useEffect(() => {
    const container = containerRef.current;
    const glCanvas = webglCanvasRef.current;
    const ovCanvas = overlayCanvasRef.current;
    if (!container || !glCanvas || !ovCanvas) return;

    // ─── 1. THREE.JS SCENE SETUP ──────────────────────────────────────
    const renderer = new THREE.WebGLRenderer({
      canvas: glCanvas,
      antialias: false,
      alpha: true,
      powerPreference: 'high-performance',
    });
    const glDpr = Math.min(window.devicePixelRatio || 1, 1.5);
    renderer.setPixelRatio(glDpr);
    renderer.setClearColor(0x000000, 0);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);
    camera.position.set(0, 1.35, 6.45);
    camera.lookAt(0, -0.05, 0);

    const torusGroup = new THREE.Group();
    // 标志性 3/4 俯视倾角
    torusGroup.rotation.x = 0.68;
    torusGroup.rotation.z = -0.06;
    scene.add(torusGroup);

    // ─── 2. DENSE TORUS POINT-CLOUD LATTICE (~3,200 POINTS) ───────────
    const U_STEPS = 100; // 环周向
    const V_STEPS = 32; // 管截面周向
    const MAJOR_R = 1.88;
    const MINOR_R = 0.72;
    const totalPoints = U_STEPS * V_STEPS;

    const positions = new Float32Array(totalPoints * 3);
    const baseColors = new Float32Array(totalPoints * 3);
    const pointSizes = new Float32Array(totalPoints);
    const pointPhases = new Float32Array(totalPoints);

    const cDeepBlue = new THREE.Color('#1a3366');
    const cMidBlue = new THREE.Color('#3b6fd8');
    const cIceWhite = new THREE.Color('#e2f1ff');
    const cCyan = new THREE.Color('#38bdf8');
    const cGold = new THREE.Color('#facc15');
    const cTmp = new THREE.Color();

    let ptr = 0;
    for (let iu = 0; iu < U_STEPS; iu++) {
      const u = (iu / U_STEPS) * Math.PI * 2;
      const cosU = Math.cos(u);
      const sinU = Math.sin(u);

      for (let iv = 0; iv < V_STEPS; iv++) {
        const v = (iv / V_STEPS) * Math.PI * 2;
        const cosV = Math.cos(v);
        const sinV = Math.sin(v);

        // 轻微有机扰动让点云更有层次而非死板机械网格
        const rJitter = MINOR_R + Math.sin(u * 5 + v * 3) * 0.018;
        const ringR = MAJOR_R + rJitter * cosV;

        const x = ringR * cosU;
        const y = rJitter * sinV;
        const z = ringR * sinU;

        positions[ptr * 3] = x;
        positions[ptr * 3 + 1] = y;
        positions[ptr * 3 + 2] = z;

        // 颜色分层：内孔缘偏金琥珀、外脊偏冰白/天青、阴影面偏深蓝
        const innerFactor = Math.max(0, -cosV); // 朝向圆环中心孔
        const topFactor = Math.max(0, sinV * 0.65 + 0.35);
        const rimGlow = Math.pow(innerFactor, 2.2);

        cTmp.copy(cDeepBlue).lerp(cMidBlue, topFactor);
        if (Math.random() > 0.58) {
          cTmp.lerp(cIceWhite, 0.35 + topFactor * 0.45);
        } else if (Math.random() > 0.7) {
          cTmp.lerp(cCyan, 0.4);
        }
        // 内环金色核心光泽
        if (rimGlow > 0.25 && sinV > -0.35) {
          cTmp.lerp(cGold, rimGlow * 0.85);
        }

        baseColors[ptr * 3] = cTmp.r;
        baseColors[ptr * 3 + 1] = cTmp.g;
        baseColors[ptr * 3 + 2] = cTmp.b;

        pointSizes[ptr] = 2.0 + Math.random() * 2.4 + (topFactor > 0.7 ? 0.9 : 0);
        pointPhases[ptr] = u * 2.0 + v * 1.5 + Math.random() * 6.28;
        ptr++;
      }
    }

    const pointGeo = new THREE.BufferGeometry();
    pointGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    pointGeo.setAttribute('aColor', new THREE.BufferAttribute(baseColors, 3));
    pointGeo.setAttribute('aSize', new THREE.BufferAttribute(pointSizes, 1));
    pointGeo.setAttribute('aPhase', new THREE.BufferAttribute(pointPhases, 1));

    const pointMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: glDpr },
        uBurst: { value: 0 },
      },
      vertexShader: `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aPhase;
        uniform float uTime;
        uniform float uPixelRatio;
        uniform float uBurst;
        varying vec3 vColor;
        varying float vAlpha;

        void main() {
          vec3 pos = position;
          float wave = sin(uTime * 1.8 + aPhase) * (0.015 + uBurst * 0.028);
          pos += normalize(pos) * wave;

          vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
          gl_Position = projectionMatrix * mvPosition;

          float pulse = 0.78 + 0.22 * sin(uTime * 2.6 + aPhase * 1.3);
          gl_PointSize = aSize * uPixelRatio * (5.2 / -mvPosition.z) * (1.0 + uBurst * 0.18);

          vColor = aColor * (0.92 + uBurst * 0.25);
          // 背面粒子稍暗，增强 3D 体积感
          float depthFade = smoothstep(-9.5, -3.2, mvPosition.z);
          vAlpha = clamp((0.28 + depthFade * 0.72) * pulse, 0.12, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        varying float vAlpha;

        void main() {
          vec2 d = gl_PointCoord - vec2(0.5);
          float dist = length(d);
          if (dist > 0.5) discard;
          float core = smoothstep(0.5, 0.08, dist);
          gl_FragColor = vec4(vColor, core * vAlpha);
        }
      `,
    });

    const torusPoints = new THREE.Points(pointGeo, pointMat);
    torusGroup.add(torusPoints);

    // 暗色实体内芯遮挡（让点云环面具有厚重立体体积感，不会完全透视糊成一团）
    const coreMeshGeo = new THREE.TorusGeometry(MAJOR_R, MINOR_R * 0.94, 28, 72);
    coreMeshGeo.rotateX(Math.PI / 2);
    const coreMeshMat = new THREE.MeshBasicMaterial({
      color: 0x050a18,
      transparent: true,
      opacity: 0.78,
    });
    const coreMesh = new THREE.Mesh(coreMeshGeo, coreMeshMat);
    torusGroup.add(coreMesh);

    // ─── 3. RADIAL NEEDLES / SPIKES (420 DYNAMIC RAYS) ────────────────
    const NEEDLE_COUNT = 420;
    const needlePositions = new Float32Array(NEEDLE_COUNT * 2 * 3);
    const needleColors = new Float32Array(NEEDLE_COUNT * 2 * 3);

    interface NeedleMeta {
      u: number;
      v: number;
      bx: number;
      by: number;
      bz: number;
      nx: number;
      ny: number;
      nz: number;
      phase: number;
      speed: number;
      cluster: number; // 0: right-gold, 1: left-emerald, 2: top-cyan, 3: bottom-gold, 4: ambient-blue
      baseLen: number;
    }

    const needles: NeedleMeta[] = [];
    for (let i = 0; i < NEEDLE_COUNT; i++) {
      const u = Math.random() * Math.PI * 2;
      const v = (Math.random() - 0.5) * Math.PI * 1.5;
      const cosU = Math.cos(u);
      const sinU = Math.sin(u);
      const cosV = Math.cos(v);
      const sinV = Math.sin(v);

      const ringR = MAJOR_R + MINOR_R * cosV;
      const bx = ringR * cosU;
      const by = MINOR_R * sinV;
      const bz = ringR * sinU;

      // 沿管截面法线 + 轻微径向向外发射
      const nx = cosV * cosU * 0.88 + cosU * 0.25;
      const ny = sinV * 0.85;
      const nz = cosV * sinU * 0.88 + sinU * 0.25;
      const len = Math.hypot(nx, ny, nz) || 1;

      // 根据方位分配高频爆发簇（右侧偏金光簇、左侧偏绿/青脉冲簇）
      let cluster = 4;
      if (cosU > 0.52 && Math.abs(sinU) < 0.72) cluster = 0; // 右侧输出金光簇
      else if (cosU < -0.55) cluster = 1; // 左侧输入信号簇
      else if (sinU < -0.5 && sinV > 0.1) cluster = 2; // 顶部模型扫描簇
      else if (sinU > 0.55) cluster = 3; // 底部清算脉冲簇

      needles.push({
        u,
        v,
        bx,
        by,
        bz,
        nx: nx / len,
        ny: ny / len,
        nz: nz / len,
        phase: Math.random() * Math.PI * 2,
        speed: 0.8 + Math.random() * 2.2,
        cluster,
        baseLen: cluster === 0 ? 0.22 + Math.random() * 0.42 : 0.06 + Math.random() * 0.18,
      });
    }

    const needleGeo = new THREE.BufferGeometry();
    const needlePosAttr = new THREE.BufferAttribute(needlePositions, 3);
    const needleColAttr = new THREE.BufferAttribute(needleColors, 3);
    needleGeo.setAttribute('position', needlePosAttr);
    needleGeo.setAttribute('color', needleColAttr);

    const needleMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
    });
    const needleLines = new THREE.LineSegments(needleGeo, needleMat);
    torusGroup.add(needleLines);

    // ─── 4. OVERLAY 2D FIBERS + TRAVELING PULSES ──────────────────────
    interface FiberParticle {
      channel: number;
      t: number; // 0..1
      speed: number;
      size: number;
    }

    const particles: FiberParticle[] = [];
    for (let ch = 0; ch < 5; ch++) {
      for (let k = 0; k < 3; k++) {
        particles.push({
          channel: ch,
          t: Math.random(),
          speed: 0.18 + Math.random() * 0.16,
          size: 1.8 + Math.random() * 1.4,
        });
      }
    }

    // 右侧输出光粒
    const outParticles = Array.from({ length: 8 }, (_, idx) => ({
      slot: idx % 6,
      t: Math.random(),
      speed: 0.26 + Math.random() * 0.22,
    }));

    // ─── 5. RESIZE HANDLER ────────────────────────────────────────────
    let width = container.clientWidth || 900;
    let height = container.clientHeight || 420;

    const handleResize = () => {
      if (!container) return;
      width = Math.max(320, container.clientWidth);
      height = Math.max(260, container.clientHeight);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      ovCanvas.width = Math.round(width * dpr);
      ovCanvas.height = Math.round(height * dpr);
      ovCanvas.style.width = `${width}px`;
      ovCanvas.style.height = `${height}px`;
    };
    handleResize();

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);

    // 鼠标微视差
    let targetTiltX = 0;
    let targetTiltY = 0;
    const onPointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
      targetTiltX = ny * 0.1;
      targetTiltY = nx * 0.14;
    };
    container.addEventListener('pointermove', onPointerMove);

    // ─── 6. ANIMATION LOOP ────────────────────────────────────────────
    let rafId = 0;
    let prevTs = performance.now();
    let elapsed = 0;

    const cGoldTip = new THREE.Color('#fde047');
    const cAmberBase = new THREE.Color('#b45309');
    const cEmeraldTip = new THREE.Color('#34d399');
    const cCrimsonTip = new THREE.Color('#fb7185');
    const cCyanTip = new THREE.Color('#7dd3fc');
    const cSlateBase = new THREE.Color('#1e3a8a');

    const renderFrame = (now: number) => {
      rafId = requestAnimationFrame(renderFrame);
      const dt = Math.min(0.05, (now - prevTs) / 1000);
      prevTs = now;
      elapsed += dt;

      const st = stateRef.current;
      st.burstEnergy = Math.max(0, st.burstEnergy - dt * 0.65);
      st.outputBurst = Math.max(0.28, st.outputBurst - dt * 0.42);

      // 缓慢旋转 + 鼠标微视差
      torusGroup.rotation.y = elapsed * (0.14 + st.activityLevel * 0.08) + targetTiltY;
      torusGroup.rotation.x += (0.68 + targetTiltX - torusGroup.rotation.x) * 0.06;

      pointMat.uniforms.uTime.value = elapsed;
      pointMat.uniforms.uBurst.value = st.burstEnergy;

      // 更新 680 根径向光针长度与发光颜色
      for (let i = 0; i < NEEDLE_COUNT; i++) {
        const n = needles[i];
        const wave = Math.max(0, Math.sin(elapsed * n.speed + n.phase));
        const spike = Math.pow(wave, 3.2);

        let extra = 0;
        let baseCol = cSlateBase;
        let tipCol = cCyanTip;

        if (n.cluster === 0) {
          // 右侧持续爆发金色交易射线
          extra = (0.28 + st.outputBurst * 0.58) * (0.4 + spike * 0.9);
          baseCol = cAmberBase;
          tipCol = st.bias === 'SHORT' && i % 4 === 0 ? cCrimsonTip : cGoldTip;
        } else if (n.cluster === 1) {
          // 左侧信号撞击簇
          extra = (0.14 + st.burstEnergy * 0.48) * spike;
          baseCol = cSlateBase;
          tipCol =
            st.lastTone === 'bear'
              ? cCrimsonTip
              : st.lastTone === 'bull'
                ? cEmeraldTip
                : cGoldTip;
        } else if (n.cluster === 2) {
          extra = (0.12 + st.activityLevel * 0.28) * spike;
          baseCol = cSlateBase;
          tipCol = cCyanTip;
        } else if (n.cluster === 3) {
          extra = (0.18 + st.outputBurst * 0.35) * spike;
          baseCol = cAmberBase;
          tipCol = cGoldTip;
        } else {
          extra = 0.08 * spike;
        }

        const totalLen = n.baseLen + extra;
        const idx6 = i * 6;

        needlePositions[idx6] = n.bx;
        needlePositions[idx6 + 1] = n.by;
        needlePositions[idx6 + 2] = n.bz;

        needlePositions[idx6 + 3] = n.bx + n.nx * totalLen;
        needlePositions[idx6 + 4] = n.by + n.ny * totalLen;
        needlePositions[idx6 + 5] = n.bz + n.nz * totalLen;

        needleColors[idx6] = baseCol.r;
        needleColors[idx6 + 1] = baseCol.g;
        needleColors[idx6 + 2] = baseCol.b;

        needleColors[idx6 + 3] = tipCol.r;
        needleColors[idx6 + 4] = tipCol.g;
        needleColors[idx6 + 5] = tipCol.b;
      }

      needlePosAttr.needsUpdate = true;
      needleColAttr.needsUpdate = true;

      renderer.render(scene, camera);

      // ─── DRAW 2D SYNAPSE FIBERS & HUD CALLOUTS ────────────────────
      const ctx = ovCanvas.getContext('2d');
      if (!ctx) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const cx = width * 0.5;
      const cy = height * 0.52;
      const torusRx = Math.min(width * 0.25, height * 0.54);
      const torusRy = torusRx * 0.52;

      // 1. 左侧 5 路输入曲线导管 (仅在宽屏有足够空间时绘制完整连线)
      const leftOriginX = Math.min(208, width * 0.21);
      const rightTargetX = width - Math.min(216, width * 0.22);

      if (width > 640) {
        for (let ch = 0; ch < 5; ch++) {
          const yRatio = 0.13 + ch * 0.185;
          const sx = leftOriginX;
          const sy = height * yRatio;

          // 锚点落在环面左侧边缘不同角度
          const angle = Math.PI + (ch - 2) * 0.28;
          const ex = cx + Math.cos(angle) * torusRx * 0.94;
          const ey = cy + Math.sin(angle) * torusRy * 0.96;

          const cp1x = sx + (ex - sx) * 0.42;
          const cp1y = sy;
          const cp2x = sx + (ex - sx) * 0.68;
          const cp2y = ey + (sy - ey) * 0.22;

          const col = CHANNEL_COLORS[ch];
          const isHot = st.lastChannel === ch && st.burstEnergy > 0.15;

          // 外发光底线
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, ex, ey);
          ctx.strokeStyle = col;
          ctx.globalAlpha = isHot ? 0.52 : 0.2;
          ctx.lineWidth = isHot ? 2.2 : 1.1;
          ctx.stroke();

          // 起点发光圆点
          ctx.beginPath();
          ctx.arc(sx, sy, isHot ? 3.5 : 2.3, 0, Math.PI * 2);
          ctx.fillStyle = col;
          ctx.globalAlpha = 0.9;
          ctx.fill();

          // 撞击环面锚点微光
          ctx.beginPath();
          ctx.arc(ex, ey, isHot ? 4 : 2, 0, Math.PI * 2);
          ctx.fillStyle = col;
          ctx.globalAlpha = isHot ? 0.85 : 0.4;
          ctx.fill();
        }

        // 更新并绘制沿 Bezier 导管流动的数据光粒
        for (const p of particles) {
          p.t += dt * p.speed * (1 + st.activityLevel * 0.5);
          if (p.t > 1) p.t -= 1;

          const ch = p.channel;
          const yRatio = 0.13 + ch * 0.185;
          const sx = leftOriginX;
          const sy = height * yRatio;
          const angle = Math.PI + (ch - 2) * 0.28;
          const ex = cx + Math.cos(angle) * torusRx * 0.94;
          const ey = cy + Math.sin(angle) * torusRy * 0.96;
          const cp1x = sx + (ex - sx) * 0.42;
          const cp1y = sy;
          const cp2x = sx + (ex - sx) * 0.68;
          const cp2y = ey + (sy - ey) * 0.22;

          const t = p.t;
          const mt = 1 - t;
          const px =
            mt * mt * mt * sx +
            3 * mt * mt * t * cp1x +
            3 * mt * t * t * cp2x +
            t * t * t * ex;
          const py =
            mt * mt * mt * sy +
            3 * mt * mt * t * cp1y +
            3 * mt * t * t * cp2y +
            t * t * t * ey;

          const col = CHANNEL_COLORS[ch];
          const alpha = Math.sin(t * Math.PI);
          // 轻量双层光晕圆代替高开销 shadowBlur
          ctx.beginPath();
          ctx.arc(px, py, p.size * 2.6, 0, Math.PI * 2);
          ctx.fillStyle = col;
          ctx.globalAlpha = alpha * 0.28;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(px, py, p.size, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.globalAlpha = alpha * 0.95;
          ctx.fill();
        }

        // 2. 右侧从环面射向 AI EXECUTIONS 列表的金色输出连线与光粒
        const outAccent =
          st.bias === 'LONG' ? '#fbbf24' : st.bias === 'SHORT' ? '#fb7185' : '#facc15';

        for (let s = 0; s < 6; s++) {
          const ty = height * (0.14 + s * 0.145);
          const angle = (s - 2.5) * 0.22;
          const sx = cx + Math.cos(angle) * torusRx * 0.94;
          const sy = cy + Math.sin(angle) * torusRy * 0.92;

          const cp1x = sx + (rightTargetX - sx) * 0.45;
          const cp1y = sy;
          const cp2x = sx + (rightTargetX - sx) * 0.72;
          const cp2y = ty;

          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, rightTargetX, ty);
          ctx.strokeStyle = outAccent;
          ctx.globalAlpha = s < 2 ? 0.34 : 0.14;
          ctx.lineWidth = s < 2 ? 1.4 : 0.9;
          ctx.stroke();
        }

        for (const op of outParticles) {
          op.t += dt * op.speed * (0.9 + st.outputBurst * 0.6);
          if (op.t > 1) op.t -= 1;

          const s = op.slot;
          const ty = height * (0.14 + s * 0.145);
          const angle = (s - 2.5) * 0.22;
          const sx = cx + Math.cos(angle) * torusRx * 0.94;
          const sy = cy + Math.sin(angle) * torusRy * 0.92;
          const cp1x = sx + (rightTargetX - sx) * 0.45;
          const cp1y = sy;
          const cp2x = sx + (rightTargetX - sx) * 0.72;
          const cp2y = ty;

          const t = op.t;
          const mt = 1 - t;
          const px =
            mt * mt * mt * sx +
            3 * mt * mt * t * cp1x +
            3 * mt * t * t * cp2x +
            t * t * t * rightTargetX;
          const py =
            mt * mt * mt * sy +
            3 * mt * mt * t * cp1y +
            3 * mt * t * t * cp2y +
            t * t * t * ty;

          const outAlpha = Math.sin(t * Math.PI);
          ctx.beginPath();
          ctx.arc(px, py, 5.2, 0, Math.PI * 2);
          ctx.fillStyle = outAccent;
          ctx.globalAlpha = outAlpha * 0.3;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(px, py, 2.2, 0, Math.PI * 2);
          ctx.fillStyle = '#fef08a';
          ctx.globalAlpha = outAlpha * 0.95;
          ctx.fill();
        }
      }

      // 3. 环面周边 HUD 遥测浮标（复刻视频中环面正上方与正下方的微型等宽读数）
      ctx.globalAlpha = 0.88;
      ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';

      ctx.fillStyle = '#e2e8f0';
      ctx.fillText(st.hudTopLabel, cx, Math.max(22, cy - torusRy - 32));

      ctx.globalAlpha = 0.65;
      ctx.font = '500 9px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(st.hudCenterLabel, cx, Math.max(36, cy - torusRy - 16));

      ctx.globalAlpha = 0.62;
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(st.hudBottomLabel, cx, Math.min(height - 10, cy + torusRy + 32));
      ctx.globalAlpha = 1;
    };

    rafId = requestAnimationFrame(renderFrame);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      container.removeEventListener('pointermove', onPointerMove);
      pointGeo.dispose();
      pointMat.dispose();
      coreMeshGeo.dispose();
      coreMeshMat.dispose();
      needleGeo.dispose();
      needleMat.dispose();
      renderer.dispose();
    };
  }, []);

  return (
    <div ref={containerRef} className="relative h-full w-full overflow-hidden">
      {/* 极淡背景径向辉光 + 细微水平遥测扫描线 */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 52% 46% at 50% 52%, rgba(56, 114, 240, 0.14) 0%, rgba(250, 204, 21, 0.04) 48%, transparent 78%)',
        }}
      />
      <div
        className="pointer-events-none absolute inset-0 opacity-25"
        style={{
          backgroundImage:
            'repeating-linear-gradient(0deg, rgba(148,163,184,0.06) 0px, rgba(148,163,184,0.06) 1px, transparent 1px, transparent 4px)',
        }}
      />
      <canvas ref={webglCanvasRef} className="absolute inset-0 h-full w-full" />
      <canvas ref={overlayCanvasRef} className="pointer-events-none absolute inset-0 h-full w-full" />
    </div>
  );
}
