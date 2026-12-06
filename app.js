import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

/* =========================================================
   DOM 元件
========================================================= */

const pesContainer = document.querySelector("#pesContainer");
const moleculeContainer = document.querySelector("#moleculeContainer");

const playButton = document.querySelector("#playButton");
const resetButton = document.querySelector("#resetButton");

const progressSlider = document.querySelector("#progressSlider");
const speedSlider = document.querySelector("#speedSlider");
const heightSlider = document.querySelector("#heightSlider");

const sliderProgressValue = document.querySelector(
  "#sliderProgressValue"
);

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
let isDraggingProgress = false;

let animationTime = 0;
let animationSpeed = 1;
let heightScale = 1;

const animationDuration = 8;
const trajectoryPointCount = 320;

const clock = new THREE.Clock();

/* =========================================================
   數學工具
========================================================= */

function clamp(value, minimum, maximum) {
  return Math.min(Math.max(value, minimum), maximum);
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
  return Math.exp(
    -((value - center) ** 2) / width
  );
}

function mix(start, end, fraction) {
  return start + (end - start) * fraction;
}

/* =========================================================
   教學用定性 PES

   這個模型是：
   V = V(R_AB, R_BC)

   兩個水平座標：
   R_AB：AB 鍵長
   R_BC：BC 鍵長

   垂直座標：
   模型相對位能

   這不是特定分子的量子化學 PES。
========================================================= */

const bondMinimum = 0.72;
const bondMaximum = 3.85;
const bondCenter = (bondMinimum + bondMaximum) / 2;

const horizontalScale = 2.5;

let energyMinimum = Infinity;
let energyMaximum = -Infinity;

/*
  Morse 位能：

  V(r) = D_e [1 - exp(-a(r-r_e))]^2 - D_e
*/

function morsePotential(
  distance,
  depth = 3.2,
  alpha = 2.25,
  equilibriumDistance = 1.05
) {
  const exponential = Math.exp(
    -alpha * (distance - equilibriumDistance)
  );

  return (
    depth * (1 - exponential) ** 2 -
    depth
  );
}

/*
  短程排斥項。
*/

function shortRangeRepulsion(
  distance,
  strength = 2.5,
  alpha = 2.1
) {
  return strength * Math.exp(
    -alpha * (distance - 0.72)
  );
}

/*
  建立兩個 diabatic 通道：

  反應物通道：
  AB 成鍵，C 與 B 相距較遠。

  生成物通道：
  BC 成鍵，A 與 B 相距較遠。

  兩個通道透過耦合形成平滑的較低絕熱 PES。
*/

function potentialEnergy(rAB, rBC) {
  const reactantChannel =
    morsePotential(rAB) +
    shortRangeRepulsion(rBC, 2.15, 1.75);

  const productChannel =
    morsePotential(rBC) +
    shortRangeRepulsion(rAB, 2.15, 1.75);

  /*
    中央耦合區位於兩個鍵都部分形成的位置。
  */
  const coupling =
    0.72 *
    gaussian(rAB, 1.68, 0.44) *
    gaussian(rBC, 1.68, 0.44);

  const channelDifference =
    reactantChannel - productChannel;

  /*
    二態耦合矩陣的較低本徵值。
  */
  const lowerAdiabaticSurface =
    0.5 *
    (
      reactantChannel +
      productChannel -
      Math.sqrt(
        channelDifference ** 2 +
        4 * coupling ** 2
      )
    );

  /*
    中央區域加入有限反應能障。
  */
  const transitionBarrier =
    0.92 *
    gaussian(rAB, 1.68, 0.25) *
    gaussian(rBC, 1.68, 0.25);

  /*
    防止 R_AB 與 R_BC 同時過短。
  */
  const threeBodyRepulsion =
    2.2 *
    Math.exp(
      -2.15 * (rAB + rBC - 1.48)
    );

  /*
    對稱交換反應的微小谷底修正。
  */
  const valleyCorrection =
    -0.18 *
    gaussian(rAB + rBC, 3.35, 0.48);

  return (
    lowerAdiabaticSurface +
    transitionBarrier +
    threeBodyRepulsion +
    valleyCorrection
  );
}

