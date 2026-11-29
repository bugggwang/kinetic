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

const wireframeCheckbox = document.querySelector("#wireframeCheckbox");
const autoRotateCheckbox = document.querySelector("#autoRotateCheckbox");
const traceCheckbox = document.querySelector("#traceCheckbox");

const modeDisplay = document.querySelector("#modeDisplay");
const rabDisplay = document.querySelector("#rabDisplay");
const rbcDisplay = document.querySelector("#rbcDisplay");
const energyDisplay = document.querySelector("#energyDisplay");

const abStatus = document.querySelector("#abStatus");
const bcStatus = document.querySelector("#bcStatus");

const reactionBadge = document.querySelector("#reactionBadge");
const trajectoryDescription = document.querySelector(
  "#trajectoryDescription"
);

const progressValue = document.querySelector("#progressValue");
const progressBar = document.querySelector("#progressBar");

const trajectoryButtons = document.querySelectorAll(
  ".trajectory-button"
);

/* =========================================================
   基本狀態
========================================================= */

let selectedMode = "a";
let playing = true;
let animationTime = 0;
let animationSpeed = 1;
let heightScale = 1;

const cycleDuration = 8;

const clock = new THREE.Clock();

const bondMin = 0.75;
const bondMax = 3.8;
const bondCenter = (bondMin + bondMax) / 2;

const horizontalScale = 2.5;

let energyMinimum = Infinity;
let energyMaximum = -Infinity;

let surfaceMesh;
let trajectoryLine;
let completedTrajectoryLine;
let currentStateMarker;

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

function gaussian(x, center, width) {
  return Math.exp(-((x - center) ** 2) / width);
}

/*
  Morse 位能：

  V(r) = De [1 - exp(-a(r - re))]^2 - De
*/

function morsePotential(r, depth = 2.4, alpha = 2.35, equilibrium = 1.05) {
  return (
    depth *
      (1 - Math.exp(-alpha * (r - equilibrium))) ** 2 -
    depth
  );
}

/*
  排斥位能：描述兩原子距離過短時能量快速上升。
*/

function repulsivePotential(r, strength = 2.7, alpha = 2.25) {
  return strength * Math.exp(-alpha * (r - 0.75));
}

/*
  使用兩個 diabatic channels 建立簡化交換反應位能面：

  反應物通道：AB + C
  生成物通道：A + BC

  再以兩態耦合的較低本徵值建立平滑位能面。
*/

function potentialEnergy(rAB, rBC) {
  const reactantChannel =
    morsePotential(rAB) +
    repulsivePotential(rBC, 2.2, 1.8);

  const productChannel =
    morsePotential(rBC) +
    repulsivePotential(rAB, 2.2, 1.8);

  const coupling =
    0.55 *
    gaussian(rAB, 1.72, 0.45) *
    gaussian(rBC, 1.72, 0.45);

  const difference = reactantChannel - productChannel;

  const lowerState =
    0.5 *
    (
      reactantChannel +
      productChannel -
      Math.sqrt(difference ** 2 + 4 * coupling ** 2)
    );

  /*
    中央區域加入小幅能障，使過渡區域更清楚。
  */
  const transitionBarrier =
    0.75 *
    gaussian(rAB, 1.65, 0.3) *
    gaussian(rBC, 1.65, 0.3);

  /*
    防止兩個鍵同時過短。
  */
  const threeBodyRepulsion =
    1.4 * Math.exp(-1.8 * (rAB + rBC - 1.55));

  return lowerState + transitionBarrier + threeBodyRepulsion;
}

/* =========================================================
   四種運動軌跡
========================================================= */

const trajectoryDescriptions = {
  a: "A–B 分子直接接近 C。系統跨越過渡區域後，AB 逐漸斷裂並形成 BC。",
  b: "系統在通過反應區域時伴隨明顯振動，但最後仍進入生成物通道。",
  c: "C 接近 AB 後被彈回。AB 只有小幅振動，沒有完全斷裂。",
  d: "碰撞能量大量進入 AB 振動模式，但不足以使系統進入生成物通道。"
};

