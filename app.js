import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

/* =========================================================
   DOM 元件
========================================================= */

const pesContainer = document.querySelector("#pesContainer");
const moleculeContainer = document.querySelector("#moleculeContainer");

const playButton = document.querySelector("#playButton");
const resetButton = document.querySelector("#resetButton");

const speedSlider = document.querySelector("#speedSlider");
const heightSlider = document.querySelector("#heightSlider");

const speedValue = document.querySelector("#speedValue");
const heightValue = document.querySelector("#heightValue");

const wireframeCheckbox = document.querySelector(
  "#wireframeCheckbox"
);

const autoRotateCheckbox = document.querySelector(
  "#autoRotateCheckbox"
);

const traceCheckbox = document.querySelector("#traceCheckbox");

const modeDisplay = document.querySelector("#modeDisplay");
const rabDisplay = document.querySelector("#rabDisplay");
const rbcDisplay = document.querySelector("#rbcDisplay");
const energyDisplay = document.querySelector("#energyDisplay");

const progressValue = document.querySelector("#progressValue");
const progressBar = document.querySelector("#progressBar");

const abStatus = document.querySelector("#abStatus");
const bcStatus = document.querySelector("#bcStatus");

const reactionBadge = document.querySelector("#reactionBadge");
const phaseLabel = document.querySelector("#phaseLabel");

const trajectoryDescription = document.querySelector(
  "#trajectoryDescription"
);

const trajectoryButtons = document.querySelectorAll(
  ".trajectory-button"
);

/* =========================================================
   動畫狀態
========================================================= */

let selectedMode = "a";
let isPlaying = true;

let animationTime = 0;
let animationSpeed = 1;
let heightScale = 1;

const animationDuration = 8;
const trajectoryPointCount = 360;

const clock = new THREE.Clock();

/* =========================================================
   數學工具
========================================================= */

function clamp(value, minimum, maximum) {
  return Math.min(Math.max(value, minimum), maximum);
}

function mix(start, end, fraction) {
  return start + (end - start) * fraction;
}

function smoothStep(value) {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
}

function smootherStep(value) {
  const t = clamp(value, 0, 1);

  return (
    t *
    t *
    t *
    (t * (t * 6 - 15) + 10)
  );
}

function gaussian(value, center, width) {
  const difference = value - center;

  return Math.exp(
    -(difference * difference) / width
  );
}

function gaussian2D(
  x,
  z,
  centerX,
  centerZ,
  widthX,
  widthZ
) {
  const dx = x - centerX;
  const dz = z - centerZ;

  return Math.exp(
    -(
      (dx * dx) / widthX +
      (dz * dz) / widthZ
    )
  );
}

/* =========================================================
   PES 座標設定

   R_AB：AB 鍵長
   R_BC：BC 鍵長
========================================================= */

const bondMinimum = 0.75;
const bondMaximum = 3.80;
const bondCenter = (bondMinimum + bondMaximum) / 2;

const horizontalScale = 2.5;

/*
  反應物、過渡態與生成物位置。

  這三組座標同時用於：

  1. 建立 PES 的反應谷。
  2. 建立 (a)、(b) 的反應路徑。

  因此軌跡會通過 PES 真正設定的鞍點位置，
  不會再與表面地形錯位。
*/

const REACTANT_POINT = Object.freeze({
  rAB: 1.05,
  rBC: 3.50
});

const REACTANT_ENTRANCE = Object.freeze({
  rAB: 1.12,
  rBC: 2.20
});

const TRANSITION_STATE = Object.freeze({
  rAB: 1.58,
  rBC: 1.58
});

const PRODUCT_EXIT = Object.freeze({
  rAB: 2.20,
  rBC: 1.12
});

const PRODUCT_POINT = Object.freeze({
  rAB: 3.50,
  rBC: 1.05
});

let energyMinimum = Infinity;
let energyMaximum = -Infinity;

let surfaceMesh = null;
let completeTrajectoryLine = null;
let passedTrajectoryLine = null;
let currentStateMarker = null;

/* =========================================================
   教學用定性 PES

   此處建立：

   V = V(R_AB, R_BC)

   它具有：

   1. AB + C 反應物谷。
   2. A + BC 生成物谷。
   3. 中央過渡區。
   4. 兩鍵同時過短時的排斥牆。
========================================================= */

