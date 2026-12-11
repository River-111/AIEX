import * as THREE from 'three';

export interface HummingbirdRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  leftWingPivot: THREE.Group;
  rightWingPivot: THREE.Group;
  tailGroup: THREE.Group;
  materials: THREE.MeshStandardMaterial[];
  update: (elapsedSec: number, flapSpeed: number) => void;
}

/**
 * 坐标约定（整只鸟直接按「悬停姿态」建模，不再整体旋转身体）：
 *   +Z = 鸟头朝向（前），+Y = 上，+X = 鸟的右侧
 * 悬停蜂鸟特征：身体约 45° 斜立、头部抬起、细长喙近水平前伸、
 * 尾巴顺着身体斜线向后下方；翅膀在「水平面」内前后划 8 字。
 */

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** 一维 Catmull-Rom 插值：让半径曲线顺滑过渡，避免身体出现棱角 */
function sampleProfile(values: number[], t: number): number {
  const n = values.length - 1;
  const f = clamp01(t) * n;
  const i = Math.min(n - 1, Math.floor(f));
  const u = f - i;
  const p0 = values[Math.max(0, i - 1)];
  const p1 = values[i];
  const p2 = values[i + 1];
  const p3 = values[Math.min(n, i + 2)];
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * u +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u +
      (-p0 + 3 * p1 - 3 * p2 + p3) * u * u * u)
  );
}

/**
 * 沿脊柱曲线放样生成一体成型的流线型身体（颈 → 胸 → 腹 → 尾基）
 * 截面为椭圆：左右略窄、腹侧略饱满，更接近真实鸟类体型
 */