function getTrajectory(mode, progress) {
  const t = clamp(progress, 0, 1);

  if (mode === "a") {
    const reactionProgress = smoothStep(t);

    return {
      rAB: 1.05 + 2.25 * reactionProgress,
      rBC: 3.3 - 2.25 * reactionProgress
    };
  }

  if (mode === "b") {
    const reactionProgress = smoothStep(t);
    const envelope = Math.sin(Math.PI * t);
    const vibration = 0.18 * envelope * Math.sin(8 * Math.PI * t);

    return {
      rAB: 1.05 + 2.25 * reactionProgress + vibration,
      rBC: 3.3 - 2.25 * reactionProgress - vibration * 0.8
    };
  }

  if (mode === "c") {
    /*
      BC 先縮短，再重新拉長；AB 保持接近平衡鍵長。
    */
    const approach = Math.sin(Math.PI * t) ** 2;

    return {
      rAB:
        1.05 +
        0.055 * Math.sin(6 * Math.PI * t) * Math.sin(Math.PI * t),
      rBC: 3.35 - 1.35 * approach
    };
  }

  /*
    模式 d：
    BC 接近反應區域後離開，AB 獲得較強振動能。
  */
  const collisionEnvelope = Math.sin(Math.PI * t) ** 2;
  const delayedVibration = smoothStep(clamp((t - 0.25) / 0.3, 0, 1));

  return {
    rAB:
      1.05 +
      0.27 *
        delayedVibration *
        Math.sin(12 * Math.PI * t) *
        (0.7 + 0.3 * collisionEnvelope),

    rBC: 3.35 - 1.5 * collisionEnvelope
  };
}

/* =========================================================
   三維位能面場景
========================================================= */

const pesScene = new THREE.Scene();
pesScene.background = new THREE.Color(0x050b13);
pesScene.fog = new THREE.Fog(0x050b13, 18, 34);

const pesCamera = new THREE.PerspectiveCamera(
  42,
  1,
  0.1,
  100
);

pesCamera.position.set(10.5, 9.5, 12.5);

const pesRenderer = new THREE.WebGLRenderer({
  antialias: true,
  alpha: false
});

pesRenderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
pesRenderer.outputColorSpace = THREE.SRGBColorSpace;
pesContainer.appendChild(pesRenderer.domElement);

const pesControls = new OrbitControls(
  pesCamera,
  pesRenderer.domElement
);

pesControls.enableDamping = true;
pesControls.dampingFactor = 0.06;
pesControls.target.set(0, 1.8, 0);
pesControls.minDistance = 7;
pesControls.maxDistance = 30;
pesControls.zoomToCursor = true;

pesScene.add(new THREE.HemisphereLight(0xbfe8ff, 0x17253a, 2.2));

const pesDirectionalLight = new THREE.DirectionalLight(0xffffff, 2.6);
pesDirectionalLight.position.set(8, 14, 6);
pesScene.add(pesDirectionalLight);

const pesFillLight = new THREE.DirectionalLight(0x547cff, 1.1);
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
grid.material.opacity = 0.55;

pesScene.add(grid);

const axesHelper = new THREE.AxesHelper(5.2);
axesHelper.position.set(-4.5, 0, -4.5);
pesScene.add(axesHelper);

/* =========================================================
   位能面座標轉換
========================================================= */

function calculateEnergyRange() {
  energyMinimum = Infinity;
  energyMaximum = -Infinity;

  const samples = 70;

  for (let row = 0; row < samples; row += 1) {
    const rBC =
      bondMin +
      (row / (samples - 1)) * (bondMax - bondMin);

    for (let column = 0; column < samples; column += 1) {
      const rAB =
        bondMin +
        (column / (samples - 1)) * (bondMax - bondMin);

      const energy = potentialEnergy(rAB, rBC);

      energyMinimum = Math.min(energyMinimum, energy);
      energyMaximum = Math.max(energyMaximum, energy);
    }
  }
}

function energyToHeight(energy) {
  const normalized =
    (energy - energyMinimum) /
    (energyMaximum - energyMinimum);

  /*
    壓縮極高能量，讓反應通道不會被陡峭排斥壁遮住。
  */
  return Math.pow(clamp(normalized, 0, 1), 0.48) * 5.5 * heightScale;
}