/* =========================================================
   計算能量範圍
========================================================= */

function calculateEnergyRange() {
  energyMinimum = Infinity;
  energyMaximum = -Infinity;

  const sampleCount = 90;

  for (let row = 0; row < sampleCount; row += 1) {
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

      const energy = potentialEnergy(rAB, rBC);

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
  3D 顯示高度。

  使用線性相對能量，再限制極高排斥區，
  避免高能量牆完全遮住反應谷。
*/

function energyToHeight(energy) {
  const relativeEnergy = energy - energyMinimum;

  const displayEnergy = Math.min(
    relativeEnergy,
    7.5
  );

  return displayEnergy * 0.72 * heightScale;
}

function coordinateToWorld(
  rAB,
  rBC,
  extraHeight = 0
) {
  const x =
    (rAB - bondCenter) * horizontalScale;

  const z =
    (rBC - bondCenter) * horizontalScale;

  const y =
    energyToHeight(
      potentialEnergy(rAB, rBC)
    ) +
    extraHeight;

  return new THREE.Vector3(x, y, z);
}

/* =========================================================
   反應軌跡

   (a)：
   C 先靠近 B；
   接近過渡區時 AB 才開始明顯伸長；
   通過過渡區後 A 離開、BC 成鍵。

   (b)：
   反應物通道主要是 AB 振動；
   生成物通道主要是 BC 振動。
========================================================= */

const trajectoryDescriptions = {
  a:
    "直接反應：C 先接近 B，接近過渡區時 AB 才明顯伸長；通過過渡區後，AB 斷裂並形成 BC。",

  b:
    "振動反應：進入反應區前以 AB 鍵振動為主；通過過渡區後，生成物 BC 鍵持續振動。",

  c:
    "非反應性彈回：C 接近 B 後被反應谷入口彈回，AB 只有小幅振動，沒有永久斷裂。",

  d:
    "振動激發但未反應：碰撞能量部分轉移到 AB 振動，但系統最後仍返回 AB + C。"
};

/*
  基礎反應路徑分成三段，避免使用單一直線：

  1. 反應物入口：主要縮短 R_BC。
  2. 過渡區：R_AB 增加、R_BC 減少。
  3. 生成物出口：主要增加 R_AB。
*/

function reactiveBasePath(progress) {
  const t = clamp(progress, 0, 1);

  const reactant = {
    rAB: 1.05,
    rBC: 3.55
  };

  const entrance = {
    rAB: 1.14,
    rBC: 2.05
  };

  const transition = {
    rAB: 1.68,
    rBC: 1.68
  };

  const exit = {
    rAB: 2.10,
    rBC: 1.14
  };

  const product = {
    rAB: 3.55,
    rBC: 1.05
  };

  /*
    第一段：C 接近 B。
  */
  if (t < 0.30) {
    const local = smootherStep(t / 0.30);

    return {
      rAB: mix(
        reactant.rAB,
        entrance.rAB,
        local
      ),

      rBC: mix(
        reactant.rBC,
        entrance.rBC,
        local
      )
    };
  }

  /*
    第二段：穿越過渡區。
  */
  if (t < 0.55) {
    const local = smootherStep(
      (t - 0.30) / 0.25
    );

    return {
      rAB: mix(
        entrance.rAB,
        transition.rAB,
        local
      ),

      rBC: mix(
        entrance.rBC,
        transition.rBC,
        local
      )
    };
  }

  /*
    第三段前半：BC 快速形成。
  */
  if (t < 0.75) {
    const local = smootherStep(
      (t - 0.55) / 0.20
    );

    return {
      rAB: mix(
        transition.rAB,
        exit.rAB,
        local
      ),

      rBC: mix(
        transition.rBC,
        exit.rBC,
        local
      )
    };
  }

  /*
    第三段後半：A 遠離 BC。
  */
  const local = smootherStep(
    (t - 0.75) / 0.25
  );

  return {
    rAB: mix(
      exit.rAB,
      product.rAB,
      local
    ),

    rBC: mix(
      exit.rBC,
      product.rBC,
      local
    )
  };
}

function getTrajectory(mode, progress) {
  const t = clamp(progress, 0, 1);

  /*
    (a) 直接反應。
  */
  if (mode === "a") {
    return reactiveBasePath(t);
  }

  /*
    (b) 振動反應。

    在反應物入口：
    振動加在 R_AB。

    在生成物出口：
    振動加在 R_BC。

    過渡區附近降低振幅。
  */
  if (mode === "b") {
    const base = reactiveBasePath(t);

    const reactantWeight =
      1 -
      smootherStep(
        clamp(
          (t - 0.27) / 0.20,
          0,
          1
        )
      );

    const productWeight =
      smootherStep(
        clamp(
          (t - 0.62) / 0.18,
          0,
          1
        )
      );

    /*
      動畫端點包絡，避免循環時振動突跳。
    */
    const startEnvelope =
      smootherStep(
        clamp(t / 0.06, 0, 1)
      );

    const endEnvelope =
      smootherStep(
        clamp((1 - t) / 0.06, 0, 1)
      );

    const envelope =
      startEnvelope * endEnvelope;

    const incomingABVibration =
      0.145 *
      reactantWeight *
      envelope *
      Math.sin(14 * Math.PI * t);

    const outgoingBCVibration =
      0.145 *
      productWeight *
      envelope *
      Math.sin(
        14 * Math.PI * t + Math.PI / 4
      );

    return {
      rAB: clamp(
        base.rAB + incomingABVibration,
        bondMinimum,
        bondMaximum
      ),

      rBC: clamp(
        base.rBC + outgoingBCVibration,
        bondMinimum,
        bondMaximum
      )
    };
  }

  /*
    (c) 非反應性彈回。

    R_BC 先減少再增加；
    R_AB 維持接近平衡鍵長。
  */
  if (mode === "c") {
    const collisionEnvelope =
      Math.sin(Math.PI * t) ** 2;

    const abResponse =
      0.04 *
      Math.sin(8 * Math.PI * t) *
      Math.sin(Math.PI * t);

    return {
      rAB: 1.05 + abResponse,

      rBC:
        3.55 -
        1.47 * collisionEnvelope
    };
  }

  /*
    (d) 振動激發但未反應。

    C 接近後離開；
    碰撞後 AB 振動增強。
  */
  const collisionEnvelope =
    Math.sin(Math.PI * t) ** 2;

  const vibrationActivation =
    smootherStep(
      clamp(
        (t - 0.30) / 0.18,
        0,
        1
      )
    );

  const endEnvelope =
    smootherStep(
      clamp(
        (1 - t) / 0.05,
        0,
        1
      )
    );

  const abVibration =
    0.21 *
    vibrationActivation *
    endEnvelope *
    Math.sin(14 * Math.PI * t);

  return {
    rAB: 1.05 + abVibration,

    rBC:
      3.55 -
      1.55 * collisionEnvelope
  };
}

/* =========================================================
   PES 3D 場景
========================================================= */

const pesScene = new THREE.Scene();

pesScene.background = new THREE.Color(0x040a12);

pesScene.fog = new THREE.Fog(
  0x040a12,
  18,
  36
);

const pesCamera = new THREE.PerspectiveCamera(
  42,
  1,
  0.1,
  100
);

const defaultCameraPosition = new THREE.Vector3(
  10.5,
  8.5,
  12.5
);

const defaultControlTarget = new THREE.Vector3(
  0,
  1.8,
  0
);

pesCamera.position.copy(defaultCameraPosition);

const pesRenderer = new THREE.WebGLRenderer({
  antialias: true,
  alpha: false
});

pesRenderer.setPixelRatio(
  Math.min(window.devicePixelRatio, 2)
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

pesControls.target.copy(defaultControlTarget);

pesControls.minDistance = 6;
pesControls.maxDistance = 32;

pesScene.add(
  new THREE.HemisphereLight(
    0xc5edff,
    0x17243a,
    2.2
  )
);

const pesMainLight = new THREE.DirectionalLight(
  0xffffff,
  2.6
);

pesMainLight.position.set(8, 14, 7);
pesScene.add(pesMainLight);

const pesFillLight = new THREE.DirectionalLight(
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

const axesHelper = new THREE.AxesHelper(5.1);

axesHelper.position.set(
  -4.5,
  0,
  -4.5
);

pesScene.add(axesHelper);

/* =========================================================
   PES 物件
========================================================= */

let surfaceMesh = null;
let completeTrajectoryLine = null;
let passedTrajectoryLine = null;
let currentStateMarker = null;

/* =========================================================
   建立 PES 網格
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

  const resolution = 90;

  const positions = [];
  const colors = [];
  const indices = [];

  const temporaryColor = new THREE.Color();

  for (let row = 0; row < resolution; row += 1) {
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

      const energy = potentialEnergy(rAB, rBC);
      const point = coordinateToWorld(rAB, rBC);

      positions.push(
        point.x,
        point.y,
        point.z
      );

      const relativeEnergy =
        energy - energyMinimum;

      /*
        顏色也依相對能量決定。
        顯示範圍限制在 0–7.5 模型能量單位。
      */
      const normalizedEnergy = clamp(
        relativeEnergy / 7.5,
        0,
        1
      );

      /*
        低能量：紫藍
        中能量：青綠
        高能量：黃橙
      */
      const hue =
        0.72 - normalizedEnergy * 0.60;

      const lightness =
        0.38 + normalizedEnergy * 0.20;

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

  const geometry = new THREE.BufferGeometry();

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

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.88,
    roughness: 0.58,
    metalness: 0.04,
    wireframe: wireframeCheckbox.checked
  });

  surfaceMesh = new THREE.Mesh(
    geometry,
    material
  );

  pesScene.add(surfaceMesh);
}

/* =========================================================
   建立反應軌跡線
========================================================= */

function disposeLine(line) {
  if (!line) {
    return;
  }

  pesScene.remove(line);
  line.geometry.dispose();
  line.material.dispose();
}

function createLine(points, color, opacity) {
  const geometry =
    new THREE.BufferGeometry().setFromPoints(
      points
    );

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
      index / (trajectoryPointCount - 1);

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

  completeTrajectoryLine = createLine(
    points,
    0xffd45a,
    traceCheckbox.checked ? 0.52 : 0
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
   PES 上的目前狀態標記
========================================================= */

function createCurrentStateMarker() {
  const geometry = new THREE.SphereGeometry(
    0.13,
    24,
    24
  );

  const material = new THREE.MeshStandardMaterial({
    color: 0xff405f,
    emissive: 0xff173e,
    emissiveIntensity: 2.4
  });

  currentStateMarker = new THREE.Mesh(
    geometry,
    material
  );

  const markerLight = new THREE.PointLight(
    0xff3358,
    2.4,
    3.5
  );

  currentStateMarker.add(markerLight);
  pesScene.add(currentStateMarker);
}

/* =========================================================
   分子動畫場景
========================================================= */

const moleculeScene = new THREE.Scene();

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
  3.5,
  11.5
);

moleculeCamera.lookAt(0, 0, 0);

const moleculeRenderer =
  new THREE.WebGLRenderer({
    antialias: true,
    alpha: false
  });

moleculeRenderer.setPixelRatio(
  Math.min(window.devicePixelRatio, 2)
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
   建立原子
========================================================= */

function createAtom(
  radius,
  color,
  emissive
) {
  const geometry = new THREE.SphereGeometry(
    radius,
    36,
    36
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

moleculeScene.add(atomA, atomB, atomC);

/* =========================================================
   原子標籤
========================================================= */

function createTextSprite(text, color) {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");

  canvas.width = 128;
  canvas.height = 128;

  context.clearRect(
    0,
    0,
    canvas.width,
    canvas.height
  );

  context.font = "bold 72px sans-serif";
  context.textAlign = "center";
  context.textBaseline = "middle";

  context.lineWidth = 10;
  context.strokeStyle = "rgba(0, 0, 0, 0.75)";
  context.strokeText(text, 64, 64);

  context.fillStyle = color;
  context.fillText(text, 64, 64);

  const texture = new THREE.CanvasTexture(canvas);

  texture.colorSpace = THREE.SRGBColorSpace;

  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false
  });

  const sprite = new THREE.Sprite(material);

  sprite.scale.set(0.55, 0.55, 0.55);

  moleculeScene.add(sprite);

  return sprite;
}

const atomALabel = createTextSprite("A", "#ffffff");
const atomBLabel = createTextSprite("B", "#07111f");
const atomCLabel = createTextSprite("C", "#ffffff");

/* =========================================================
   建立化學鍵
========================================================= */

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

  const bond = new THREE.Mesh(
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
   更新分子運動
========================================================= */

function updateMolecule(
  rAB,
  rBC,
  progress
) {
  /*
    A—B—C 線性排列：

    A 位於 B 左側。
    C 位於 B 右側。

    R_AB 代表 A 與 B 距離。
    R_BC 代表 B 與 C 距離。
  */

  const displayScale = 1.30;

  const rawA = -rAB * displayScale;
  const rawB = 0;
  const rawC = rBC * displayScale;

  /*
    讓三原子組合在畫面中央。
  */
  const center = (rawA + rawC) / 2;

  /*
    小幅彎曲只是視覺效果；
    反應座標仍由 R_AB 與 R_BC 決定。
  */
  const bending =
    0.10 *
    Math.sin(Math.PI * progress) *
    Math.sin(4 * Math.PI * progress);

  atomA.position.set(
    rawA - center,
    -bending,
    0
  );

  atomB.position.set(
    rawB - center,
    bending,
    0.08
  );

  atomC.position.set(
    rawC - center,
    -bending,
    0
  );

  /*
    鍵長越長，鍵逐漸淡出。
  */
  const abVisibility =
    1 -
    smoothStep(
      (rAB - 1.50) / 0.80
    );

  const bcVisibility =
    1 -
    smoothStep(
      (rBC - 1.50) / 0.80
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

  atomALabel.position.copy(atomA.position);
  atomBLabel.position.copy(atomB.position);
  atomCLabel.position.copy(atomC.position);

  atomALabel.position.y += 0.02;
  atomBLabel.position.y += 0.02;
  atomCLabel.position.y += 0.02;

  atomALabel.position.z += 0.52;
  atomBLabel.position.z += 0.47;
  atomCLabel.position.z += 0.54;
}

/* =========================================================
   鍵結狀態
========================================================= */

function setBondStatus(element, distance) {
  element.className = "";

  if (distance < 1.38) {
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

/* =========================================================
   反應階段文字
========================================================= */

function getPhaseText(mode, progress) {
  const reactive =
    mode === "a" || mode === "b";

  if (reactive) {
    if (progress < 0.30) {
      return mode === "b"
        ? "AB 振動，C 接近 B"
        : "C 接近 B";
    }

    if (progress < 0.55) {
      return "進入過渡區";
    }

    if (progress < 0.75) {
      return "AB 斷裂、BC 形成";
    }

    return mode === "b"
      ? "BC 振動，A 離開"
      : "A + BC 分離";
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
    : "返回 AB + C";
}

/* =========================================================
   更新資料
========================================================= */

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

  const progressPercentage =
    Math.round(progress * 100);

  progressValue.textContent =
    `${progressPercentage}%`;

  sliderProgressValue.textContent =
    `${progressPercentage}%`;

  progressBar.style.width =
    `${progress * 100}%`;

  if (!isDraggingProgress) {
    progressSlider.value =
      Math.round(progress * 1000);
  }

  phaseLabel.textContent =
    getPhaseText(
      selectedMode,
      progress
    );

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

  trajectoryButtons.forEach((button) => {
    button.classList.toggle(
      "active",
      button.dataset.mode === mode
    );
  });

  const reactive =
    mode === "a" || mode === "b";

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

  progressSlider.value = 0;
  progressBar.style.width = "0%";

  createTrajectoryLines();
}

/* =========================================================
   控制事件
========================================================= */

trajectoryButtons.forEach((button) => {
  button.addEventListener("click", () => {
    selectTrajectory(button.dataset.mode);
  });
});

playButton.addEventListener("click", () => {
  isPlaying = !isPlaying;

  playButton.textContent =
    isPlaying ? "暫停" : "播放";
});

resetButton.addEventListener("click", () => {
  animationTime = 0;
  isPlaying = true;

  playButton.textContent = "暫停";
  progressSlider.value = 0;
});

progressSlider.addEventListener(
  "pointerdown",
  () => {
    isDraggingProgress = true;
  }
);

progressSlider.addEventListener(
  "pointerup",
  () => {
    isDraggingProgress = false;
  }
);

progressSlider.addEventListener(
  "input",
  () => {
    const progress =
      Number(progressSlider.value) / 1000;

    animationTime =
      progress * animationDuration;

    sliderProgressValue.textContent =
      `${Math.round(progress * 100)}%`;
  }
);

speedSlider.addEventListener("input", () => {
  animationSpeed = Number(
    speedSlider.value
  );

  speedValue.textContent =
    `${animationSpeed.toFixed(2)}×`;
});

heightSlider.addEventListener("input", () => {
  heightScale = Number(
    heightSlider.value
  );

  heightValue.textContent =
    `${heightScale.toFixed(2)}×`;

  createPotentialSurface();
  createTrajectoryLines();
});

wireframeCheckbox.addEventListener(
  "change",
  () => {
    if (surfaceMesh) {
      surfaceMesh.material.wireframe =
        wireframeCheckbox.checked;

      surfaceMesh.material.needsUpdate = true;
    }
  }
);

autoRotateCheckbox.addEventListener(
  "change",
  () => {
    pesControls.autoRotate =
      autoRotateCheckbox.checked;

    pesControls.autoRotateSpeed = 1.1;
  }
);

traceCheckbox.addEventListener(
  "change",
  () => {
    if (completeTrajectoryLine) {
      completeTrajectoryLine.material.opacity =
        traceCheckbox.checked ? 0.52 : 0;
    }
  }
);

/*
  雙擊 PES 重設視角。
*/

pesRenderer.domElement.addEventListener(
  "dblclick",
  () => {
    pesCamera.position.copy(
      defaultCameraPosition
    );

    pesControls.target.copy(
      defaultControlTarget
    );

    pesControls.update();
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

  const pixelRatio = renderer.getPixelRatio();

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

    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
}

/* =========================================================
   主動畫迴圈
========================================================= */

function animate() {
  const deltaTime = Math.min(
    clock.getDelta(),
    0.05
  );

  if (isPlaying && !isDraggingProgress) {
    animationTime +=
      deltaTime * animationSpeed;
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

  /*
    更新 PES 上的紅色狀態點。
  */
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
      performance.now() * 0.006
    );

  currentStateMarker.scale.setScalar(pulse);

  /*
    更新白色已通過軌跡。
  */
  const passedPointCount = Math.max(
    1,
    Math.floor(
      progress *
      trajectoryPointCount
    )
  );

  if (passedTrajectoryLine) {
    passedTrajectoryLine.geometry.setDrawRange(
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