function createSweptBody(spine: THREE.Vector3[], radii: number[]): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(spine, false, 'catmullrom', 0.5);
  const segs = 80;
  const radial = 32;
  const side = new THREE.Vector3(1, 0, 0);
  const positions: number[] = [];
  const indices: number[] = [];

  const c = new THREE.Vector3();
  const tan = new THREE.Vector3();
  const nrm = new THREE.Vector3();

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    curve.getPoint(t, c);
    curve.getTangent(t, tan).normalize();
    nrm.crossVectors(side, tan).normalize(); // 指向背侧
    const r = Math.max(0.002, sampleProfile(radii, t));

    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const cs = Math.cos(a);
      const sn = Math.sin(a);
      const lateral = cs * r * 0.86;
      const vertical = sn * r * (sn < 0 ? 1.08 : 0.94); // 腹侧饱满、背部平直
      positions.push(
        c.x + side.x * lateral + nrm.x * vertical,
        c.y + side.y * lateral + nrm.y * vertical,
        c.z + side.z * lateral + nrm.z * vertical
      );
    }
  }

  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * radial + j;
      const b = (i + 1) * radial + j;
      const cc = (i + 1) * radial + ((j + 1) % radial);
      const d = i * radial + ((j + 1) % radial);
      indices.push(a, b, cc, a, cc, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * 参数化网格翅膀（位于 XZ 水平面）：
 * - +X 为翼展方向，+Z 为前缘
 * - 细长尖翼（展弦比约 4.5），翼尖后掠
 * - 内部网格带拱形翼型 + 飞羽纵向细纹 + 后缘羽片锯齿，字符渲染时能呈现羽毛层次
 */
function createWingGeometry(span = 1.55): THREE.BufferGeometry {
  const nu = 40;
  const nv = 12;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let iu = 0; iu <= nu; iu++) {
    const u = iu / nu;
    // 弦长：翼根较窄（次级飞羽短），中段最宽，翼尖收成圆润尖角
    const chord = (0.18 + 0.62 * u) * Math.pow(1 - u, 0.5);
    // 前缘：中段微拱，整体向后掠
    const le = 0.06 + 0.07 * Math.sin(Math.PI * u * 0.85) - 0.22 * u * u;
    // 后缘：外侧初级飞羽形成柔和锯齿
    const scallop =
      0.022 * Math.pow(Math.abs(Math.sin(u * Math.PI * 8)), 0.6) * smoothstep(0.2, 0.45, u) * (1 - u);
    const te = le - chord + scallop;

    for (let iv = 0; iv <= nv; iv++) {
      const v = iv / nv; // 0 = 后缘，1 = 前缘
      const x = u * span;
      const z = te + (le - te) * v;
      const camber = 0.045 * Math.sin(Math.PI * v) * (1 - 0.6 * u);
      const featherRidge = 0.007 * Math.sin(u * span * 34) * (1 - v) * smoothstep(0.1, 0.4, u);
      const droop = -0.06 * u * u;
      positions.push(x, camber + featherRidge + droop, z);
    }
  }

  const row = nv + 1;
  for (let iu = 0; iu < nu; iu++) {
    for (let iv = 0; iv < nv; iv++) {
      const a = iu * row + iv;
      const b = (iu + 1) * row + iv;
      const c = (iu + 1) * row + iv + 1;
      const d = iu * row + iv + 1;
      indices.push(a, b, c, a, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/** 单根披针形尾羽（位于局部 XY 平面，沿 -Y 方向延伸） */
function createTailFeatherGeometry(length: number, width: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.bezierCurveTo(width * 0.6, -length * 0.2, width * 0.55, -length * 0.75, 0, -length);
  shape.bezierCurveTo(-width * 0.55, -length * 0.75, -width * 0.6, -length * 0.2, 0, 0);
  return new THREE.ShapeGeometry(shape, 16);
}

export function buildHummingbirdRig(): HummingbirdRig {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.42,
    metalness: 0.1,
    side: THREE.DoubleSide,
  });
  const wingMat = new THREE.MeshStandardMaterial({
    color: 0xf2f4fb,
    roughness: 0.38,
    metalness: 0.12,
    side: THREE.DoubleSide,
  });
  const beakMat = new THREE.MeshStandardMaterial({
    color: 0xd4d8e2,
    roughness: 0.3,
    metalness: 0.2,
  });
  const eyeMat = new THREE.MeshStandardMaterial({
    color: 0x0a0a0a,
    roughness: 0.15,
    metalness: 0.3,
  });

  // ── 1. 身体：一体放样（颈部藏在头内，尾基收细） ──
  const spine = [
    new THREE.Vector3(0, 0.88, 0.3),
    new THREE.Vector3(0, 0.72, 0.22),
    new THREE.Vector3(0, 0.5, 0.1),
    new THREE.Vector3(0, 0.22, -0.06),
    new THREE.Vector3(0, -0.05, -0.24),
    new THREE.Vector3(0, -0.28, -0.42),
    new THREE.Vector3(0, -0.45, -0.56),
    new THREE.Vector3(0, -0.56, -0.65),
  ];
  const radii = [0.13, 0.18, 0.25, 0.27, 0.235, 0.16, 0.09, 0.035];
  const body = new THREE.Mesh(createSweptBody(spine, radii), bodyMat);
  bodyGroup.add(body);

  // ── 2. 头部组（绕颈部轻微转头，更有生命感） ──
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.8, 0.26);
  bodyGroup.add(headGroup);

  const headGeom = new THREE.SphereGeometry(1, 28, 22);
  headGeom.scale(0.19, 0.185, 0.23);
  const head = new THREE.Mesh(headGeom, bodyMat);
  head.position.set(0, 0.1, 0.1);
  headGroup.add(head);

  // 细长针状喙：近水平略向下前伸，长度约为头长 2 倍
  const beakBase = new THREE.Vector3(0, 0.08, 0.3);
  const beakTip = new THREE.Vector3(0, 0.0, 1.05);
  const beakDir = beakTip.clone().sub(beakBase);
  const beakLen = beakDir.length();
  const beakGeom = new THREE.CylinderGeometry(0.006, 0.04, beakLen, 10, 1);
  const beak = new THREE.Mesh(beakGeom, beakMat);
  beak.position.copy(beakBase.clone().add(beakTip).multiplyScalar(0.5));
  beak.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), beakDir.normalize());
  headGroup.add(beak);

  // 眼睛（深色小球，在数字模式下形成「镂空」的眼点）
  const eyeGeom = new THREE.SphereGeometry(0.032, 12, 10);
  [-1, 1].forEach((sideSign) => {
    const eye = new THREE.Mesh(eyeGeom, eyeMat);
    eye.position.set(0.16 * sideSign, 0.13, 0.17);
    headGroup.add(eye);
  });

  // ── 3. 尾羽：5 根披针形尾羽，沿身体斜线向后下方展开，并折成 V 形槽（侧视也能看到尾部体量） ──
  const tailGroup = new THREE.Group();
  tailGroup.position.set(0, -0.48, -0.58);
  bodyGroup.add(tailGroup);

  const TAIL_BASE_PITCH = 0.69;
  const tailBaseAngles = [-0.34, -0.17, 0, 0.17, 0.34];
  const tailLengths = [0.66, 0.6, 0.55, 0.6, 0.66]; // 外侧略长，微燕尾
  const tailFolds = [0.6, 0.3, 0, -0.3, -0.6];
  const tailFeathers: THREE.Group[] = tailBaseAngles.map((angle, idx) => {
    const holder = new THREE.Group();
    holder.rotation.z = angle;
    const feather = new THREE.Mesh(createTailFeatherGeometry(tailLengths[idx], 0.14), wingMat);
    feather.rotation.y = tailFolds[idx]; // 绕羽轴翻转，形成 V 形尾槽
    feather.position.z = -Math.abs(idx - 2) * 0.015;
    holder.add(feather);
    tailGroup.add(holder);
    return holder;
  });

  // ── 4. 翅膀：肩关节在上背两侧；左翼通过父级镜像自动获得对称动作 ──
  const wingGeom = createWingGeometry(1.55);
  const shoulder = new THREE.Vector3(0.13, 0.6, -0.06);

  const rightWingPivot = new THREE.Group();
  rightWingPivot.position.copy(shoulder);
  rightWingPivot.rotation.order = 'YZX'; // 先绕翼展轴翻转，再抬升，最后水平划动
  rightWingPivot.add(new THREE.Mesh(wingGeom, wingMat));
  bodyGroup.add(rightWingPivot);

  const leftMirror = new THREE.Group();
  leftMirror.scale.x = -1;
  const leftWingPivot = new THREE.Group();
  leftWingPivot.position.copy(shoulder);
  leftWingPivot.rotation.order = 'YZX';
  leftWingPivot.add(new THREE.Mesh(wingGeom, wingMat));
  leftMirror.add(leftWingPivot);
  bodyGroup.add(leftMirror);

  root.position.y = 0.05;

  // ── 5. 动画：累积相位，调速时不跳帧 ──
  let phase = 0;
  let lastT: number | null = null;

  const update = (elapsedSec: number, flapSpeed: number) => {
    const dt = lastT === null ? 0 : Math.min(0.05, Math.max(0, elapsedSec - lastT));
    lastT = elapsedSec;
    phase += 18 * flapSpeed * dt;

    // 振翅权重：速度趋近 0 时平滑过渡到「翅膀上扬」的静态展示姿态
    const k = smoothstep(0, 0.25, flapSpeed);

    // 悬停 8 字形：水平前后划动 + 每周期两次上下起伏 + 翼面翻转（上冲程反转攻角）
    const stroke = 1.05 * Math.sin(phase);
    const elev = 0.12 + 0.16 * Math.sin(2 * phase);
    const pitch = -0.75 * Math.cos(phase);

    const pose = {
      stroke: THREE.MathUtils.lerp(-0.55, stroke, k),
      elev: THREE.MathUtils.lerp(0.42, elev, k),
      pitch: THREE.MathUtils.lerp(-0.25, pitch, k),
    };
    rightWingPivot.rotation.set(pose.pitch, -pose.stroke, pose.elev);
    leftWingPivot.rotation.set(pose.pitch, -pose.stroke, pose.elev);

    // 真实蜂鸟悬停特性：躯干、头部与长喙在空中完全稳固锁定，不抖动、不摇头
    root.position.y = 0.05;
    bodyGroup.rotation.set(0, 0, 0);
    headGroup.rotation.set(0, 0, 0);

    // 仅翅膀与尾巴运动：尾羽轻微俯仰平衡与细腻扇动
    tailGroup.rotation.x =
      TAIL_BASE_PITCH + 0.05 * Math.sin(elapsedSec * 1.9) + 0.02 * Math.sin(2 * phase) * k;
    const spread = 0.86 + 0.12 * Math.sin(elapsedSec * 1.4);
    tailFeathers.forEach((f, idx) => {
      f.rotation.z = tailBaseAngles[idx] * spread;
    });
  };

  return {
    root,
    bodyGroup,
    leftWingPivot,
    rightWingPivot,
    tailGroup,
    materials: [bodyMat, wingMat, beakMat, eyeMat],
    update,
  };
}