function coordinateToWorld(rAB, rBC, extraHeight = 0) {
  const x = (rAB - bondCenter) * horizontalScale;
  const z = (rBC - bondCenter) * horizontalScale;

  const energy = potentialEnergy(rAB, rBC);
  const y = energyToHeight(energy) + extraHeight;

  return new THREE.Vector3(x, y, z);
}

/* =========================================================
   建立位能面
========================================================= */

function createPotentialSurface() {
  if (surfaceMesh) {
    pesScene.remove(surfaceMesh);
    surfaceMesh.geometry.dispose();
    surfaceMesh.material.dispose();
  }

  const resolution = 85;

  const positions = [];
  const colors = [];
  const indices = [];

  const temporaryColor = new THREE.Color();

  for (let row = 0; row < resolution; row += 1) {
    const rBC =
      bondMin +
      (row / (resolution - 1)) * (bondMax - bondMin);

    for (let column = 0; column < resolution; column += 1) {
      const rAB =
        bondMin +
        (column / (resolution - 1)) * (bondMax - bondMin);

      const energy = potentialEnergy(rAB, rBC);
      const worldPosition = coordinateToWorld(rAB, rBC);

      positions.push(
        worldPosition.x,
        worldPosition.y,
        worldPosition.z
      );

      const normalizedEnergy = clamp(
        (energy - energyMinimum) /
          (energyMaximum - energyMinimum),
        0,
        1
      );

      /*
        低能量：紫藍色
        中能量：青綠色
        高能量：黃色
      */
      const hue = 0.72 - normalizedEnergy * 0.58;
      const lightness = 0.4 + normalizedEnergy * 0.18;

      temporaryColor.setHSL(hue, 0.78, lightness);

      colors.push(
        temporaryColor.r,
        temporaryColor.g,
        temporaryColor.b
      );
    }
  }

  for (let row = 0; row < resolution - 1; row += 1) {
    for (let column = 0; column < resolution - 1; column += 1) {
      const a = row * resolution + column;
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
    new THREE.Float32BufferAttribute(positions, 3)
  );

  geometry.setAttribute(
    "color",
    new THREE.Float32BufferAttribute(colors, 3)
  );

  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.88,
    roughness: 0.62,
    metalness: 0.06,
    wireframe: wireframeCheckbox.checked
  });

  surfaceMesh = new THREE.Mesh(geometry, material);
  pesScene.add(surfaceMesh);
}

/* =========================================================
   建立反應軌跡
========================================================= */

function removeLine(line) {
  if (!line) {
    return;
  }

  pesScene.remove(line);
  line.geometry.dispose();
  line.material.dispose();
}

function createLine(points, color, opacity = 1, width = 1) {
  const geometry = new THREE.BufferGeometry().setFromPoints(points);

  const material = new THREE.LineBasicMaterial({
    color,
    transparent: true,
    opacity,
    linewidth: width
  });

  return new THREE.Line(geometry, material);
}

function createTrajectory() {
  removeLine(trajectoryLine);
  removeLine(completedTrajectoryLine);

  const fullPoints = [];
  const completedPoints = [];

  const pointCount = 220;
  const currentProgress = (animationTime % cycleDuration) / cycleDuration;

  for (let index = 0; index < pointCount; index += 1) {
    const progress = index / (pointCount - 1);
    const state = getTrajectory(selectedMode, progress);

    const point = coordinateToWorld(
      state.rAB,
      state.rBC,
      0.1
    );

    fullPoints.push(point);

    if (progress <= currentProgress) {
      completedPoints.push(point);
    }
  }

  trajectoryLine = createLine(
    fullPoints,
    0xffd45a,
    traceCheckbox.checked ? 0.42 : 0
  );

  completedTrajectoryLine = createLine(
    completedPoints,
    0xffffff,
    1
  );

  pesScene.add(trajectoryLine);
  pesScene.add(completedTrajectoryLine);
}

/* =========================================================
   目前系統狀態標記
========================================================= */

function createCurrentStateMarker() {
  const geometry = new THREE.SphereGeometry(0.13, 24, 24);

  const material = new THREE.MeshStandardMaterial({
    color: 0xff405f,
    emissive: 0xff173e,
    emissiveIntensity: 2.4
  });

  currentStateMarker = new THREE.Mesh(geometry, material);
  pesScene.add(currentStateMarker);

  const pointLight = new THREE.PointLight(
    0xff3358,
    2.5,
    3.5
  );

  currentStateMarker.add(pointLight);
}

