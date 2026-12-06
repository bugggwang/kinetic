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

let energyMinimum = Infinity;
let energyMaximum = -Infinity;

let surfaceMesh = null;
let completeTrajectoryLine = null;
let passedTrajectoryLine = null;
let currentStateMarker = null;

/*
  自動搜尋得到的最低能量路徑。
*/

let minimumEnergyPath = [];
let minimumEnergyPathLengths = [];
let minimumEnergyPathTotalLength = 0;

/* =========================================================
   教學用定性 PES

   V = V(R_AB, R_BC)

   反應物：
   R_AB 短、R_BC 長。

   生成物：
   R_AB 長、R_BC 短。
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

function potentialEnergy(rAB, rBC) {
  /*
    AB + C 反應物通道。
  */

  const reactantChannel =
    morsePotential(rAB) +
    repulsivePotential(rBC);

  /*
    A + BC 生成物通道。
  */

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
    反應物側的狹長谷地。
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
    生成物側的狹長谷地。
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
    讓兩條谷地在中央區域平順轉彎。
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
    R_AB 與 R_BC 同時過短時的三體排斥。
  */

  const threeBodyRepulsion =
    2.60 *
    Math.exp(
      -2.25 * (rAB + rBC - 1.46)
    );

  /*
    兩個鍵都很長的完全解離區稍微升高。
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
   優先佇列

   用於最低能量路徑搜尋。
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

    let index = this.items.length - 1;

    while (index > 0) {
      const parentIndex = Math.floor(
        (index - 1) / 2
      );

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

    const minimumItem = this.items[0];
    const lastItem = this.items.pop();

    if (this.items.length > 0) {
      this.items[0] = lastItem;

      let index = 0;

      while (true) {
        const leftIndex = index * 2 + 1;
        const rightIndex = index * 2 + 2;

        let smallestIndex = index;

        if (
          leftIndex < this.items.length &&
          this.items[leftIndex].priority <
            this.items[smallestIndex].priority
        ) {
          smallestIndex = leftIndex;
        }

        if (
          rightIndex < this.items.length &&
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
   PES 最低能量路徑搜尋

   不是直接連接兩端，而是在 PES 網格中搜尋。

   路徑成本包含：

   1. 當地相對位能。
   2. 上坡幅度。
   3. 路徑長度。
   4. 避免走入完全解離區的懲罰。
========================================================= */

