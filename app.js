import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

/* =========================================================
   DOM 元件
========================================================= */

const pesContainer = document.querySelector("#pesContainer");
const moleculeContainer = document.querySelector(
  "#moleculeContainer"
);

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

const abStatus = document.querySelector("#abStatus");
const bcStatus = document.querySelector("#bcStatus");

const reactionBadge = document.querySelector("#reactionBadge");
const phaseLabel = document.querySelector("#phaseLabel");

const trajectoryDescription = document.querySelector(
  "#trajectoryDescription"
);

const progressValue = document.querySelector("#progressValue");
const progressBar = document.querySelector("#progressBar");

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
const clock = new THREE.Clock();

/* =========================================================
   位能面參數
========================================================= */

const bondMinimum = 0.75;
const bondMaximum = 3.8;
const bondCenter = (bondMinimum + bondMaximum) / 2;

const horizontalScale = 2.5;
const trajectoryPointCount = 240;

let energyMinimum = Infinity;
let energyMaximum = -Infinity;

let surfaceMesh;
let completeTrajectoryLine;
let passedTrajectoryLine;
let currentStateMarker;

/* =========================================================
   基本數學函式
========================================================= */

function clamp(value, minimum, maximum) {
  return Math.min(Math.max(value, minimum), maximum);
}

function smoothStep(value) {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
}

function gaussian(value, center, width) {
  return Math.exp(
    -((value - center) ** 2) / width
  );
}

/* =========================================================
   簡化位能模型
========================================================= */

function morsePotential(
  distance,
  depth = 2.4,
  alpha = 2.35,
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
  strength = 2.7,
  alpha = 2.25
) {
  return (
    strength *
    Math.exp(-alpha * (distance - 0.75))
  );
}

function potentialEnergy(rAB, rBC) {
  /*
    反應物通道：AB 已成鍵，C 距離較遠。
  */
  const reactantChannel =
    morsePotential(rAB) +
    repulsivePotential(rBC, 2.2, 1.8);

  /*
    生成物通道：BC 已成鍵，A 距離較遠。
  */
  const productChannel =
    morsePotential(rBC) +
    repulsivePotential(rAB, 2.2, 1.8);

  /*
    兩個反應通道之間的耦合。
  */
  const coupling =
    0.55 *
    gaussian(rAB, 1.72, 0.45) *
    gaussian(rBC, 1.72, 0.45);

  const channelDifference =
    reactantChannel - productChannel;

  /*
    取兩態耦合矩陣的較低能量分支。
  */
  const lowerSurface =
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
    中央過渡區域的能障。
  */
  const transitionBarrier =
    0.72 *
    gaussian(rAB, 1.68, 0.30) *
    gaussian(rBC, 1.68, 0.30);

  /*
    防止 AB 和 BC 同時過短。
  */
  const threeBodyRepulsion =
    1.35 *
    Math.exp(
      -1.8 * (rAB + rBC - 1.55)
    );

  return (
    lowerSurface +
    transitionBarrier +
    threeBodyRepulsion
  );
}

/* =========================================================
   四種運動軌跡
========================================================= */

const trajectoryDescriptions = {
  a: "A–B 直接接近 C，通過過渡區域後，AB 斷裂並形成 BC。",

  b: "系統在反應區域發生明顯振動，但最後仍形成 BC。",

  c: "C 接近 AB 後被彈回，AB 只有小幅振動，沒有斷裂。",

  d: "碰撞能量進入 AB 振動模式，但不足以使 AB 完全斷裂。"
};

function getTrajectory(mode, progress) {
  const t = clamp(progress, 0, 1);

  /*
    (a) 直接反應：
    AB 逐漸拉長，BC 逐漸縮短。
  */
  if (mode === "a") {
    const reactionProgress = smoothStep(t);

    return {
      rAB: 1.05 + 2.25 * reactionProgress,
      rBC: 3.30 - 2.25 * reactionProgress
    };
  }

  /*
    (b) 反應過程伴隨振動。
  */
  if (mode === "b") {
    const reactionProgress = smoothStep(t);

    const vibrationEnvelope =
      Math.sin(Math.PI * t);

    const vibration =
      0.18 *
      vibrationEnvelope *
      Math.sin(8 * Math.PI * t);

    return {
      rAB:
        1.05 +
        2.25 * reactionProgress +
        vibration,

      rBC:
        3.30 -
        2.25 * reactionProgress -
        vibration * 0.8
    };
  }

  /*
    (c) 非反應性彈回：
    BC 先縮短，再重新拉長。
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
    (d) 非反應性振動：
    BC 接近後離開，AB 獲得較強振動。
  */
  const collision =
    Math.sin(Math.PI * t) ** 2;

  const vibrationStart = smoothStep(
    clamp((t - 0.20) / 0.25, 0, 1)
  );

  return {
    rAB:
      1.05 +
      0.27 *
        vibrationStart *
        Math.sin(12 * Math.PI * t) *
        (0.70 + 0.30 * collision),

    rBC:
      3.35 -
      1.50 * collision
  };
}