/* =========================================================
   分子動畫場景
========================================================= */

const moleculeScene = new THREE.Scene();
moleculeScene.background = new THREE.Color(0x050d17);

const moleculeCamera = new THREE.PerspectiveCamera(
  38,
  1,
  0.1,
  100
);

moleculeCamera.position.set(0, 3.8, 10.5);
moleculeCamera.lookAt(0, 0, 0);

const moleculeRenderer = new THREE.WebGLRenderer({
  antialias: true
});

moleculeRenderer.setPixelRatio(
  Math.min(window.devicePixelRatio, 2)
);

moleculeRenderer.outputColorSpace = THREE.SRGBColorSpace;
moleculeContainer.appendChild(moleculeRenderer.domElement);

moleculeScene.add(
  new THREE.HemisphereLight(0xdff5ff, 0x1b2940, 2.4)
);

const moleculeLight = new THREE.DirectionalLight(0xffffff, 3);
moleculeLight.position.set(1, 6, 7);
moleculeScene.add(moleculeLight);

const moleculeFill = new THREE.PointLight(0x4c8dff, 3, 20);
moleculeFill.position.set(-5, 2, 4);
moleculeScene.add(moleculeFill);

function createAtom(radius, color, emissive = 0x000000) {
  const geometry = new THREE.SphereGeometry(radius, 40, 40);

  const material = new THREE.MeshStandardMaterial({
    color,
    emissive,
    emissiveIntensity: 0.35,
    roughness: 0.3,
    metalness: 0.08
  });

  return new THREE.Mesh(geometry, material);
}

const atomA = createAtom(0.48, 0xff506b, 0x4b0712);
const atomB = createAtom(0.42, 0xf1f7ff, 0x182333);
const atomC = createAtom(0.5, 0x43b8ff, 0x052d52);

moleculeScene.add(atomA, atomB, atomC);

function createBond(color) {
  const geometry = new THREE.CylinderGeometry(
    0.09,
    0.09,
    1,
    20
  );

  const material = new THREE.MeshStandardMaterial({
    color,
    transparent: true,
    opacity: 1,
    roughness: 0.3
  });

  const bond = new THREE.Mesh(geometry, material);
  moleculeScene.add(bond);

  return bond;
}

const bondAB = createBond(0xffa5b2);
const bondBC = createBond(0x7ed0ff);

/*
  CylinderGeometry 的預設方向沿著 y 軸。
  此函式會把圓柱旋轉並縮放至兩原子之間。
*/

function updateBond(bond, start, end, visibility) {
  const midpoint = start.clone().add(end).multiplyScalar(0.5);
  const direction = end.clone().sub(start);
  const length = direction.length();

  bond.position.copy(midpoint);
  bond.scale.set(1, length, 1);

  bond.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    direction.clone().normalize()
  );

  bond.material.opacity = clamp(visibility, 0, 1);
  bond.visible = visibility > 0.025;
}

/* =========================================================
   更新分子位置
========================================================= */