/*
  Morse 鍵結位能。
*/

function morsePotential(
  distance,
  depth = 3.10,
  alpha = 2.25,
  equilibriumDistance = 1.05
) {
  const exponentialTerm = Math.exp(
    -alpha * (distance - equilibriumDistance)
  );

  return (
    depth * (1 - exponentialTerm) ** 2 -
    depth
  );
}

/*
  短程排斥位能。
*/

function repulsivePotential(
  distance,
  strength = 2.05,
  alpha = 1.70
) {
  return (
    strength *
    Math.exp(
      -alpha * (distance - bondMinimum)
    )
  );
}

/*
  平滑地取兩個通道中的較低者。

  softMin(a,b) 在形狀上近似 min(a,b)，
  但不會產生不連續折角。
*/

function softMinimum(
  firstValue,
  secondValue,
  sharpness = 3.2
) {
  const minimumValue = Math.min(
    firstValue,
    secondValue
  );

  return (
    minimumValue -
    Math.log(
      Math.exp(
        -sharpness *
        (firstValue - minimumValue)
      ) +
      Math.exp(
        -sharpness *
        (secondValue - minimumValue)
      )
    ) /
    sharpness
  );
}

/*
  教學用定性 PES。

  反應物通道：
  AB 成鍵，BC 尚未成鍵。

  生成物通道：
  BC 成鍵，AB 已經分離。
*/

function potentialEnergy(rAB, rBC) {
  /*
    反應物通道 AB + C。
  */
  const reactantChannel =
    morsePotential(rAB) +
    repulsivePotential(
      rBC,
      1.75,
      1.55
    );

  /*
    生成物通道 A + BC。
  */
  const productChannel =
    morsePotential(rBC) +
    repulsivePotential(
      rAB,
      1.75,
      1.55
    );

  /*
    將兩個通道平滑連接。
  */
  const connectedChannels = softMinimum(
    reactantChannel,
    productChannel,
    3.2
  );

  /*
    過渡區的有限能障。

    中心和 TRANSITION_STATE 完全一致，
    使 (a)、(b) 能通過你圈選的鞍點區。
  */
  const transitionBarrier =
    1.05 *
    gaussian2D(
      rAB,
      rBC,
      TRANSITION_STATE.rAB,
      TRANSITION_STATE.rBC,
      0.16,
      0.16
    );

  /*
    在反應物入口建立較平滑的反應谷。
  */
  const reactantValley =
    -0.26 *
    gaussian2D(
      rAB,
      rBC,
      REACTANT_ENTRANCE.rAB,
      REACTANT_ENTRANCE.rBC,
      0.10,
      0.55
    );

  /*
    在生成物出口建立對稱的反應谷。
  */
  const productValley =
    -0.26 *
    gaussian2D(
      rAB,
      rBC,
      PRODUCT_EXIT.rAB,
      PRODUCT_EXIT.rBC,
      0.55,
      0.10
    );

  /*
    在鞍點兩側建立谷口，使最低能量路徑
    自然朝向中央過渡區彎曲。
  */
  const transitionApproachValley =
    -0.30 *
    gaussian2D(
      rAB,
      rBC,
      1.35,
      1.82,
      0.22,
      0.28
    );

  const transitionExitValley =
    -0.30 *
    gaussian2D(
      rAB,
      rBC,
      1.82,
      1.35,
      0.28,
      0.22
    );

  /*
    兩個鍵同時過短時，三體系統具有很強排斥。
  */
  const threeBodyRepulsion =
    2.65 *
    Math.exp(
      -2.25 *
      (rAB + rBC - 1.46)
    );

  /*
    防止遠離兩條反應通道的右上區域過低。
  */
  const separatedAtomsLift =
    0.20 *
    smoothStep(
      (rAB - 2.50) / 0.80
    ) *
    smoothStep(
      (rBC - 2.50) / 0.80
    );

  return (
    connectedChannels +
    transitionBarrier +
    reactantValley +
    productValley +
    transitionApproachValley +
    transitionExitValley +
    threeBodyRepulsion +
    separatedAtomsLift
  );
}

/* =========================================================
   計算 PES 能量範圍
========================================================= */