/* =========================================================
   計算位能範圍
========================================================= */

function calculateEnergyRange() {
  energyMinimum = Infinity;
  energyMaximum = -Infinity;

  const sampleCount = 70;

  for (let row = 0; row < sampleCount; row += 1) {
    const rBC =
      bondMinimum +
      (row / (sampleCount - 1)) *
        (bondMaximum - bondMinimum);

    for (
      let column = 0;
      column < sampleCount;
      column += 1
    ) {
      const rAB =
        bondMinimum +
        (column / (sampleCount - 1)) *
          (bondMaximum - bondMinimum);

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

function energyToHeight(energy) {
  const normalizedEnergy =
    (energy - energyMinimum) /
    (energyMaximum - energyMinimum);

  /*
    使用次方壓縮高能量區，使反應谷較容易看見。
  */
  return (
    Math.pow(
      clamp(normalizedEnergy, 0, 1),
      0.48
    ) *
    5.5 *
    heightScale
  );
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

  const energy = potentialEnergy(rAB, rBC);

  const y =
    energyToHeight(energy) + extraHeight;

  return new THREE.Vector3(x, y, z);
}

/* =========================================================
   3D 位能面場景
========================================================= */

const pesScene = new THREE.Scene();

pesScene.background = new THREE.Color(0x040a12);
pesScene.fog = new THREE.Fog(0x040a12, 17, 34);

const pesCamera = new THREE.PerspectiveCamera(
  42,
  1,
  0.1,
  100
);

pesCamera.position.set(10.5, 9.0, 12.2);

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

pesControls.target.set(0, 1.7, 0);

pesControls.minDistance = 6;
pesControls.maxDistance = 30;

pesControls.enablePan = true;
pesControls.zoomToCursor = true;

pesScene.add(
  new THREE.HemisphereLight(
    0xbfeaff,
    0x17243a,
    2.2
  )
);

const mainLight = new THREE.DirectionalLight(
  0xffffff,
  2.5
);

mainLight.position.set(8, 14, 7);
pesScene.add(mainLight);

const fillLight = new THREE.DirectionalLight(
  0x557dff,
  1.2
);

fillLight.position.set(-8, 5, -5);
pesScene.add(fillLight);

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
axesHelper.position.set(-4.5, 0, -4.5);
pesScene.add(axesHelper);

/* =========================================================
   建立位能面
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

  const resolution = 82;

  const positions = [];
  const colors = [];
  const indices = [];

  const color = new THREE.Color();

  for (let row = 0; row < resolution; row += 1) {
    const rBC =
      bondMinimum +
      (row / (resolution - 1)) *
        (bondMaximum - bondMinimum);

    for (
      let column = 0;
      column < resolution;
      column += 1
    ) {
      const rAB =
        bondMinimum +
        (column / (resolution - 1)) *
          (bondMaximum - bondMinimum);

      const energy = potentialEnergy(rAB, rBC);

      const point = coordinateToWorld(
        rAB,
        rBC
      );

      positions.push(
        point.x,
        point.y,
        point.z
      );

      const normalizedEnergy = clamp(
        (energy - energyMinimum) /
          (energyMaximum - energyMinimum),
        0,
        1
      );

      /*
        低能量使用紫藍色，
        中能量使用青綠色，
        高能量使用黃色。
      */
      const hue =
        0.72 - normalizedEnergy * 0.58;

      const lightness =
        0.40 + normalizedEnergy * 0.18;

      color.setHSL(
        hue,
        0.78,
        lightness
      );

      colors.push(
        color.r,
        color.g,
        color.b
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
    roughness: 0.62,
    metalness: 0.05,
    wireframe: wireframeCheckbox.checked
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

  /*
    黃色線：完整軌跡。
  */
  completeTrajectoryLine = createLine(
    points,
    0xffd45a,
    traceCheckbox.checked ? 0.46 : 0
  );

  /*
    白色線：已經通過的軌跡。
    使用 drawRange 控制顯示長度，
    不需要在每個畫格重新建立物件。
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
   位能面目前狀態標記
========================================================= */

function createCurrentStateMarker() {
  const geometry = new THREE.SphereGeometry(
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

  currentStateMarker = new THREE.Mesh(
    geometry,
    material
  );

  const markerLight = new THREE.PointLight(
    0xff3358,
    2.5,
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

moleculeCamera.position.set(0, 3.8, 10.5);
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
    壓縮畫面中的距離，避免原子超出鏡頭。
  */
  const displayScale = 1.38;

  const rawA = -rAB * displayScale;
  const rawB = 0;
  const rawC = rBC * displayScale;

  /*
    以最左和最右原子的中點作為畫面中心。
  */
  const center = (rawA + rawC) / 2;

  /*
    加入輕微垂直振動，使運動更容易觀察。
  */
  const bending =
    0.18 *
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
    0.1
  );

  atomC.position.set(
    rawC - center,
    -bending,
    0
  );

  /*
    距離短時顯示化學鍵；
    距離增加時讓化學鍵逐漸淡出。
  */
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

function getPhaseText(
  mode,
  progress
) {
  if (mode === "a" || mode === "b") {
    if (progress < 0.25) {
      return "反應物接近";
    }

    if (progress < 0.65) {
      return "通過過渡區域";
    }

    return "生成物分離";
  }

  if (progress < 0.30) {
    return "碰撞接近";
  }

  if (progress < 0.65) {
    return "非反應性碰撞";
  }

  return "返回反應物通道";
}

function updateDataDisplay(
  state,
  progress
) {
  const energy = potentialEnergy(
    state.rAB,
    state.rBC
  );

  modeDisplay.textContent =
    `(${selectedMode})`;

  rabDisplay.textContent =
    `${state.rAB.toFixed(2)} Å`;

  rbcDisplay.textContent =
    `${state.rBC.toFixed(2)} Å`;

  energyDisplay.textContent =
    energy.toFixed(3);

  progressValue.textContent =
    `${Math.round(progress * 100)}%`;

  progressBar.style.width =
    `${progress * 100}%`;

  phaseLabel.textContent = getPhaseText(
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
   軌跡選擇
========================================================= */

function selectTrajectory(mode) {
  selectedMode = mode;
  animationTime = 0;
  isPlaying = true;

  playButton.textContent = "暫停";

  trajectoryButtons.forEach((button) => {
    const isSelected =
      button.dataset.mode === mode;

    button.classList.toggle(
      "active",
      isSelected
    );
  });

  const isReactive =
    mode === "a" || mode === "b";

  reactionBadge.textContent =
    isReactive
      ? "反應性碰撞"
      : "非反應性碰撞";

  reactionBadge.className =
    isReactive
      ? "status-badge reactive"
      : "status-badge non-reactive";

  trajectoryDescription.textContent =
    trajectoryDescriptions[mode];

  createTrajectoryLines();
}

trajectoryButtons.forEach((button) => {
  button.addEventListener(
    "click",
    () => {
      selectTrajectory(
        button.dataset.mode
      );
    }
  );
});

/* =========================================================
   控制事件
========================================================= */

playButton.addEventListener(
  "click",
  () => {
    isPlaying = !isPlaying;

    playButton.textContent =
      isPlaying ? "暫停" : "播放";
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
        traceCheckbox.checked
          ? 0.46
          : 0;
    }
  }
);

/* =========================================================
   畫布尺寸調整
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
    Math.floor(width * pixelRatio);

  const targetHeight =
    Math.floor(height * pixelRatio);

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

  if (isPlaying) {
    animationTime +=
      deltaTime * animationSpeed;
  }

  const progress =
    (animationTime % animationDuration) /
    animationDuration;

  const state = getTrajectory(
    selectedMode,
    progress
  );

  /*
    更新位能面上的紅色狀態點。
  */
  currentStateMarker.position.copy(
    coordinateToWorld(
      state.rAB,
      state.rBC,
      0.18
    )
  );

  /*
    讓目前狀態點產生脈動效果。
  */
  const pulse =
    1 +
    0.16 *
      Math.sin(
        performance.now() * 0.006
      );

  currentStateMarker.scale.setScalar(
    pulse
  );

  /*
    更新白色「已通過」軌跡。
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
