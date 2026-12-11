import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { useThemeStore } from '@/shared/theme/themeStore';

interface NeuralCoreCanvasProps {
  /** 市场情绪驱动核心主色调：BULLISH 偏绿，BEARISH 偏红，NEUTRAL 偏 AI 紫 */
  mood: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  /** 是否处于活跃思考/自动交易运行中（加快突触脉冲流速） */
  active: boolean;
  /** 脉冲激励计数（每次有新决策或成交时触发能量波纹） */
  pulseNonce: number;
}

function resolveCssVarHex(varName: string, fallback: number): number {
  if (typeof document === 'undefined') return fallback;
  const raw = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
  if (!raw) return fallback;
  const c = document.createElement('canvas');
  c.width = 1;
  c.height = 1;
  const ctx = c.getContext('2d');
  if (!ctx) return fallback;
  ctx.fillStyle = raw;
  ctx.fillRect(0, 0, 1, 1);
  const d = ctx.getImageData(0, 0, 1, 1).data;
  return (d[0] << 16) | (d[1] << 8) | d[2];
}

export function NeuralCoreCanvas({ mood, active, pulseNonce }: NeuralCoreCanvasProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef({ mood, active, pulseBoost: 0 });
  const themeTokens = useThemeStore((s) => s.tokens);

  useEffect(() => {
    stateRef.current.mood = mood;
    stateRef.current.active = active;
  }, [mood, active]);

  useEffect(() => {
    if (pulseNonce > 0) {
      stateRef.current.pulseBoost = 1.0;
    }
  }, [pulseNonce]);

  const colorsRef = useRef({
    ai: 0x8b8cf8,
    buy: 0x0ecb81,
    sell: 0xf6465d,
    fg: 0xeaecef,
  });

  useEffect(() => {
    const syncColors = () => {
      colorsRef.current = {
        ai: resolveCssVarHex('--ai', 0x8b8cf8),
        buy: resolveCssVarHex('--buy', 0x0ecb81),
        sell: resolveCssVarHex('--sell', 0xf6465d),
        fg: resolveCssVarHex('--foreground', 0xeaecef),
      };
    };
    const t = setTimeout(syncColors, 60);
    return () => clearTimeout(t);
  }, [themeTokens]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      42,
      Math.max(1, host.clientWidth) / Math.max(1, host.clientHeight),
      0.1,
      100
    );
    camera.position.set(0, 0.35, 6.2);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(Math.max(1, host.clientWidth), Math.max(1, host.clientHeight));
    host.appendChild(renderer.domElement);

    const brainGroup = new THREE.Group();
    scene.add(brainGroup);

    // 1. 内核：二十面体神经网络晶格 + 发光突触节点
    const coreGeo = new THREE.IcosahedronGeometry(1.12, 2);
    const coreWireMat = new THREE.MeshBasicMaterial({
      color: colorsRef.current.ai,
      wireframe: true,
      transparent: true,
      opacity: 0.34,
    });
    const coreWire = new THREE.Mesh(coreGeo, coreWireMat);
    brainGroup.add(coreWire);

    const innerGeo = new THREE.IcosahedronGeometry(0.62, 1);
    const innerMat = new THREE.MeshBasicMaterial({
      color: colorsRef.current.ai,
      wireframe: true,
      transparent: true,
      opacity: 0.65,
    });
    const innerMesh = new THREE.Mesh(innerGeo, innerMat);
    brainGroup.add(innerMesh);

    const synapsePointsMat = new THREE.PointsMaterial({
      color: colorsRef.current.fg,
      size: 0.055,
      transparent: true,
      opacity: 0.85,
    });
    const synapsePoints = new THREE.Points(coreGeo, synapsePointsMat);
    brainGroup.add(synapsePoints);

    // 2. 三层轨道数据环（情报输入环 / 盘面验证环 / 利润守护环）
    const makeRing = (radius: number, tube: number, opacity: number) => {
      const geo = new THREE.TorusGeometry(radius, tube, 12, 96);
      const mat = new THREE.MeshBasicMaterial({
        color: colorsRef.current.ai,
        transparent: true,
        opacity,
      });
      return { mesh: new THREE.Mesh(geo, mat), mat };
    };

    const ring1 = makeRing(1.58, 0.012, 0.55);
    ring1.mesh.rotation.set(Math.PI * 0.36, 0.25, 0);
    brainGroup.add(ring1.mesh);

    const ring2 = makeRing(1.88, 0.009, 0.36);
    ring2.mesh.rotation.set(-Math.PI * 0.28, -0.45, 0.3);
    brainGroup.add(ring2.mesh);

    const ring3 = makeRing(2.15, 0.008, 0.24);
    ring3.mesh.rotation.set(Math.PI * 0.48, 0.12, -0.35);
    brainGroup.add(ring3.mesh);

    // 3. 左右贯通的突触粒子流：从左侧情报源汇入大脑，再向右输出交易信号
    const STREAM_COUNT = 84;
    const streamPositions = new Float32Array(STREAM_COUNT * 3);
    const streamMeta = Array.from({ length: STREAM_COUNT }, (_, i) => ({
      t: Math.random(),
      speed: 0.18 + Math.random() * 0.26,
      laneY: ((i % 4) - 1.5) * 0.58,
      spreadZ: (Math.random() - 0.5) * 0.9,
      phase: Math.random() * Math.PI * 2,
    }));

    const streamGeo = new THREE.BufferGeometry();
    streamGeo.setAttribute('position', new THREE.BufferAttribute(streamPositions, 3));
    const streamMat = new THREE.PointsMaterial({
      color: colorsRef.current.ai,
      size: 0.068,
      transparent: true,
      opacity: 0.85,
    });
    const streamPoints = new THREE.Points(streamGeo, streamMat);
    scene.add(streamPoints);

    // 鼠标微视差交互
    const mouseTarget = { x: 0, y: 0 };
    const onPointerMove = (e: PointerEvent) => {
      const rect = host.getBoundingClientRect();
      mouseTarget.x = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 0.5;
      mouseTarget.y = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 0.35;
    };
    host.addEventListener('pointermove', onPointerMove);

    const ro = new ResizeObserver(() => {
      const w = Math.max(1, host.clientWidth);
      const h = Math.max(1, host.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(host);

    let rafId = 0;
    const clock = new THREE.Clock();
    const targetColor = new THREE.Color();

    const tick = () => {
      rafId = requestAnimationFrame(tick);
      const dt = Math.min(0.05, clock.getDelta());
      const elapsed = clock.elapsedTime;
      const { mood: curMood, active: isActive, pulseBoost } = stateRef.current;

      stateRef.current.pulseBoost = Math.max(0, pulseBoost - dt * 1.4);
      const speedMult = (isActive ? 1.45 : 0.75) + stateRef.current.pulseBoost * 1.8;

      const palette = colorsRef.current;
      const hex =
        curMood === 'BULLISH' ? palette.buy : curMood === 'BEARISH' ? palette.sell : palette.ai;
      targetColor.setHex(hex);

      coreWireMat.color.lerp(targetColor, 0.08);
      innerMat.color.lerp(targetColor, 0.08);
      ring1.mat.color.lerp(targetColor, 0.08);
      ring2.mat.color.lerp(targetColor, 0.08);
      ring3.mat.color.lerp(targetColor, 0.08);
      streamMat.color.lerp(targetColor, 0.08);

      // 核心旋转与呼吸脉冲
      coreWire.rotation.y += dt * 0.24 * speedMult;
      coreWire.rotation.x += dt * 0.11 * speedMult;
      innerMesh.rotation.y -= dt * 0.42 * speedMult;
      innerMesh.rotation.z += dt * 0.18 * speedMult;
      synapsePoints.rotation.copy(coreWire.rotation);

      const breath = 1 + Math.sin(elapsed * 2.2) * 0.03 + stateRef.current.pulseBoost * 0.12;
      brainGroup.scale.setScalar(breath);

      // 轨道环旋转
      ring1.mesh.rotation.z += dt * 0.45 * speedMult;
      ring2.mesh.rotation.z -= dt * 0.35 * speedMult;
      ring3.mesh.rotation.y += dt * 0.28 * speedMult;

      // 鼠标平滑视差
      brainGroup.rotation.y += (mouseTarget.x - brainGroup.rotation.y) * 0.06;
      brainGroup.rotation.x += (mouseTarget.y - brainGroup.rotation.x) * 0.06;

      // 更新左右贯通的突触粒子位置
      const posAttr = streamGeo.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < STREAM_COUNT; i++) {
        const m = streamMeta[i];
        m.t = (m.t + dt * m.speed * speedMult) % 1;
        // x 从 -4.1 (左侧输入) 经 0 (大脑核心) 穿出至 +4.1 (右侧下单)
        const x = -4.1 + m.t * 8.2;
        // 越靠近中心越向大脑收敛
        const funnel = Math.min(1, Math.abs(x) / 2.2);
        const y = m.laneY * funnel + Math.sin(elapsed * 3 + m.phase) * 0.12 * funnel;
        const z = m.spreadZ * funnel;
        posAttr.setXYZ(i, x, y, z);
      }
      posAttr.needsUpdate = true;

      renderer.render(scene, camera);
    };

    tick();

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      host.removeEventListener('pointermove', onPointerMove);
      coreGeo.dispose();
      innerGeo.dispose();
      ring1.mesh.geometry.dispose();
      ring2.mesh.geometry.dispose();
      ring3.mesh.geometry.dispose();
      streamGeo.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
    };
  }, []);

  return <div ref={hostRef} className="h-full w-full" />;
}