function calculateEnergyRange() {
  energyMinimum = Infinity;
  energyMaximum = -Infinity;

  const sampleCount = 100;

  for (
    let row = 0;
    row < sampleCount;
    row += 1
  ) {
    const rBC = mix(
      bondMinimum,
      bondMaximum,
      row / (sampleCount - 1)
    );

    for (
      let column = 0;
      column < sampleCount;
      column += 1
    ) {
      const rAB = mix(
        bondMinimum,
        bondMaximum,
        column / (sampleCount - 1)
      );

      const energy = potentialEnergy(
        rAB,
        rBC
      );

      energyMinimum = Math.min(
        energyMinimum,
        energy
      );

      energyMaximum = Math.max(
        energyMaximum,
        energy
      );
    }
  }
}

/*
  3D 高度使用線性的相對位能。

  極高的短程排斥區會被截斷，避免高牆
  遮住中央反應谷與鞍點。
*/

function energyToHeight(energy) {
  const relativeEnergy =
    energy - energyMinimum;

  const clippedEnergy = Math.min(
    relativeEnergy,
    6.8
  );

  return (
    clippedEnergy *
    0.76 *
    heightScale
  );
}

function coordinateToWorld(
  rAB,
  rBC,
  extraHeight = 0
) {
  const x =
    (rAB - bondCenter) *
    horizontalScale;

  const z =
    (rBC - bondCenter) *
    horizontalScale;

  const y =
    energyToHeight(
      potentialEnergy(rAB, rBC)
    ) +
    extraHeight;

  return new THREE.Vector3(x, y, z);
}

/* =========================================================
   反應路徑插值

   使用 Catmull–Rom spline，而不是逐段折線。

   這會讓 (a)、(b)：

   1. 沿反應物谷前進。
   2. 通過 TRANSITION_STATE。
   3. 平順轉入生成物谷。
========================================================= */

function createReactionCoordinateCurve() {
  const controlPoints = [
    new THREE.Vector3(
      REACTANT_POINT.rAB,
      0,
      REACTANT_POINT.rBC
    ),

    new THREE.Vector3(
      1.06,
      0,
      2.82
    ),

    new THREE.Vector3(
      REACTANT_ENTRANCE.rAB,
      0,
      REACTANT_ENTRANCE.rBC
    ),

    new THREE.Vector3(
      1.28,
      0,
      1.82
    ),

    /*
      此控制點就是圈選的過渡區。
    */
    new THREE.Vector3(
      TRANSITION_STATE.rAB,
      0,
      TRANSITION_STATE.rBC
    ),

    new THREE.Vector3(
      1.82,
      0,
      1.28
    ),

    new THREE.Vector3(
      PRODUCT_EXIT.rAB,
      0,
      PRODUCT_EXIT.rBC
    ),

    new THREE.Vector3(
      2.82,
      0,
      1.06
    ),

    new THREE.Vector3(
      PRODUCT_POINT.rAB,
      0,
      PRODUCT_POINT.rBC
    )
  ];

  return new THREE.CatmullRomCurve3(
    controlPoints,
    false,
    "centripetal",
    0.5
  );
}

const reactionCoordinateCurve =
  createReactionCoordinateCurve();

/*
  取得反應路徑上的座標。
*/

function reactiveBasePath(progress) {
  const t = clamp(progress, 0, 1);

  const curvePoint =
    reactionCoordinateCurve.getPoint(t);

  return {
    rAB: curvePoint.x,
    rBC: curvePoint.z
  };
}

/*
  計算路徑在 R_AB–R_BC 平面上的法向量。

  (b) 的振動會沿著反應谷的橫向振動，
  而不是不合理地固定振動某一個畫面方向。
*/

function getReactionPathNormal(progress) {
  const t = clamp(progress, 0, 1);

  const tangent =
    reactionCoordinateCurve.getTangent(t);

  /*
    平面切向量為 (dx,dz)。

    對應法向量可寫成 (-dz,dx)。
  */
  const normalX = -tangent.z;
  const normalZ = tangent.x;

  const length = Math.hypot(
    normalX,
    normalZ
  );

  if (length < 1e-8) {
    return {
      rAB: 0,
      rBC: 0
    };
  }

  return {
    rAB: normalX / length,
    rBC: normalZ / length
  };
}

/* =========================================================
   軌跡說明
========================================================= */