function findMinimumEnergyPath() {
  const gridSize = 105;
  const nodeCount = gridSize * gridSize;

  const gridStep =
    (bondMaximum - bondMinimum) /
    (gridSize - 1);

  const energies = new Float64Array(nodeCount);
  const costs = new Float64Array(nodeCount);
  const previous = new Int32Array(nodeCount);
  const visited = new Uint8Array(nodeCount);

  costs.fill(Infinity);
  previous.fill(-1);

  function indexFromCoordinates(column, row) {
    return row * gridSize + column;
  }

  function coordinatesFromIndex(index) {
    return {
      column: index % gridSize,
      row: Math.floor(index / gridSize)
    };
  }

  function bondFromColumn(column) {
    return bondMinimum + column * gridStep;
  }

  function bondFromRow(row) {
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
    建立網格能量。
  */

  for (let row = 0; row < gridSize; row += 1) {
    const rBC = bondFromRow(row);

    for (
      let column = 0;
      column < gridSize;
      column += 1
    ) {
      const rAB = bondFromColumn(column);

      const index = indexFromCoordinates(
        column,
        row
      );

      energies[index] =
        potentialEnergy(rAB, rBC);
    }
  }

  const startColumn = closestGridCoordinate(
    REACTANT_POINT.rAB
  );

  const startRow = closestGridCoordinate(
    REACTANT_POINT.rBC
  );

  const endColumn = closestGridCoordinate(
    PRODUCT_POINT.rAB
  );

  const endRow = closestGridCoordinate(
    PRODUCT_POINT.rBC
  );

  const startIndex = indexFromCoordinates(
    startColumn,
    startRow
  );

  const endIndex = indexFromCoordinates(
    endColumn,
    endRow
  );

  const queue = new MinimumPriorityQueue();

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

    const currentIndex = current.index;

    if (visited[currentIndex]) {
      continue;
    }

    visited[currentIndex] = 1;

    if (currentIndex === endIndex) {
      break;
    }

    const currentGrid =
      coordinatesFromIndex(currentIndex);

    const currentEnergy =
      energies[currentIndex];

    for (const [
      columnOffset,
      rowOffset
    ] of neighbourOffsets) {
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
        indexFromCoordinates(
          nextColumn,
          nextRow
        );

      if (visited[nextIndex]) {
        continue;
      }

      const nextEnergy =
        energies[nextIndex];

      const relativeEnergy = Math.max(
        0,
        nextEnergy - energyMinimum
      );

      const uphillEnergy = Math.max(
        0,
        nextEnergy - currentEnergy
      );

      const rAB =
        bondFromColumn(nextColumn);

      const rBC =
        bondFromRow(nextRow);

      const stepDistance =
        columnOffset !== 0 &&
        rowOffset !== 0
          ? Math.SQRT2
          : 1;

      /*
        能量成本使用指數形式，因此紫色低谷
        遠比青色或綠色高能區便宜。
      */

      const energyCost =
        Math.exp(
          1.55 *
          Math.min(relativeEnergy, 5.0)
        );

      /*
        額外懲罰突然上坡。
      */

      const uphillCost =
        10.0 *
        uphillEnergy *
        uphillEnergy;

      /*
        避免繞到兩鍵都很長的右上區。
      */

      const dissociationPenalty =
        8.0 *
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

      if (candidateCost < costs[nextIndex]) {
        costs[nextIndex] = candidateCost;
        previous[nextIndex] = currentIndex;

        queue.push({
          index: nextIndex,
          priority: candidateCost
        });
      }
    }
  }

  /*
    回溯完整路徑。
  */

  const rawPath = [];

  let currentIndex = endIndex;
  let safetyCounter = 0;

  while (
    currentIndex !== -1 &&
    safetyCounter < nodeCount
  ) {
    const gridCoordinate =
      coordinatesFromIndex(currentIndex);

    rawPath.push({
      rAB: bondFromColumn(
        gridCoordinate.column
      ),

      rBC: bondFromRow(
        gridCoordinate.row
      )
    });

    if (currentIndex === startIndex) {
      break;
    }

    currentIndex = previous[currentIndex];
    safetyCounter += 1;
  }

  rawPath.reverse();

  if (rawPath.length < 2) {
    console.error(
      "最低能量路徑搜尋失敗，使用備用路徑。"
    );

    minimumEnergyPath = [
      { ...REACTANT_POINT },
      { rAB: 1.08, rBC: 2.20 },
      { rAB: 1.25, rBC: 1.70 },
      { rAB: 1.55, rBC: 1.45 },
      { rAB: 1.85, rBC: 1.18 },
      { rAB: 2.25, rBC: 1.08 },
      { ...PRODUCT_POINT }
    ];

    buildPathLengthTable();

    return;
  }

  /*
    平滑路徑。

    每一點先取鄰近平均，再在小範圍內搜尋
    能量更低的位置，防止平滑後離開谷底。
  */

  let smoothedPath = rawPath.map(
    (point) => ({ ...point })
  );

  for (let iteration = 0; iteration < 4; iteration += 1) {
    const nextPath = smoothedPath.map(
      (point) => ({ ...point })
    );

    for (
      let index = 2;
      index < smoothedPath.length - 2;
      index += 1
    ) {
      const previousPoint =
        smoothedPath[index - 1];

      const currentPoint =
        smoothedPath[index];

      const nextPoint =
        smoothedPath[index + 1];

      const averageRAB =
        previousPoint.rAB * 0.25 +
        currentPoint.rAB * 0.50 +
        nextPoint.rAB * 0.25;

      const averageRBC =
        previousPoint.rBC * 0.25 +
        currentPoint.rBC * 0.50 +
        nextPoint.rBC * 0.25;

      let bestPoint = {
        rAB: averageRAB,
        rBC: averageRBC
      };

      let bestEnergy = potentialEnergy(
        averageRAB,
        averageRBC
      );

      /*
        在平滑點周圍做小範圍局部能量投影。
      */

      const searchRadius = gridStep * 1.30;

      for (let ix = -2; ix <= 2; ix += 1) {
        for (let iz = -2; iz <= 2; iz += 1) {
          const candidateRAB = clamp(
            averageRAB +
              (ix / 2) *
              searchRadius,
            bondMinimum,
            bondMaximum
          );

          const candidateRBC = clamp(
            averageRBC +
              (iz / 2) *
              searchRadius,
            bondMinimum,
            bondMaximum
          );

          const candidateEnergy =
            potentialEnergy(
              candidateRAB,
              candidateRBC
            );

          /*
            保留前進方向，避免局部投影向後折返。
          */

          const directionPenalty =
            0.12 *
            (
              (candidateRAB - averageRAB) ** 2 +
              (candidateRBC - averageRBC) ** 2
            );

          const candidateScore =
            candidateEnergy +
            directionPenalty;

          if (candidateScore < bestEnergy) {
            bestEnergy = candidateScore;

            bestPoint = {
              rAB: candidateRAB,
              rBC: candidateRBC
            };
          }
        }
      }

      nextPath[index] = bestPoint;
    }

    smoothedPath = nextPath;
  }

  /*
    固定真正的反應物與生成物端點。
  */

  smoothedPath[0] = {
    ...REACTANT_POINT
  };

  smoothedPath[
    smoothedPath.length - 1
  ] = {
    ...PRODUCT_POINT
  };

  minimumEnergyPath = smoothedPath;

  buildPathLengthTable();

  console.log(
    `最低能量路徑已建立，共 ${minimumEnergyPath.length} 個點。`
  );
}

