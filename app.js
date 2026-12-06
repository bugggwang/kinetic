import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

/* =========================================================
   DOM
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
   狀態
========================================================= */

let selectedMode = "a";
let isPlaying = true;

let animationTime = 0;
let animationSpeed = 1;
let heightScale = 1;

const animationDuration = 8;
const trajectoryPointCount = 400;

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

/*
  二次 Bézier 曲線。

  回傳值在 u=0 時等於 start，
  在 u=1 時等於 end。
*/

function quadraticBezier(
  start,
  control,
  end,
  u
) {
  const inverse = 1 - u;

  return (
    inverse * inverse * start +
    2 * inverse * u * control +
    u * u * end
  );
}

/* =========================================================
   PES 座標
========================================================= */

const bondMinimum = 0.75;
const bondMaximum = 3.80;
const bondCenter = (bondMinimum + bondMaximum) / 2;

const horizontalScale = 2.5;

const REACTANT_POINT = Object.freeze({
  rAB: 1.05,
  rBC: 3.50
});

const PRODUCT_POINT = Object.freeze({
  rAB: 3.50,
  rBC: 1.05
});

/*
  自動搜尋後會更新。
*/

let transitionState = {
  rAB: 1.58,
  rBC: 1.58,
  energy: 0
};

let energyMinimum = Infinity;
let energyMaximum = -Infinity;

let surfaceMesh = null;
let completeTrajectoryLine = null;
let passedTrajectoryLine = null;
let currentStateMarker = null;
let transitionStateMarker = null;

/* =========================================================
   教學用定性 PES
========================================================= */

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

function repulsivePotential(
  distance,
  strength = 1.75,
  alpha = 1.55
) {
  return (
    strength *
    Math.exp(
      -alpha * (distance - bondMinimum)
    )
  );
}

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

function potentialEnergy(rAB, rBC) {
  const reactantChannel =
    morsePotential(rAB) +
    repulsivePotential(rBC);

  const productChannel =
    morsePotential(rBC) +
    repulsivePotential(rAB);

  const connectedChannels = softMinimum(
    reactantChannel,
    productChannel,
    3.2
  );

  /*
    對稱交換反應的中央能障。
  */
  const transitionBarrier =
    0.92 *
    gaussian2D(
      rAB,
      rBC,
      1.55,
      1.55,
      0.17,
      0.17
    );

  /*
    反應物谷入口。
  */
  const reactantValley =
    -0.28 *
    gaussian2D(
      rAB,
      rBC,
      1.12,
      2.15,
      0.10,
      0.48
    );

  /*
    生成物谷出口。
  */
  const productValley =
    -0.28 *
    gaussian2D(
      rAB,
      rBC,
      2.15,
      1.12,
      0.48,
      0.10
    );

  /*
    通往山口的兩側谷地。
  */
  const entranceValley =
    -0.34 *
    gaussian2D(
      rAB,
      rBC,
      1.28,
      1.72,
      0.14,
      0.25
    );

  const exitValley =
    -0.34 *
    gaussian2D(
      rAB,
      rBC,
      1.72,
      1.28,
      0.25,
      0.14
    );

  /*
    三體短程排斥。
  */
  const threeBodyRepulsion =
    2.55 *
    Math.exp(
      -2.25 *
      (rAB + rBC - 1.46)
    );

  return (
    connectedChannels +
    transitionBarrier +
    reactantValley +
    productValley +
    entranceValley +
    exitValley +
    threeBodyRepulsion
  );
}

/* =========================================================
   計算能量範圍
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

/* =========================================================
   自動搜尋中央山口

   只搜尋中央反應區，排除兩端谷底。

   評分同時考慮：
   1. 位能不能過高。
   2. 必須接近兩反應座標相等的分界線。
   3. 必須位於中央區，而不是反應物或生成物端。
========================================================= */