const trajectoryDescriptions = {
  a:
    "A–B 直接接近 C，沿反應物谷通過中央鞍點區後，AB 斷裂並形成 BC。",

  b:
    "系統在反應谷內振動，平均路徑仍通過中央鞍點區，最後 AB 斷裂並形成 BC。",

  c:
    "C 接近 AB 後被彈回。AB 只有小幅振動，沒有完全斷裂。",

  d:
    "碰撞能量進入 AB 振動模式，但不足以使系統進入生成物通道。"
};

/* =========================================================
   四種軌跡

   只修正 (a)、(b)。
   (c)、(d) 保留原本的非反應性行為。
========================================================= */

function getTrajectory(mode, progress) {
  const t = clamp(progress, 0, 1);

  /*
    (a) 直接反應。

    Catmull–Rom 路徑的中央控制點正是
    TRANSITION_STATE，因此軌跡會通過圈選區。
  */
  if (mode === "a") {
    return reactiveBasePath(t);
  }

  /*
    (b) 帶振動的反應。

    平均路徑與 (a) 相同，但在反應谷的法向方向
    加入振動。接近鞍點時降低振幅，確保軌跡仍
    穿過最低能障區，而不是越過旁邊的高能牆。
  */
  if (mode === "b") {
    const base = reactiveBasePath(t);
    const normal = getReactionPathNormal(t);

    /*
      鞍點附近的振幅抑制。

      t 約為 0.5 時通過過渡區，
      振幅降低到原來約 15%。
    */
    const distanceFromTransition =
      Math.abs(t - 0.5);

    const transitionSuppression =
      0.15 +
      0.85 *
      smoothStep(
        clamp(
          distanceFromTransition / 0.18,
          0,
          1
        )
      );

    /*
      端點包絡避免動畫循環時位置跳動。
    */
    const startEnvelope =
      smootherStep(
        clamp(t / 0.06, 0, 1)
      );

    const endEnvelope =
      smootherStep(
        clamp(
          (1 - t) / 0.06,
          0,
          1
        )
      );

    const endpointEnvelope =
      startEnvelope * endEnvelope;

    const vibration =
      0.15 *
      transitionSuppression *
      endpointEnvelope *
      Math.sin(16 * Math.PI * t);

    return {
      rAB: clamp(
        base.rAB +
        normal.rAB * vibration,
        bondMinimum,
        bondMaximum
      ),

      rBC: clamp(
        base.rBC +
        normal.rBC * vibration,
        bondMinimum,
        bondMaximum
      )
    };
  }

  /*
    (c) 原本的非反應性彈回。
  */
  if (mode === "c") {
    const collision =
      Math.sin(Math.PI * t) ** 2;

    return {
      rAB:
        1.05 +
        0.055 *
        Math.sin(6 * Math.PI * t) *
        Math.sin(Math.PI * t),

      rBC:
        3.35 -
        1.35 * collision
    };
  }

  /*
    (d) 原本的振動但未反應。
  */
  const collision =
    Math.sin(Math.PI * t) ** 2;

  const vibrationStart =
    smoothStep(
      clamp(
        (t - 0.20) / 0.25,
        0,
        1
      )
    );

  const endEnvelope =
    smoothStep(
      clamp(
        (1 - t) / 0.05,
        0,
        1
      )
    );

  return {
    rAB:
      1.05 +
      0.27 *
      vibrationStart *
      endEnvelope *
      Math.sin(12 * Math.PI * t) *
      (
        0.70 +
        0.30 * collision
      ),

    rBC:
      3.35 -
      1.50 * collision
  };
}

/* =========================================================
   PES 場景
========================================================= */

const pesScene = new THREE.Scene();

pesScene.background =
  new THREE.Color(0x040a12);

pesScene.fog = new THREE.Fog(
  0x040a12,
  18,
  36
);

const pesCamera =
  new THREE.PerspectiveCamera(
    42,
    1,
    0.1,
    100
  );

pesCamera.position.set(
  10.5,
  8.5,
  12.5
);

const pesRenderer =
  new THREE.WebGLRenderer({
    antialias: true,
    alpha: false
  });

pesRenderer.setPixelRatio(
  Math.min(
    window.devicePixelRatio,
    2
  )
);

pesRenderer.outputColorSpace =
  THREE.SRGBColorSpace;

pesContainer.appendChild(
  pesRenderer.domElement
);

const pesControls = new OrbitControls(
  pesCamera,
  pesRenderer.domElement
);

pesControls.enableDamping = true;
pesControls.dampingFactor = 0.06;