/* =========================================================
   路徑弧長參數化

   讓動畫沿路徑以較均勻速度前進。
========================================================= */

function buildPathLengthTable() {
  minimumEnergyPathLengths = [0];
  minimumEnergyPathTotalLength = 0;

  for (
    let index = 1;
    index < minimumEnergyPath.length;
    index += 1
  ) {
    const previousPoint =
      minimumEnergyPath[index - 1];

    const currentPoint =
      minimumEnergyPath[index];

    const segmentLength = Math.hypot(
      currentPoint.rAB - previousPoint.rAB,
      currentPoint.rBC - previousPoint.rBC
    );

    minimumEnergyPathTotalLength +=
      segmentLength;

    minimumEnergyPathLengths.push(
      minimumEnergyPathTotalLength
    );
  }
}

function getMinimumEnergyPathPoint(progress) {
  if (minimumEnergyPath.length === 0) {
    return {
      ...REACTANT_POINT
    };
  }

  const targetLength =
    clamp(progress, 0, 1) *
    minimumEnergyPathTotalLength;

  let low = 0;
  let high =
    minimumEnergyPathLengths.length - 1;

  while (low < high) {
    const middle = Math.floor(
      (low + high) / 2
    );

    if (
      minimumEnergyPathLengths[middle] <
      targetLength
    ) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }

  const nextIndex = clamp(
    low,
    1,
    minimumEnergyPath.length - 1
  );

  const previousIndex = nextIndex - 1;

  const previousLength =
    minimumEnergyPathLengths[previousIndex];

  const nextLength =
    minimumEnergyPathLengths[nextIndex];

  const segmentFraction =
    nextLength === previousLength
      ? 0
      : (
          targetLength -
          previousLength
        ) /
        (
          nextLength -
          previousLength
        );

  const previousPoint =
    minimumEnergyPath[previousIndex];

  const nextPoint =
    minimumEnergyPath[nextIndex];

  return {
    rAB: mix(
      previousPoint.rAB,
      nextPoint.rAB,
      segmentFraction
    ),

    rBC: mix(
      previousPoint.rBC,
      nextPoint.rBC,
      segmentFraction
    )
  };
}