function findTransitionState() {
  const searchMinimum = 1.15;
  const searchMaximum = 2.05;
  const samples = 181;

  let bestCandidate = null;
  let bestScore = Infinity;

  for (let i = 0; i < samples; i += 1) {
    const rAB = mix(
      searchMinimum,
      searchMaximum,
      i / (samples - 1)
    );

    for (let j = 0; j < samples; j += 1) {
      const rBC = mix(
        searchMinimum,
        searchMaximum,
        j / (samples - 1)
      );

      /*
        山口應位於反應物與生成物通道的交界附近。
      */
      const diagonalDistance = Math.abs(
        rAB - rBC
      );

      if (diagonalDistance > 0.18) {
        continue;
      }

      const energy = potentialEnergy(
        rAB,
        rBC
      );

      /*
        對過度偏離中央位置的候選點加入懲罰。
      */
      const centerPenalty =
        0.18 *
        (
          (rAB - 1.55) ** 2 +
          (rBC - 1.55) ** 2
        );

      const diagonalPenalty =
        1.6 *
        diagonalDistance ** 2;

      const score =
        energy +
        centerPenalty +
        diagonalPenalty;

      if (score < bestScore) {
        bestScore = score;

        bestCandidate = {
          rAB,
          rBC,
          energy
        };
      }
    }
  }

  if (bestCandidate) {
    transitionState = bestCandidate;
  }

  console.table({
    transitionStateRAB: transitionState.rAB,
    transitionStateRBC: transitionState.rBC,
    transitionStateEnergy: transitionState.energy
  });
}

/* =========================================================
   PES 高度
========================================================= */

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
   修正後的反應路徑

   進度 0.5 時「精確」等於 transitionState。

   不再依賴 Catmull–Rom 的全域曲線參數，
   因此不會出現中央控制點與動畫 50% 錯位。
========================================================= */

function reactiveBasePath(progress) {
  const t = clamp(progress, 0, 1);

  /*
    反應物 → 山口。
  */
  if (t <= 0.5) {
    const u = smootherStep(t / 0.5);

    /*
      控制點決定進入山口前的彎曲方向。
      先沿 R_BC 方向前進，再轉向山口。
    */
    const control = {
      rAB: 1.07,
      rBC: transitionState.rBC + 0.48
    };

    return {
      rAB: quadraticBezier(
        REACTANT_POINT.rAB,
        control.rAB,
        transitionState.rAB,
        u
      ),

      rBC: quadraticBezier(
        REACTANT_POINT.rBC,
        control.rBC,
        transitionState.rBC,
        u
      )
    };
  }

  /*
    山口 → 生成物。
  */
  const u = smootherStep(
    (t - 0.5) / 0.5
  );

  /*
    通過山口後先形成 BC，再讓 A 離開。
  */
  const control = {
    rAB: transitionState.rAB + 0.48,
    rBC: 1.07
  };

  return {
    rAB: quadraticBezier(
      transitionState.rAB,
      control.rAB,
      PRODUCT_POINT.rAB,
      u
    ),

    rBC: quadraticBezier(
      transitionState.rBC,
      control.rBC,
      PRODUCT_POINT.rBC,
      u
    )
  };
}

/*
  用有限差分取得路徑切線，
  再計算 R_AB–R_BC 平面中的法線。
*/

function getReactionPathNormal(progress) {
  const delta = 0.0025;

  const previous = reactiveBasePath(
    clamp(progress - delta, 0, 1)
  );

  const next = reactiveBasePath(
    clamp(progress + delta, 0, 1)
  );

  const tangentAB =
    next.rAB - previous.rAB;

  const tangentBC =
    next.rBC - previous.rBC;

  const length = Math.hypot(
    tangentAB,
    tangentBC
  );

  if (length < 1e-10) {
    return {
      rAB: 0,
      rBC: 0
    };
  }

  return {
    rAB: -tangentBC / length,
    rBC: tangentAB / length
  };
}

/* =========================================================
   軌跡
========================================================= */