pesControls.enablePan = true;
pesControls.zoomToCursor = true;

pesControls.target.set(0, 1.8, 0);

pesControls.minDistance = 6;
pesControls.maxDistance = 32;

pesScene.add(
  new THREE.HemisphereLight(
    0xc5edff,
    0x17243a,
    2.2
  )
);

const pesMainLight =
  new THREE.DirectionalLight(
    0xffffff,
    2.6
  );

pesMainLight.position.set(8, 14, 7);
pesScene.add(pesMainLight);

const pesFillLight =
  new THREE.DirectionalLight(
    0x557dff,
    1.25
  );

pesFillLight.position.set(-8, 5, -5);
pesScene.add(pesFillLight);

const grid = new THREE.GridHelper(
  9,
  12,
  0x4d7cff,
  0x1d3855
);

grid.position.y = -0.08;
grid.material.transparent = true;
grid.material.opacity = 0.5;

pesScene.add(grid);

const axesHelper =
  new THREE.AxesHelper(5.1);

axesHelper.position.set(
  -4.5,
  0,
  -4.5
);

pesScene.add(axesHelper);

/* =========================================================
   建立 PES 表面
========================================================= */

function disposeSurface() {
  if (!surfaceMesh) {
    return;
  }

  pesScene.remove(surfaceMesh);

  surfaceMesh.geometry.dispose();
  surfaceMesh.material.dispose();

  surfaceMesh = null;
}

function createPotentialSurface() {
  disposeSurface();

  const resolution = 100;

  const positions = [];
  const colors = [];
  const indices = [];

  const temporaryColor =
    new THREE.Color();

  for (
    let row = 0;
    row < resolution;
    row += 1
  ) {
    const rBC = mix(
      bondMinimum,
      bondMaximum,
      row / (resolution - 1)
    );

    for (
      let column = 0;
      column < resolution;
      column += 1
    ) {
      const rAB = mix(
        bondMinimum,
        bondMaximum,
        column / (resolution - 1)
      );

      const energy = potentialEnergy(
        rAB,
        rBC
      );

      const point = coordinateToWorld(
        rAB,
        rBC
      );

      positions.push(
        point.x,
        point.y,
        point.z
      );

      const relativeEnergy =
        energy - energyMinimum;

      /*
        高度與顏色使用相同能量上限。
      */
      const normalizedEnergy = clamp(
        relativeEnergy / 6.8,
        0,
        1
      );

      /*
        低能量：紫藍
        中能量：青綠
        高能量：黃綠
      */
      const hue =
        0.72 -
        normalizedEnergy * 0.59;

      const lightness =
        0.38 +
        normalizedEnergy * 0.20;

      temporaryColor.setHSL(
        hue,
        0.80,
        lightness
      );

      colors.push(
        temporaryColor.r,
        temporaryColor.g,
        temporaryColor.b
      );
    }
  }

  for (
    let row = 0;
    row < resolution - 1;
    row += 1
  ) {
    for (
      let column = 0;
      column < resolution - 1;
      column += 1
    ) {
      const a =
        row * resolution + column;

      const b = a + 1;
      const c = a + resolution;
      const d = c + 1;

      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geometry =
    new THREE.BufferGeometry();

  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      positions,
      3
    )
  );

  geometry.setAttribute(
    "color",
    new THREE.Float32BufferAttribute(
      colors,
      3
    )
  );

  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  const material =
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.88,
      roughness: 0.58,
      metalness: 0.04,
      wireframe:
        wireframeCheckbox.checked
    });

  surfaceMesh = new THREE.Mesh(
    geometry,
    material
  );

  pesScene.add(surfaceMesh);
}

/* =========================================================
   PES 軌跡線
========================================================= */

function disposeLine(line) {
  if (!line) {
    return;
  }

  pesScene.remove(line);
  line.geometry.dispose();
  line.material.dispose();
}

function createLine(
  points,
  color,
  opacity
) {
  const geometry =
    new THREE.BufferGeometry()
      .setFromPoints(points);

  const material =
    new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity
    });

  return new THREE.Line(
    geometry,
    material
  );
}