function updateMolecule(rAB, rBC, progress) {
  const scale = 1.55;

  const rawA = -rAB * scale;
  const rawB = 0;
  const rawC = rBC * scale;

  const center = (rawA + rawC) / 2;

  /*
    加入輕微彎曲，讓三維動畫更容易觀察。
  */
  const bending =
    0.18 *
    Math.sin(Math.PI * progress) *
    Math.sin(4 * Math.PI * progress);

  atomA.position.set(rawA - center, -bending, 0);
  atomB.position.set(rawB - center, bending, 0.1);
  atomC.position.set(rawC - center, -bending, 0);

  /*
    鍵長小於約 1.8 Å 時視為有明顯鍵結。
    1.8–2.4 Å 之間使用漸淡效果。
  */
  const abVisibility = 1 - smoothStep((rAB - 1.65) / 0.65);
  const bcVisibility = 1 - smoothStep((rBC - 1.65) / 0.65);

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
   狀態文字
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

function updateDataDisplay(state, progress) {
  const energy = potentialEnergy(state.rAB, state.rBC);

  modeDisplay.textContent = `(${selectedMode})`;
  rabDisplay.textContent = `${state.rAB.toFixed(2)} Å`;
  rbcDisplay.textContent = `${state.rBC.toFixed(2)} Å`;
  energyDisplay.textContent = energy.toFixed(3);

  setBondStatus(abStatus, state.rAB);
  setBondStatus(bcStatus, state.rBC);

  progressValue.textContent = `${Math.round(progress * 100)}%`;
  progressBar.style.width = `${progress * 100}%`;
}

/* =========================================================
   軌跡模式切換
========================================================= */

function selectTrajectory(mode) {
  selectedMode = mode;
  animationTime = 0;
  playing = true;

  playButton.textContent = "暫停";

  trajectoryButtons.forEach((button) => {
    button.classList.toggle(
      "active",
      button.dataset.mode === mode
    );
  });

  const reactive = mode === "a" || mode === "b";

  reactionBadge.textContent = reactive
    ? "反應性碰撞"
    : "非反應性碰撞";

  reactionBadge.className = reactive
    ? "status-badge reactive"
    : "status-badge non-reactive";

  trajectoryDescription.textContent =
    trajectoryDescriptions[mode];

  createTrajectory();
}

trajectoryButtons.forEach((button) => {
  button.addEventListener("click", () => {
    selectTrajectory(button.dataset.mode);
  });
});

/* =========================================================
   控制事件
========================================================= */

playButton.addEventListener("click", () => {
  playing = !playing;
  playButton.textContent = playing ? "暫停" : "播放";
});

resetButton.addEventListener("click", () => {
  animationTime = 0;
  playing = true;
  playButton.textContent = "暫停";
});

speedSlider.addEventListener("input", () => {
  animationSpeed = Number(speedSlider.value);
  speedValue.textContent = `${animationSpeed.toFixed(2)}×`;
});

heightSlider.addEventListener("input", () => {
  heightScale = Number(heightSlider.value);
  heightValue.textContent = `${heightScale.toFixed(2)}×`;

  createPotentialSurface();
  createTrajectory();
});

wireframeCheckbox.addEventListener("change", () => {
  if (surfaceMesh) {
    surfaceMesh.material.wireframe =
      wireframeCheckbox.checked;
  }
});

autoRotateCheckbox.addEventListener("change", () => {
  pesControls.autoRotate = autoRotateCheckbox.checked;
  pesControls.autoRotateSpeed = 1.1;
});

traceCheckbox.addEventListener("change", () => {
  if (trajectoryLine) {
    trajectoryLine.material.opacity =
      traceCheckbox.checked ? 0.42 : 0;
  }
});

/* =========================================================
   自適應尺寸
========================================================= */

function resizeRenderer(renderer, camera, container) {
  const width = Math.max(container.clientWidth, 1);
  const height = Math.max(container.clientHeight, 1);

  const canvas = renderer.domElement;

  const needsResize =
    canvas.width !== Math.floor(width * renderer.getPixelRatio()) ||
    canvas.height !== Math.floor(height * renderer.getPixelRatio());

  if (needsResize) {
    renderer.setSize(width, height, false);

    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
}

/* =========================================================
   主動畫
========================================================= */

function animate() {
  const deltaTime = Math.min(clock.getDelta(), 0.05);

  if (playing) {
    animationTime += deltaTime * animationSpeed;
  }

  const progress =
    (animationTime % cycleDuration) / cycleDuration;

  const state = getTrajectory(selectedMode, progress);

  /*
    更新 PES 上目前狀態的位置。
  */
  currentStateMarker.position.copy(
    coordinateToWorld(
      state.rAB,
      state.rBC,
      0.18
    )
  );

  /*
    讓標記有輕微脈動。
  */
  const pulse =
    1 + 0.16 * Math.sin(performance.now() * 0.006);

  currentStateMarker.scale.setScalar(pulse);

  updateMolecule(state.rAB, state.rBC, progress);
  updateDataDisplay(state, progress);

  /*
    重新建立已走過的白色軌跡。
    每兩幀更新一次即可，降低計算量。
  */
  if (Math.floor(performance.now() / 32) % 2 === 0) {
    createTrajectory();
  }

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

  pesControls.update(deltaTime);

  pesRenderer.render(pesScene, pesCamera);
  moleculeRenderer.render(moleculeScene, moleculeCamera);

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
