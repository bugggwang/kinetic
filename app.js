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
const trajectoryPointCount = 420;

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

let energyMinimum = Infinity;
let energyMaximum = -Infinity;

let surfaceMesh = null;
let completeTrajectoryLine = null;
let passedTrajectoryLine = null;
let currentStateMarker = null;

/*
  網格搜尋得到的路徑。
*/

let minimumEnergyPath = [];

/*
  經過簡化與平滑後，動畫真正使用的曲線。
*/

let minimumEnergyCurve = null;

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
  strength = 1.78,
  alpha = 1.58
) {
  return (
    strength *
    Math.exp(
      -alpha * (distance - bondMinimum)
    )
  );
}

/*
  平滑取兩個能量通道中較低的一個。
*/

function softMinimum(
  firstValue,
  secondValue,
  sharpness = 3.4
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
  教學用定性 PES：

  V = V(R_AB, R_BC)

  R_AB 短、R_BC 長：
  AB + C。

  R_AB 長、R_BC 短：
  A + BC。
*/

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
    3.4
  );

  /*
    中央反應區的有限能障。
  */

  const transitionBarrier =
    0.82 *
    gaussian2D(
      rAB,
      rBC,
      1.56,
      1.56,
      0.18,
      0.18
    );

  /*
    反應物側狹長谷。
  */

  const reactantValley =
    -0.34 *
    gaussian2D(
      rAB,
      rBC,
      1.08,
      2.25,
      0.085,
      0.70
    );

  /*
    生成物側狹長谷。
  */

  const productValley =
    -0.34 *
    gaussian2D(
      rAB,
      rBC,
      2.25,
      1.08,
      0.70,
      0.085
    );

  /*
    中央轉彎區的谷地。
  */

  const cornerValleyOne =
    -0.30 *
    gaussian2D(
      rAB,
      rBC,
      1.22,
      1.76,
      0.13,
      0.28
    );

  const cornerValleyTwo =
    -0.30 *
    gaussian2D(
      rAB,
      rBC,
      1.76,
      1.22,
      0.28,
      0.13
    );

  /*
    兩個鍵長同時過短時的三體排斥。
  */

  const threeBodyRepulsion =
    2.60 *
    Math.exp(
      -2.25 *
      (rAB + rBC - 1.46)
    );

  /*
    兩個鍵長都很長時稍微提高能量。
  */

  const dissociationLift =
    0.22 *
    smoothStep(
      (rAB - 2.45) / 0.90
    ) *
    smoothStep(
      (rBC - 2.45) / 0.90
    );

  return (
    connectedChannels +
    transitionBarrier +
    reactantValley +
    productValley +
    cornerValleyOne +
    cornerValleyTwo +
    threeBodyRepulsion +
    dissociationLift
  );
}

/* =========================================================
   PES 能量範圍
========================================================= */