function createTrajectoryLines() {
  disposeLine(completeTrajectoryLine);
  disposeLine(passedTrajectoryLine);

  const points = [];

  for (
    let index = 0;
    index < trajectoryPointCount;
    index += 1
  ) {
    const progress =
      index /
      (trajectoryPointCount - 1);

    const state = getTrajectory(
      selectedMode,
      progress
    );

    points.push(
      coordinateToWorld(
        state.rAB,
        state.rBC,
        0.12
      )
    );
  }

  /*
    黃色：完整反應軌跡。
  */
  completeTrajectoryLine = createLine(
    points,
    0xffd45a,
    traceCheckbox.checked
      ? 0.52
      : 0
  );

  /*
    白色：目前已通過的軌跡。
  */
  passedTrajectoryLine = createLine(
    points,
    0xffffff,
    1
  );

  passedTrajectoryLine.geometry.setDrawRange(
    0,
    1
  );

  pesScene.add(completeTrajectoryLine);
  pesScene.add(passedTrajectoryLine);
}

/* =========================================================
   PES 目前狀態點
========================================================= */

function createCurrentStateMarker() {
  const geometry =
    new THREE.SphereGeometry(
      0.13,
      24,
      24
    );

  const material =
    new THREE.MeshStandardMaterial({
      color: 0xff405f,
      emissive: 0xff173e,
      emissiveIntensity: 2.4
    });

  currentStateMarker =
    new THREE.Mesh(
      geometry,
      material
    );

  const markerLight =
    new THREE.PointLight(
      0xff3358,
      2.4,
      3.5
    );

  currentStateMarker.add(markerLight);

  pesScene.add(currentStateMarker);
}

/* =========================================================
   分子動畫場景

   此區維持原本顯示方式。
========================================================= */

const moleculeScene =
  new THREE.Scene();

moleculeScene.background =
  new THREE.Color(0x050d16);

const moleculeCamera =
  new THREE.PerspectiveCamera(
    38,
    1,
    0.1,
    100
  );

moleculeCamera.position.set(
  0,
  3.8,
  10.5
);

moleculeCamera.lookAt(0, 0, 0);

const moleculeRenderer =
  new THREE.WebGLRenderer({
    antialias: true,
    alpha: false
  });

moleculeRenderer.setPixelRatio(
  Math.min(
    window.devicePixelRatio,
    2
  )
);

moleculeRenderer.outputColorSpace =
  THREE.SRGBColorSpace;

moleculeContainer.appendChild(
  moleculeRenderer.domElement
);

moleculeScene.add(
  new THREE.HemisphereLight(
    0xdff5ff,
    0x18263a,
    2.4
  )
);

const moleculeMainLight =
  new THREE.DirectionalLight(
    0xffffff,
    3
  );

moleculeMainLight.position.set(1, 6, 7);
moleculeScene.add(moleculeMainLight);

const moleculeFillLight =
  new THREE.PointLight(
    0x4c8dff,
    3,
    20
  );

moleculeFillLight.position.set(-5, 2, 4);
moleculeScene.add(moleculeFillLight);

/* =========================================================
   原子與化學鍵
========================================================= */

function createAtom(
  radius,
  color,
  emissive
) {
  const geometry =
    new THREE.SphereGeometry(
      radius,
      40,
      40
    );

  const material =
    new THREE.MeshStandardMaterial({
      color,
      emissive,
      emissiveIntensity: 0.35,
      roughness: 0.28,
      metalness: 0.07
    });

  return new THREE.Mesh(
    geometry,
    material
  );
}

const atomA = createAtom(
  0.48,
  0xff506b,
  0x4b0712
);

const atomB = createAtom(
  0.42,
  0xf1f7ff,
  0x172433
);

const atomC = createAtom(
  0.50,
  0x43b8ff,
  0x052d52
);

moleculeScene.add(
  atomA,
  atomB,
  atomC
);

function createBond(color) {
  const geometry =
    new THREE.CylinderGeometry(
      0.09,
      0.09,
      1,
      20
    );

  const material =
    new THREE.MeshStandardMaterial({
      color,
      transparent: true,
      opacity: 1,
      roughness: 0.3
    });

  const bond =
    new THREE.Mesh(
      geometry,
      material
    );

  moleculeScene.add(bond);

  return bond;
}

const bondAB = createBond(0xffa5b2);
const bondBC = createBond(0x7ed0ff);