const trajectoryDescriptions = {
  a:
    "直接反應：系統沿反應物谷進入中央最低山口，通過過渡區後，AB 斷裂並形成 BC。",

  b:
    "振動反應：系統在反應谷中振動，但平均路徑仍精確通過中央最低山口。",

  c:
    "C 接近 AB 後被彈回。AB 只有小幅振動，沒有完全斷裂。",

  d:
    "碰撞能量進入 AB 振動模式，但不足以使系統進入生成物通道。"
};

function getTrajectory(mode, progress) {
  const t = clamp(progress, 0, 1);

  /*
    (a) 精確通過自動搜尋的山口。
  */
  if (mode === "a") {
    return reactiveBasePath(t);
  }

  /*
    (b) 平均路徑同樣通過山口。

    山口附近讓振幅降到零，因此 t=0.5 時
    仍精確等於 transitionState。
  */
  if (mode === "b") {
    const base = reactiveBasePath(t);
    const normal = getReactionPathNormal(t);

    /*
      t=0.5 時為零；
      離開過渡區後恢復振幅。
    */
    const transitionDistance =
      Math.abs(t - 0.5);

    const saddleSuppression =
      smoothStep(
        clamp(
          transitionDistance / 0.16,
          0,
          1
        )
      );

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

    const vibration =
      0.15 *
      saddleSuppression *
      startEnvelope *
      endEnvelope *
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
    (c) 維持原本行為。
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
    (d) 維持原本行為。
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
   建立 PES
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

      const normalizedEnergy = clamp(
        relativeEnergy / 6.8,
        0,
        1
      );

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
   軌跡線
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
        0.14
      )
    );
  }

  completeTrajectoryLine = createLine(
    points,
    0xffd45a,
    traceCheckbox.checked
      ? 0.60
      : 0
  );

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
   目前狀態與鞍點標記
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

/*
  橘色小球顯示程式實際找到的山口。

  確認軌跡必須穿過這個橘色標記。
*/

function createTransitionStateMarker() {
  if (transitionStateMarker) {
    pesScene.remove(
      transitionStateMarker
    );

    transitionStateMarker
      .geometry
      .dispose();

    transitionStateMarker
      .material
      .dispose();
  }

  const geometry =
    new THREE.SphereGeometry(
      0.095,
      20,
      20
    );

  const material =
    new THREE.MeshStandardMaterial({
      color: 0xff9f43,
      emissive: 0xff6500,
      emissiveIntensity: 2.2
    });

  transitionStateMarker =
    new THREE.Mesh(
      geometry,
      material
    );

  transitionStateMarker.position.copy(
    coordinateToWorld(
      transitionState.rAB,
      transitionState.rBC,
      0.22
    )
  );

  pesScene.add(
    transitionStateMarker
  );
}

/* =========================================================
   分子動畫場景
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

function setBondStatus(
  element,
  distance
) {
  element.className = "";

  if (distance < 1.45) {
    element.textContent = "已形成";

    element.classList.add(
      "bond-formed"
    );

    return;
  }

  if (distance < 2.15) {
    element.textContent =
      "拉伸／形成中";

    element.classList.add(
      "bond-stretched"
    );

    return;
  }

  element.textContent =
    "未形成／已斷裂";

  element.classList.add(
    "bond-broken"
  );
}

function getPhaseText(
  mode,
  progress
) {
  if (
    mode === "a" ||
    mode === "b"
  ) {
    if (progress < 0.35) {
      return mode === "b"
        ? "沿反應谷振動接近"
        : "沿反應物谷接近";
    }

    if (progress < 0.60) {
      return "通過中央山口";
    }

    if (progress < 0.80) {
      return "AB 斷裂、BC 形成";
    }

    return "生成物分離";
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
   模式與控制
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
    createTransitionStateMarker();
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
            ? 0.60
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

  const targetWidth =
    Math.floor(
      width * pixelRatio
    );

  const targetHeight =
    Math.floor(
      height * pixelRatio
    );

  const canvas =
    renderer.domElement;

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
   動畫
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

/*
  必須先找到山口，再建立軌跡。
*/

findTransitionState();

createPotentialSurface();
createCurrentStateMarker();
createTransitionStateMarker();

selectTrajectory("a");
animate();