/*
  求最低谷路徑的法向量。
*/

function getMinimumEnergyPathNormal(progress) {
  const delta = 0.003;

  const previousPoint =
    getMinimumEnergyPathPoint(
      clamp(progress - delta, 0, 1)
    );

  const nextPoint =
    getMinimumEnergyPathPoint(
      clamp(progress + delta, 0, 1)
    );

  const tangentAB =
    nextPoint.rAB - previousPoint.rAB;

  const tangentBC =
    nextPoint.rBC - previousPoint.rBC;

  const tangentLength = Math.hypot(
    tangentAB,
    tangentBC
  );

  if (tangentLength < 1e-10) {
    return {
      rAB: 0,
      rBC: 0
    };
  }

  return {
    rAB: -tangentBC / tangentLength,
    rBC: tangentAB / tangentLength
  };
}

/* =========================================================
   軌跡

   (a) 完全沿搜尋出的最低谷。
   (b) 在最低谷附近振動。
========================================================= */

const trajectoryDescriptions = {
  a:
    "直接反應：系統沿 PES 自動搜尋出的最低能量谷前進，通過最低山口後，AB 斷裂並形成 BC。",

  b:
    "振動反應：平均運動沿最低能量谷前進，同時在谷底附近進行小幅振動。",

  c:
    "C 接近 AB 後被彈回。AB 只有小幅振動，沒有完全斷裂。",

  d:
    "碰撞能量進入 AB 振動模式，但不足以使系統進入生成物通道。"
};

function getTrajectory(mode, progress) {
  const t = clamp(progress, 0, 1);

  /*
    (a) 完全沿最低能量路徑。
  */

  if (mode === "a") {
    return getMinimumEnergyPathPoint(t);
  }

  /*
    (b) 以最低能量路徑為中心振動。
  */

  if (mode === "b") {
    const base =
      getMinimumEnergyPathPoint(t);

    const normal =
      getMinimumEnergyPathNormal(t);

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

    /*
      找出路徑上的相對能量。

      高能量山口附近自動降低振幅。
    */

    const baseRelativeEnergy =
      potentialEnergy(
        base.rAB,
        base.rBC
      ) -
      energyMinimum;

    const highEnergySuppression =
      1 -
      0.82 *
      smoothStep(
        clamp(
          (baseRelativeEnergy - 0.45) /
          1.35,
          0,
          1
        )
      );

    let vibration =
      0.13 *
      startEnvelope *
      endEnvelope *
      highEnergySuppression *
      Math.sin(16 * Math.PI * t);

    /*
      比較法向兩側的位能。

      如果其中一側太高，縮小振幅，避免穿入高牆。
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

    const permittedEnergyIncrease = 0.32;

    const energyIncrease =
      candidateEnergy -
      potentialEnergy(
        base.rAB,
        base.rBC
      );

    if (
      energyIncrease >
      permittedEnergyIncrease
    ) {
      vibration *= clamp(
        permittedEnergyIncrease /
        energyIncrease,
        0.15,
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
    (c) 維持原本非反應行為。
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
    (d) 維持原本非反應振動行為。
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
   目前狀態標記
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

  bond.visible = visibility > 0.025;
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

   順序很重要：

   1. 計算 PES 能量範圍。
   2. 搜尋最低能量路徑。
   3. 建立 PES 與軌跡。
========================================================= */

calculateEnergyRange();
findMinimumEnergyPath();

createPotentialSurface();
createCurrentStateMarker();

selectTrajectory("a");
animate();