function updateBond(
  bond,
  startPosition,
  endPosition,
  visibility
) {
  const midpoint = startPosition
    .clone()
    .add(endPosition)
    .multiplyScalar(0.5);

  const direction = endPosition
    .clone()
    .sub(startPosition);

  const length = direction.length();

  bond.position.copy(midpoint);
  bond.scale.set(1, length, 1);

  bond.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    direction.clone().normalize()
  );

  bond.material.opacity = clamp(
    visibility,
    0,
    1
  );

  bond.visible = visibility > 0.025;
}

/* =========================================================
   更新分子動畫
========================================================= */

function updateMolecule(
  rAB,
  rBC,
  progress
) {
  const displayScale = 1.38;

  const rawA = -rAB * displayScale;
  const rawB = 0;
  const rawC = rBC * displayScale;

  const center =
    (rawA + rawC) / 2;

  const bending =
    0.18 *
    Math.sin(Math.PI * progress) *
    Math.sin(
      4 * Math.PI * progress
    );

  atomA.position.set(
    rawA - center,
    -bending,
    0
  );

  atomB.position.set(
    rawB - center,
    bending,
    0.1
  );

  atomC.position.set(
    rawC - center,
    -bending,
    0
  );

  const abVisibility =
    1 -
    smoothStep(
      (rAB - 1.60) / 0.70
    );

  const bcVisibility =
    1 -
    smoothStep(
      (rBC - 1.60) / 0.70
    );

  updateBond(
    bondAB,
    atomA.position,
    atomB.position,
    abVisibility
  );

  updateBond(
    bondBC,
    atomB.position,
    atomC.position,
    bcVisibility
  );
}

/* =========================================================
   資料顯示
========================================================= */

function setBondStatus(element, distance) {
  element.className = "";

  if (distance < 1.45) {
    element.textContent = "已形成";
    element.classList.add("bond-formed");
    return;
  }

  if (distance < 2.15) {
    element.textContent = "拉伸／形成中";
    element.classList.add("bond-stretched");
    return;
  }

  element.textContent = "未形成／已斷裂";
  element.classList.add("bond-broken");
}

function getPhaseText(mode, progress) {
  if (mode === "a" || mode === "b") {
    if (progress < 0.30) {
      return mode === "b"
        ? "沿反應谷振動接近"
        : "C 接近 B";
    }

    if (progress < 0.58) {
      return "通過鞍點區";
    }

    if (progress < 0.78) {
      return "AB 斷裂、BC 形成";
    }

    return mode === "b"
      ? "生成物振動分離"
      : "生成物分離";
  }

  if (progress < 0.30) {
    return "C 接近 AB";
  }

  if (progress < 0.65) {
    return mode === "d"
      ? "碰撞並激發 AB 振動"
      : "非反應性碰撞";
  }

  return mode === "d"
    ? "AB 振動，C 離開"
    : "返回反應物通道";
}

function updateDataDisplay(
  state,
  progress
) {
  const energy = potentialEnergy(
    state.rAB,
    state.rBC
  );

  const relativeEnergy =
    energy - energyMinimum;

  modeDisplay.textContent =
    `(${selectedMode})`;

  rabDisplay.textContent =
    `${state.rAB.toFixed(2)} Å`;

  rbcDisplay.textContent =
    `${state.rBC.toFixed(2)} Å`;

  energyDisplay.textContent =
    relativeEnergy.toFixed(3);

  progressValue.textContent =
    `${Math.round(progress * 100)}%`;

  progressBar.style.width =
    `${progress * 100}%`;

  if (phaseLabel) {
    phaseLabel.textContent =
      getPhaseText(
        selectedMode,
        progress
      );
  }

  setBondStatus(
    abStatus,
    state.rAB
  );

  setBondStatus(
    bcStatus,
    state.rBC
  );
}

/* =========================================================
   選擇軌跡
========================================================= */

function selectTrajectory(mode) {
  selectedMode = mode;
  animationTime = 0;
  isPlaying = true;

  playButton.textContent = "暫停";

  trajectoryButtons.forEach(
    (button) => {
      button.classList.toggle(
        "active",
        button.dataset.mode === mode
      );
    }
  );

  const reactive =
    mode === "a" ||
    mode === "b";

  reactionBadge.textContent =
    reactive
      ? "反應性碰撞"
      : "非反應性碰撞";

  reactionBadge.className =
    reactive
      ? "status-badge reactive"
      : "status-badge non-reactive";

  trajectoryDescription.textContent =
    trajectoryDescriptions[mode];

  createTrajectoryLines();
}