function calculateEnergyRange() {
  energyMinimum = Infinity;
  energyMaximum = -Infinity;

  const sampleCount = 110;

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

function energyToHeight(energy) {
  const relativeEnergy =
    energy - energyMinimum;

  /*
    截斷極高排斥區，避免高能量牆遮住谷底。
  */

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
   最小優先佇列
========================================================= */

class MinimumPriorityQueue {
  constructor() {
    this.items = [];
  }

  get size() {
    return this.items.length;
  }

  push(item) {
    this.items.push(item);

    let index =
      this.items.length - 1;

    while (index > 0) {
      const parentIndex =
        Math.floor((index - 1) / 2);

      if (
        this.items[parentIndex].priority <=
        this.items[index].priority
      ) {
        break;
      }

      [
        this.items[parentIndex],
        this.items[index]
      ] = [
        this.items[index],
        this.items[parentIndex]
      ];

      index = parentIndex;
    }
  }

  pop() {
    if (this.items.length === 0) {
      return null;
    }

    const minimumItem =
      this.items[0];

    const lastItem =
      this.items.pop();

    if (this.items.length > 0) {
      this.items[0] = lastItem;

      let index = 0;

      while (true) {
        const leftIndex =
          index * 2 + 1;

        const rightIndex =
          index * 2 + 2;

        let smallestIndex = index;

        if (
          leftIndex <
            this.items.length &&
          this.items[leftIndex].priority <
            this.items[smallestIndex].priority
        ) {
          smallestIndex = leftIndex;
        }

        if (
          rightIndex <
            this.items.length &&
          this.items[rightIndex].priority <
            this.items[smallestIndex].priority
        ) {
          smallestIndex = rightIndex;
        }

        if (smallestIndex === index) {
          break;
        }

        [
          this.items[index],
          this.items[smallestIndex]
        ] = [
          this.items[smallestIndex],
          this.items[index]
        ];

        index = smallestIndex;
      }
    }

    return minimumItem;
  }
}

/* =========================================================
   搜尋 PES 最低成本反應路徑
========================================================= */

function findMinimumEnergyPath() {
  const gridSize = 105;
  const nodeCount = gridSize * gridSize;

  const gridStep =
    (bondMaximum - bondMinimum) /
    (gridSize - 1);

  const energies =
    new Float64Array(nodeCount);

  const costs =
    new Float64Array(nodeCount);

  const previous =
    new Int32Array(nodeCount);

  const visited =
    new Uint8Array(nodeCount);

  costs.fill(Infinity);
  previous.fill(-1);

  function indexFromGrid(column, row) {
    return row * gridSize + column;
  }

  function gridFromIndex(index) {
    return {
      column: index % gridSize,
      row: Math.floor(index / gridSize)
    };
  }

  function rABFromColumn(column) {
    return bondMinimum + column * gridStep;
  }

  function rBCFromRow(row) {
    return bondMinimum + row * gridStep;
  }

  function closestGridCoordinate(distance) {
    return clamp(
      Math.round(
        (distance - bondMinimum) /
        gridStep
      ),
      0,
      gridSize - 1
    );
  }

  /*
    預先計算所有網格能量。
  */

  for (
    let row = 0;
    row < gridSize;
    row += 1
  ) {
    const rBC = rBCFromRow(row);

    for (
      let column = 0;
      column < gridSize;
      column += 1
    ) {
      const rAB =
        rABFromColumn(column);

      const index =
        indexFromGrid(column, row);

      energies[index] =
        potentialEnergy(rAB, rBC);
    }
  }

  const startColumn =
    closestGridCoordinate(
      REACTANT_POINT.rAB
    );

  const startRow =
    closestGridCoordinate(
      REACTANT_POINT.rBC
    );

  const endColumn =
    closestGridCoordinate(
      PRODUCT_POINT.rAB
    );

  const endRow =
    closestGridCoordinate(
      PRODUCT_POINT.rBC
    );

  const startIndex =
    indexFromGrid(
      startColumn,
      startRow
    );

  const endIndex =
    indexFromGrid(
      endColumn,
      endRow
    );

  const queue =
    new MinimumPriorityQueue();

  costs[startIndex] = 0;

  queue.push({
    index: startIndex,
    priority: 0
  });

  const neighbourOffsets = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
    [-1, -1],
    [-1, 1],
    [1, -1],
    [1, 1]
  ];

  while (queue.size > 0) {
    const current = queue.pop();

    if (!current) {
      break;
    }

    const currentIndex =
      current.index;

    if (visited[currentIndex]) {
      continue;
    }

    visited[currentIndex] = 1;

    if (currentIndex === endIndex) {
      break;
    }

    const currentGrid =
      gridFromIndex(currentIndex);

    const currentEnergy =
      energies[currentIndex];

    for (
      const [
        columnOffset,
        rowOffset
      ] of neighbourOffsets
    ) {
      const nextColumn =
        currentGrid.column +
        columnOffset;

      const nextRow =
        currentGrid.row +
        rowOffset;

      if (
        nextColumn < 0 ||
        nextColumn >= gridSize ||
        nextRow < 0 ||
        nextRow >= gridSize
      ) {
        continue;
      }

      const nextIndex =
        indexFromGrid(
          nextColumn,
          nextRow
        );

      if (visited[nextIndex]) {
        continue;
      }

      const nextEnergy =
        energies[nextIndex];

      const relativeEnergy =
        Math.max(
          0,
          nextEnergy -
          energyMinimum
        );

      const uphillEnergy =
        Math.max(
          0,
          nextEnergy -
          currentEnergy
        );

      const rAB =
        rABFromColumn(nextColumn);

      const rBC =
        rBCFromRow(nextRow);

      const diagonalStep =
        columnOffset !== 0 &&
        rowOffset !== 0;

      const stepDistance =
        diagonalStep
          ? Math.SQRT2
          : 1;

      /*
        低能量位置成本低，高能量位置成本高。
      */

      const energyCost =
        Math.exp(
          1.55 *
          Math.min(
            relativeEnergy,
            5
          )
        );

      /*
        對突然上坡增加額外成本。
      */

      const uphillCost =
        10 *
        uphillEnergy *
        uphillEnergy;

      /*
        避免進入兩個鍵都很長的解離區。
      */

      const dissociationPenalty =
        8 *
        smoothStep(
          (rAB - 2.25) / 0.80
        ) *
        smoothStep(
          (rBC - 2.25) / 0.80
        );

      const movementCost =
        stepDistance *
        (
          0.08 +
          energyCost +
          uphillCost +
          dissociationPenalty
        );

      const candidateCost =
        costs[currentIndex] +
        movementCost;

      if (
        candidateCost <
        costs[nextIndex]
      ) {
        costs[nextIndex] =
          candidateCost;

        previous[nextIndex] =
          currentIndex;

        queue.push({
          index: nextIndex,
          priority: candidateCost
        });
      }
    }
  }

  /*
    由生成物回溯至反應物。
  */

  const rawPath = [];

  let currentIndex = endIndex;
  let safetyCounter = 0;

  while (
    currentIndex !== -1 &&
    safetyCounter < nodeCount
  ) {
    const gridPosition =
      gridFromIndex(currentIndex);

    rawPath.push({
      rAB: rABFromColumn(
        gridPosition.column
      ),

      rBC: rBCFromRow(
        gridPosition.row
      )
    });

    if (currentIndex === startIndex) {
      break;
    }

    currentIndex =
      previous[currentIndex];

    safetyCounter += 1;
  }

  rawPath.reverse();

  /*
    搜尋失敗時使用備用低谷路徑。
  */

  if (rawPath.length < 2) {
    minimumEnergyPath = [
      { ...REACTANT_POINT },
      { rAB: 1.07, rBC: 2.75 },
      { rAB: 1.10, rBC: 2.15 },
      { rAB: 1.24, rBC: 1.73 },
      { rAB: 1.52, rBC: 1.47 },
      { rAB: 1.78, rBC: 1.22 },
      { rAB: 2.18, rBC: 1.10 },
      { rAB: 2.75, rBC: 1.07 },
      { ...PRODUCT_POINT }
    ];

    buildMinimumEnergyCurve();

    return;
  }

  minimumEnergyPath = rawPath;

  buildMinimumEnergyCurve();
}

/* =========================================================
   簡化網格路徑

   移除大量彼此距離很近的網格節點，
   避免產生高頻、細碎抖動。
========================================================= */

function simplifyMinimumEnergyPath(
  path,
  minimumSpacing = 0.11
) {
  if (path.length <= 2) {
    return path.map(
      (point) => ({ ...point })
    );
  }

  const simplifiedPath = [
    { ...path[0] }
  ];

  let lastAcceptedPoint = path[0];

  for (
    let index = 1;
    index < path.length - 1;
    index += 1
  ) {
    const point = path[index];

    const distance = Math.hypot(
      point.rAB -
        lastAcceptedPoint.rAB,

      point.rBC -
        lastAcceptedPoint.rBC
    );

    if (distance >= minimumSpacing) {
      simplifiedPath.push({
        ...point
      });

      lastAcceptedPoint = point;
    }
  }

  simplifiedPath.push({
    ...path[path.length - 1]
  });

  return simplifiedPath;
}

/* =========================================================
   對簡化路徑再做平滑平均
========================================================= */

function smoothMinimumEnergyPath(
  path,
  iterations = 3
) {
  if (path.length <= 3) {
    return path.map(
      (point) => ({ ...point })
    );
  }

  let smoothed = path.map(
    (point) => ({ ...point })
  );

  for (
    let iteration = 0;
    iteration < iterations;
    iteration += 1
  ) {
    const next = smoothed.map(
      (point) => ({ ...point })
    );

    for (
      let index = 1;
      index < smoothed.length - 1;
      index += 1
    ) {
      const previousPoint =
        smoothed[index - 1];

      const currentPoint =
        smoothed[index];

      const nextPoint =
        smoothed[index + 1];

      next[index] = {
        rAB:
          previousPoint.rAB * 0.22 +
          currentPoint.rAB * 0.56 +
          nextPoint.rAB * 0.22,

        rBC:
          previousPoint.rBC * 0.22 +
          currentPoint.rBC * 0.56 +
          nextPoint.rBC * 0.22
      };
    }

    smoothed = next;
  }

  smoothed[0] = {
    ...REACTANT_POINT
  };

  smoothed[
    smoothed.length - 1
  ] = {
    ...PRODUCT_POINT
  };

  return smoothed;
}

/* =========================================================
   建立連續平滑反應曲線
========================================================= */

function buildMinimumEnergyCurve() {
  if (minimumEnergyPath.length < 2) {
    minimumEnergyCurve = null;
    return;
  }

  /*
    第一步：刪除過密的網格點。
  */

  const simplifiedPath =
    simplifyMinimumEnergyPath(
      minimumEnergyPath,
      0.11
    );

  /*
    第二步：進行低通平滑。
  */

  const smoothedPath =
    smoothMinimumEnergyPath(
      simplifiedPath,
      3
    );

  /*
    第三步：轉成 centripetal Catmull–Rom 曲線。

    centripetal 模式在急轉彎處較不容易
    產生迴圈或過度超越控制點。
  */

  const controlPoints =
    smoothedPath.map(
      (point) =>
        new THREE.Vector3(
          point.rAB,
          0,
          point.rBC
        )
    );

  minimumEnergyCurve =
    new THREE.CatmullRomCurve3(
      controlPoints,
      false,
      "centripetal",
      0.5
    );

  /*
    提高弧長計算解析度，使 getPointAt()
    的速度更加均勻。
  */

  minimumEnergyCurve.arcLengthDivisions =
    600;

  minimumEnergyCurve.updateArcLengths();

  console.log(
    `最低谷路徑：${minimumEnergyPath.length} 個網格點，` +
    `${controlPoints.length} 個平滑控制點。`
  );
}

/* =========================================================
   從平滑曲線取得反應座標
========================================================= */

function getMinimumEnergyPathPoint(
  progress
) {
  const t = clamp(progress, 0, 1);

  if (!minimumEnergyCurve) {
    return {
      ...REACTANT_POINT
    };
  }

  /*
    getPointAt() 使用近似弧長參數化，
    因此動畫速度較均勻。
  */

  const point =
    minimumEnergyCurve.getPointAt(t);

  return {
    rAB: clamp(
      point.x,
      bondMinimum,
      bondMaximum
    ),

    rBC: clamp(
      point.z,
      bondMinimum,
      bondMaximum
    )
  };
}

/* =========================================================
   取得平滑路徑的法向量

   用於 (b) 的規律振動。
========================================================= */

function getMinimumEnergyPathNormal(
  progress
) {
  if (!minimumEnergyCurve) {
    return {
      rAB: 0,
      rBC: 0
    };
  }

  const t = clamp(progress, 0, 1);

  const tangent =
    minimumEnergyCurve.getTangentAt(t);

  const normalAB = -tangent.z;
  const normalBC = tangent.x;

  const normalLength = Math.hypot(
    normalAB,
    normalBC
  );

  if (normalLength < 1e-10) {
    return {
      rAB: 0,
      rBC: 0
    };
  }

  return {
    rAB: normalAB / normalLength,
    rBC: normalBC / normalLength
  };
}

/* =========================================================
   四種軌跡

   (a)：平滑最低谷路徑，不加入振動。
   (b)：相同路徑，加入低頻規律振動。
   (c)、(d)：保持原本行為。
========================================================= */

const trajectoryDescriptions = {
  a:
    "直接反應：系統平順地沿 PES 最低能量谷移動，通過最低山口後，AB 斷裂並形成 BC。",

  b:
    "振動反應：平均運動沿平滑最低能量谷前進，並在谷底附近進行規律的小幅振動。",

  c:
    "C 接近 AB 後被彈回。AB 只有小幅振動，沒有完全斷裂。",

  d:
    "碰撞能量進入 AB 振動模式，但不足以使系統進入生成物通道。"
};

function getTrajectory(mode, progress) {
  const t = clamp(progress, 0, 1);

  /*
    (a) 平滑地沿最低谷前進。
  */

  if (mode === "a") {
    return getMinimumEnergyPathPoint(t);
  }

  /*
    (b) 沿最低谷前進，疊加規律振動。

    振幅由原本約 0.13 Å 降為 0.10 Å；
    振動次數由約 8 次降為約 5 次。
  */

  if (mode === "b") {
    const base =
      getMinimumEnergyPathPoint(t);

    const normal =
      getMinimumEnergyPathNormal(t);

    /*
      端點包絡，避免動畫循環時跳動。
    */

    const startEnvelope =
      smootherStep(
        clamp(t / 0.08, 0, 1)
      );

    const endEnvelope =
      smootherStep(
        clamp(
          (1 - t) / 0.08,
          0,
          1
        )
      );

    /*
      在高能量山口附近降低振幅。
    */

    const baseEnergy =
      potentialEnergy(
        base.rAB,
        base.rBC
      );

    const relativeEnergy =
      baseEnergy - energyMinimum;

    const highEnergySuppression =
      1 -
      0.78 *
      smoothStep(
        clamp(
          (relativeEnergy - 0.45) /
          1.35,
          0,
          1
        )
      );

    let vibration =
      0.10 *
      startEnvelope *
      endEnvelope *
      highEnergySuppression *
      Math.sin(10 * Math.PI * t);

    /*
      檢查振動後的位能。

      若偏離谷底後能量升高過多，
      自動縮小振幅。
    */

    const candidateRAB =
      base.rAB +
      normal.rAB * vibration;

    const candidateRBC =
      base.rBC +
      normal.rBC * vibration;

    const candidateEnergy =
      potentialEnergy(
        candidateRAB,
        candidateRBC
      );

    const energyIncrease =
      candidateEnergy - baseEnergy;

    const permittedEnergyIncrease = 0.26;

    if (
      energyIncrease >
      permittedEnergyIncrease
    ) {
      vibration *= clamp(
        permittedEnergyIncrease /
        energyIncrease,
        0.12,
        1
      );
    }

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
    (c) 非反應性彈回。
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
    (d) 振動但不反應。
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
   PES 3D 場景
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

const pesControls =
  new OrbitControls(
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

  const resolution = 105;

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

      const energy =
        potentialEnergy(rAB, rBC);

      const point =
        coordinateToWorld(rAB, rBC);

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

  surfaceMesh =
    new THREE.Mesh(
      geometry,
      material
    );

  pesScene.add(surfaceMesh);
}

/* =========================================================
   反應軌跡線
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

    const state =
      getTrajectory(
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

  completeTrajectoryLine =
    createLine(
      points,
      0xffd45a,
      traceCheckbox.checked
        ? 0.62
        : 0
    );

  passedTrajectoryLine =
    createLine(
      points,
      0xffffff,
      1
    );

  passedTrajectoryLine
    .geometry
    .setDrawRange(0, 1);

  pesScene.add(
    completeTrajectoryLine
  );

  pesScene.add(
    passedTrajectoryLine
  );
}

/* =========================================================
   目前系統狀態標記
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

  currentStateMarker.add(
    markerLight
  );

  pesScene.add(
    currentStateMarker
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

const bondAB =
  createBond(0xffa5b2);

const bondBC =
  createBond(0x7ed0ff);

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

  bond.visible =
    visibility > 0.025;
}

function updateMolecule(
  rAB,
  rBC,
  progress
) {
  const displayScale = 1.38;

  const rawA =
    -rAB * displayScale;

  const rawB = 0;

  const rawC =
    rBC * displayScale;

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
        ? "沿最低谷振動接近"
        : "沿最低谷接近";
    }

    if (progress < 0.65) {
      return "沿最低山口轉彎";
    }

    if (progress < 0.82) {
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
  const energy =
    potentialEnergy(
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
   模式切換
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
    animationSpeed =
      Number(speedSlider.value);

    speedValue.textContent =
      `${animationSpeed.toFixed(2)}×`;
  }
);

heightSlider.addEventListener(
  "input",
  () => {
    heightScale =
      Number(heightSlider.value);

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
            ? 0.62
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
   主動畫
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

  const state =
    getTrajectory(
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
  搜尋網格路徑，接著將其簡化並轉為平滑曲線。
*/

findMinimumEnergyPath();

createPotentialSurface();
createCurrentStateMarker();

selectTrajectory("a");
animate();