/* =========================================================
   控制事件
========================================================= */

trajectoryButtons.forEach(
  (button) => {
    button.addEventListener(
      "click",
      () => {
        selectTrajectory(
          button.dataset.mode
        );
      }
    );
  }
);

playButton.addEventListener(
  "click",
  () => {
    isPlaying = !isPlaying;

    playButton.textContent =
      isPlaying
        ? "暫停"
        : "播放";
  }
);

resetButton.addEventListener(
  "click",
  () => {
    animationTime = 0;
    isPlaying = true;

    playButton.textContent = "暫停";
  }
);

speedSlider.addEventListener(
  "input",
  () => {
    animationSpeed = Number(
      speedSlider.value
    );

    speedValue.textContent =
      `${animationSpeed.toFixed(2)}×`;
  }
);

heightSlider.addEventListener(
  "input",
  () => {
    heightScale = Number(
      heightSlider.value
    );

    heightValue.textContent =
      `${heightScale.toFixed(2)}×`;

    createPotentialSurface();
    createTrajectoryLines();
  }
);

wireframeCheckbox.addEventListener(
  "change",
  () => {
    if (surfaceMesh) {
      surfaceMesh.material.wireframe =
        wireframeCheckbox.checked;

      surfaceMesh.material.needsUpdate =
        true;
    }
  }
);

autoRotateCheckbox.addEventListener(
  "change",
  () => {
    pesControls.autoRotate =
      autoRotateCheckbox.checked;

    pesControls.autoRotateSpeed =
      1.1;
  }
);

traceCheckbox.addEventListener(
  "change",
  () => {
    if (completeTrajectoryLine) {
      completeTrajectoryLine
        .material
        .opacity =
          traceCheckbox.checked
            ? 0.52
            : 0;
    }
  }
);

/* =========================================================
   自適應畫布
========================================================= */

function resizeRenderer(
  renderer,
  camera,
  container
) {
  const width = Math.max(
    container.clientWidth,
    1
  );

  const height = Math.max(
    container.clientHeight,
    1
  );

  const pixelRatio =
    renderer.getPixelRatio();

  const targetWidth = Math.floor(
    width * pixelRatio
  );

  const targetHeight = Math.floor(
    height * pixelRatio
  );

  const canvas = renderer.domElement;

  if (
    canvas.width !== targetWidth ||
    canvas.height !== targetHeight
  ) {
    renderer.setSize(
      width,
      height,
      false
    );

    camera.aspect =
      width / height;

    camera.updateProjectionMatrix();
  }
}

/* =========================================================
   動畫迴圈
========================================================= */

function animate() {
  const deltaTime = Math.min(
    clock.getDelta(),
    0.05
  );

  if (isPlaying) {
    animationTime +=
      deltaTime *
      animationSpeed;
  }

  const progress =
    (
      animationTime %
      animationDuration
    ) /
    animationDuration;

  const state = getTrajectory(
    selectedMode,
    progress
  );

  currentStateMarker.position.copy(
    coordinateToWorld(
      state.rAB,
      state.rBC,
      0.18
    )
  );

  const pulse =
    1 +
    0.16 *
    Math.sin(
      performance.now() *
      0.006
    );

  currentStateMarker.scale.setScalar(
    pulse
  );

  const passedPointCount = Math.max(
    1,
    Math.floor(
      progress *
      trajectoryPointCount
    )
  );

  if (passedTrajectoryLine) {
    passedTrajectoryLine
      .geometry
      .setDrawRange(
        0,
        passedPointCount
      );
  }

  updateMolecule(
    state.rAB,
    state.rBC,
    progress
  );

  updateDataDisplay(
    state,
    progress
  );

  resizeRenderer(
    pesRenderer,
    pesCamera,
    pesContainer
  );

  resizeRenderer(
    moleculeRenderer,
    moleculeCamera,
    moleculeContainer
  );

  pesControls.update();

  pesRenderer.render(
    pesScene,
    pesCamera
  );

  moleculeRenderer.render(
    moleculeScene,
    moleculeCamera
  );

  requestAnimationFrame(animate);
}

/* =========================================================
   初始化
========================================================= */

calculateEnergyRange();
createPotentialSurface();
createCurrentStateMarker();
selectTrajectory("a");
animate();
