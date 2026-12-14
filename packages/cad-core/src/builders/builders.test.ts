import assert from 'node:assert/strict';
import test from 'node:test';

import { calculatePartGeometry } from '../engine.ts';
import {
  DEFAULT_REPRESENTATION_CONFIG,
  type BendPipeParams,
  type CompositePipeParams,
  type DiagonalCutPipeParams,
  type OffsetPipeParams,
  type StraightPipeParams,
} from '../types.ts';
import { buildPartGeometry } from './index.ts';

function assertAllNumbersFinite(value: unknown, path = 'root'): void {
  if (typeof value === 'number') {
    assert.ok(Number.isFinite(value), `Número inválido (NaN/Infinity) em ${path}: ${value}`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertAllNumbersFinite(item, `${path}[${idx}]`));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, val] of Object.entries(value)) {
      assertAllNumbersFinite(val, `${path}.${key}`);
    }
  }
}

test('Composite sequential_steps: constrói sequência 3D multi-curvas com comprimentos e coordenadas exatas', () => {
  const params: CompositePipeParams = {
    category: 'composite',
    outerDiameterMm: 88.9,
    inputMode: 'sequential_steps',
    initialDirection: '+X',
    legs: [],
    steps: [
      { stepType: 'straight', lengthMm: 400 },
      { stepType: 'bend', bendAngleDeg: 90, bendRadiusMm: 130, direction: '+Z' },
      { stepType: 'straight', lengthMm: 350 },
      { stepType: 'bend', bendAngleDeg: 45, bendRadiusMm: 130, direction: '+Y' },
      { stepType: 'straight', lengthMm: 250 },
    ],
    startEnd: { endType: 'flange' },
    endEnd: { endType: 'plain' },
  };

  const built = buildPartGeometry(params, DEFAULT_REPRESENTATION_CONFIG);
  assert.equal(built.issues.filter((i) => i.severity === 'error').length, 0);
  assert.ok(built.geometry3d);
  assertAllNumbersFinite(built.geometry3d);

  const g = built.geometry3d;
  assert.equal(g.category, 'composite');
  assert.deepEqual(
    g.primitives.map((p) => p.kind),
    ['straight', 'arc', 'straight', 'arc', 'straight'],
  );
  assert.equal(g.flanges.length, 1);
  assert.equal(g.flanges[0].positionLabel, 'start');
  assert.deepEqual(g.startPoint, [0, 0, 0]);

  // Comprimento desenvolvido: 400 + (pi/2)*130 + 350 + (pi/4)*130 + 250
  const expectedTotal = 1000 + 130 * (Math.PI / 2 + Math.PI / 4);
  assert.ok(Math.abs(g.totalCenterlineLengthMm - expectedTotal) < 1e-2);

  // Coordenada final esperada:
  // Após 400 (+X) e curva 90° para +Z com R=130 -> (530, 0, 130), tangente +Z
  // Após 350 (+Z) -> (530, 0, 480)
  // Curva 45° para +Y com R=130 -> dZ = 130*sin(45), dY = 130*(1 - cos(45)), tOut = (0, sin(45), cos(45))
  // Após 250 na tOut -> y = 130*(1-cos45)+250*sin45, z = 480+130*sin45+250*cos45
  const s45 = Math.SQRT1_2;
  const expectedY = 130 * (1 - s45) + 250 * s45;
  const expectedZ = 480 + 130 * s45 + 250 * s45;
  assert.ok(Math.abs(g.endPoint[0] - 530) < 1e-3);
  assert.ok(Math.abs(g.endPoint[1] - expectedY) < 1e-3);
  assert.ok(Math.abs(g.endPoint[2] - expectedZ) < 1e-3);

  const full = calculatePartGeometry(params);
  assert.equal(full.valid, true);
  assert.ok(full.geometry);
  assertAllNumbersFinite(full.geometry);
  assert.ok(full.geometry.recommendedViews.includes('ISOMETRIC'));
});

test('Composite sequential_steps: suporta custom_roll e rejeita entradas inválidas', () => {
  const rollParams: CompositePipeParams = {
    category: 'composite',
    outerDiameterMm: 76,
    inputMode: 'sequential_steps',
    initialDirection: '+X',
    legs: [],
    steps: [
      { stepType: 'straight', lengthMm: 300 },
      { stepType: 'bend', bendAngleDeg: 60, bendRadiusMm: 100, direction: 'custom_roll', customRollDeg: 45 },
      { stepType: 'straight', lengthMm: 300 },
    ],
    startEnd: { endType: 'plain' },
    endEnd: { endType: 'plain' },
  };
  const rollRes = calculatePartGeometry(rollParams);
  assert.equal(rollRes.valid, true);
  assert.ok(rollRes.geometry);
  assertAllNumbersFinite(rollRes.geometry);
  assert.equal(rollRes.geometry.geometry3d.primitives.length, 3);

  const emptySteps: CompositePipeParams = {
    ...rollParams,
    steps: [],
  };
  const emptyRes = calculatePartGeometry(emptySteps);
  assert.equal(emptyRes.valid, false);
  assert.ok(emptyRes.issues.some((i) => i.code === 'EMPTY_COMPOSITE_STEPS'));

  const collinearBend: CompositePipeParams = {
    ...rollParams,
    steps: [
      { stepType: 'straight', lengthMm: 300 },
      { stepType: 'bend', bendAngleDeg: 90, bendRadiusMm: 100, direction: '+X' },
    ],
  };
  const colRes = calculatePartGeometry(collinearBend);
  assert.equal(colRes.valid, false);
  assert.ok(colRes.issues.some((i) => i.code === 'INVALID_BEND_DIRECTION'));

  const invalidAngle: CompositePipeParams = {
    ...rollParams,
    steps: [{ stepType: 'bend', bendAngleDeg: 180, bendRadiusMm: 100, direction: '+Z' }],
  };
  const angRes = calculatePartGeometry(invalidAngle);
  assert.equal(angRes.valid, false);
  assert.ok(angRes.issues.some((i) => i.code === 'INVALID_BEND_ANGLE'));
});

function assertNear(actual: number, expected: number, tol = 1e-3, label = 'value'): void {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    `${label}: esperado ${expected}, obtido ${actual} (diff ${Math.abs(actual - expected)})`,
  );
}

function assertVecNear(
  actual: [number, number, number],
  expected: [number, number, number],
  tol = 1e-3,
  label = 'vec3',
): void {
  assertNear(actual[0], expected[0], tol, `${label}[0]`);
  assertNear(actual[1], expected[1], tol, `${label}[1]`);
  assertNear(actual[2], expected[2], tol, `${label}[2]`);
}

function assertOffsetContinuityAndReturn(
  params: OffsetPipeParams,
  expectedDy: number,
  expectedDz: number,
  expectedAdvanceTotal?: number,
) {
  const res = calculatePartGeometry(params);
  assert.equal(res.valid, true, `Esperava geometria válida; erros: ${JSON.stringify(res.issues)}`);
  assert.ok(res.geometry);
  assertAllNumbersFinite(res.geometry);

  const g = res.geometry.geometry3d;
  assertVecNear(g.startPoint, [0, 0, 0], 1e-4, 'startPoint');
  assertNear(g.endPoint[1], expectedDy, 1e-3, 'endPoint.y');
  assertNear(g.endPoint[2], expectedDz, 1e-3, 'endPoint.z');
  if (expectedAdvanceTotal !== undefined) {
    assertNear(g.endPoint[0], expectedAdvanceTotal, 1e-3, 'endPoint.x');
  }

  // Continuidade posicional e tangencial entre todas as primitivas
  for (let i = 1; i < g.primitives.length; i++) {
    const prev = g.primitives[i - 1];
    const curr = g.primitives[i];
    assertVecNear(curr.pStart, prev.pEnd, 1e-3, `prim[${i}].pStart`);
    const prevEndT = prev.kind === 'straight' ? prev.direction : prev.tEnd;
    const currStartT = curr.kind === 'straight' ? curr.direction : curr.tStart;
    assertVecNear(currStartT, prevEndT, 1e-4, `prim[${i}].tangentContinuity`);
  }

  // Último arco e trecho de saída devem retornar exatamente para +X = [1, 0, 0]
  const arcs = g.primitives.filter((p) => p.kind === 'arc');
  assert.equal(arcs.length, 2);
  const [arc1, arc2] = arcs;
  assertVecNear(arc1.tStart, [1, 0, 0], 1e-4, 'arc1.tStart');
  assertVecNear(arc2.tEnd, [1, 0, 0], 1e-4, 'arc2.tEnd');
  assertNear(arc1.angleDeg, arc2.angleDeg, 1e-4, 'arc1/arc2 angle');

  // Ambos os arcos devem pertencer ao mesmo plano definido por tIn x offsetDir
  const mag = Math.hypot(expectedDy, expectedDz);
  const planeNormal: [number, number, number] = [0, -expectedDz / mag, expectedDy / mag];
  const dot1 =
    arc1.bendDir[0] * planeNormal[0] +
    arc1.bendDir[1] * planeNormal[1] +
    arc1.bendDir[2] * planeNormal[2];
  const dot2 =
    arc2.bendDir[0] * planeNormal[0] +
    arc2.bendDir[1] * planeNormal[1] +
    arc2.bendDir[2] * planeNormal[2];
  assertNear(dot1, 0, 1e-4, 'arc1.bendDir in plane');
  assertNear(dot2, 0, 1e-4, 'arc2.bendDir in plane');

  const lastPrim = g.primitives[g.primitives.length - 1];
  const finalDir = lastPrim.kind === 'straight' ? lastPrim.direction : lastPrim.tEnd;
  assertVecNear(finalDir, [1, 0, 0], 1e-4, 'finalDir');

  const endFlange = g.flanges.find((f) => f.positionLabel === 'end');
  if (endFlange) {
    assertVecNear(endFlange.outwardNormal, [1, 0, 0], 1e-4, 'endFlange.outwardNormal');
  }

  return res;
}

test('Offset: modos angle (horizontal) e advance (vertical) retornam ao eixo +X e validam impossibilidades', () => {
  const horizAngle: OffsetPipeParams = {
    category: 'offset',
    outerDiameterMm: 100,
    offsetType: 'horizontal',
    horizontalOffsetMm: 300,
    verticalOffsetMm: 0,
    definitionMode: 'angle',
    bendAngleDeg: 45,
    bendRadiusMm: 150,
    entryLengthMm: 200,
    exitLengthMm: 200,
    startEnd: { endType: 'flange' },
    endEnd: { endType: 'flange' },
  };
  const theta = Math.PI / 4;
  const expectedLMid = (300 - 2 * 150 * (1 - Math.cos(theta))) / Math.sin(theta);
  const expectedAdvH = 200 + 200 + 2 * 150 * Math.sin(theta) + expectedLMid * Math.cos(theta);
  const resH = assertOffsetContinuityAndReturn(horizAngle, 300, 0, expectedAdvH);
  const gH = resH.geometry!.geometry3d;
  assert.deepEqual(
    gH.primitives.map((p) => p.kind),
    ['straight', 'arc', 'straight', 'arc', 'straight'],
  );
  const expectedTotalH = 200 + 200 + 2 * 150 * theta + expectedLMid;
  assertNear(gH.totalCenterlineLengthMm, expectedTotalH, 1e-2, 'totalCenterlineLengthMm');
  assert.ok(gH.dimensionAnchors.some((a) => a.code === 'HORIZONTAL_OFFSET' && a.value === 300));
  assert.ok(
    gH.dimensionAnchors.some((a) => a.code === 'OVERALL_ADVANCE' && Math.abs(a.value - expectedAdvH) < 1e-2),
  );

  const vertAdvance: OffsetPipeParams = {
    category: 'offset',
    outerDiameterMm: 76,
    offsetType: 'vertical',
    horizontalOffsetMm: 0,
    verticalOffsetMm: 300,
    definitionMode: 'advance',
    advanceMm: 400,
    bendRadiusMm: 150,
    entryLengthMm: 150,
    exitLengthMm: 150,
    startEnd: { endType: 'plain' },
    endEnd: { endType: 'flange' },
  };
  const resV = assertOffsetContinuityAndReturn(vertAdvance, 0, 300, 700);
  const gV = resV.geometry!.geometry3d;
  assert.deepEqual(
    gV.primitives.map((p) => p.kind),
    ['straight', 'arc', 'straight', 'arc', 'straight'],
  );
  assert.equal(gV.flanges.length, 1);
  assert.equal(gV.flanges[0].positionLabel, 'end');
  assert.ok(gV.dimensionAnchors.some((a) => a.code === 'VERTICAL_OFFSET' && a.value === 300));
  assert.ok(gV.dimensionAnchors.some((a) => a.code === 'OVERALL_ADVANCE' && Math.abs(a.value - 700) < 1e-2));

  // Desvio horizontal nulo -> erro
  const zeroOff = calculatePartGeometry({ ...horizAngle, horizontalOffsetMm: 0 });
  assert.equal(zeroOff.valid, false);
  assert.ok(zeroOff.issues.some((i) => i.code === 'ZERO_OFFSET'));

  // Deslocamento menor que o produzido pelos dois arcos -> erro
  const tooSmall = calculatePartGeometry({ ...horizAngle, horizontalOffsetMm: 20, bendAngleDeg: 60 });
  assert.equal(tooSmall.valid, false);
  assert.ok(tooSmall.issues.some((i) => i.code === 'OFFSET_TOO_SMALL_FOR_RADIUS_ANGLE'));

  // Avanço impossível para raio e deslocamento -> erro
  const impossibleAdv = calculatePartGeometry({ ...vertAdvance, advanceMm: 50, verticalOffsetMm: 200 });
  assert.equal(impossibleAdv.valid, false);
  assert.ok(impossibleAdv.issues.some((i) => i.code === 'IMPOSSIBLE_OFFSET_GEOMETRY'));
});

test('Offset: planos combinados 3D (sinais +/-), vários ângulos/raios e trecho intermediário nulo (lMid = 0)', () => {
  // Combinado 3D oblíquo (não alinhado aos eixos) com sinais mistos e negativos
  assertOffsetContinuityAndReturn(
    {
      category: 'offset',
      outerDiameterMm: 100,
      offsetType: 'combined',
      horizontalOffsetMm: 240,
      verticalOffsetMm: -180,
      definitionMode: 'angle',
      bendAngleDeg: 45,
      bendRadiusMm: 150,
      entryLengthMm: 200,
      exitLengthMm: 200,
      startEnd: { endType: 'flange' },
      endEnd: { endType: 'flange' },
    },
    240,
    -180,
  );

  assertOffsetContinuityAndReturn(
    {
      category: 'offset',
      outerDiameterMm: 88.9,
      offsetType: 'combined',
      horizontalOffsetMm: -160,
      verticalOffsetMm: 120,
      definitionMode: 'advance',
      advanceMm: 450,
      bendRadiusMm: 120,
      entryLengthMm: 120,
      exitLengthMm: 180,
      startEnd: { endType: 'plain' },
      endEnd: { endType: 'flange' },
    },
    -160,
    120,
    750,
  );

  // Variações de ângulo (15°, 30°, 60°, 90°) e raio (75, 120, 200)
  for (const [angleDeg, radiusMm, offsetMm] of [
    [15, 200, 120],
    [30, 120, 260],
    [60, 75, 320],
    [90, 120, 400],
  ] as const) {
    const rad = (angleDeg * Math.PI) / 180;
    const lMid = (offsetMm - 2 * radiusMm * (1 - Math.cos(rad))) / Math.sin(rad);
    const expectedX = 150 + 150 + 2 * radiusMm * Math.sin(rad) + lMid * Math.cos(rad);
    assertOffsetContinuityAndReturn(
      {
        category: 'offset',
        outerDiameterMm: 80,
        offsetType: 'horizontal',
        horizontalOffsetMm: offsetMm,
        verticalOffsetMm: 0,
        definitionMode: 'angle',
        bendAngleDeg: angleDeg,
        bendRadiusMm: radiusMm,
        entryLengthMm: 150,
        exitLengthMm: 150,
        startEnd: { endType: 'plain' },
        endEnd: { endType: 'plain' },
      },
      offsetMm,
      0,
      expectedX,
    );
  }

  // Caso limite lMid = 0 (offset exatamente igual a 2*R*(1 - cos(theta))): 4 primitivas sem reta central
  const exactLMidZeroOffset = 2 * 150 * (1 - Math.cos(Math.PI / 4));
  const resZeroMid = assertOffsetContinuityAndReturn(
    {
      category: 'offset',
      outerDiameterMm: 80,
      offsetType: 'vertical',
      horizontalOffsetMm: 0,
      verticalOffsetMm: exactLMidZeroOffset,
      definitionMode: 'angle',
      bendAngleDeg: 45,
      bendRadiusMm: 150,
      entryLengthMm: 200,
      exitLengthMm: 200,
      startEnd: { endType: 'flange' },
      endEnd: { endType: 'flange' },
    },
    0,
    exactLMidZeroOffset,
    400 + 2 * 150 * Math.sin(Math.PI / 4),
  );
  assert.deepEqual(
    resZeroMid.geometry!.geometry3d.primitives.map((p) => p.kind),
    ['straight', 'arc', 'arc', 'straight'],
  );
});

test('Validação de colisão 3D: elimina falsos positivos em arcos curtos e detecta colisões reais', () => {
  // 1. Reprodução exata do falso positivo da Fase 3 (Offset advance=500, dz=220, R=120, OD=80 -> arco curto ~49.85 mm < OD 80 mm)
  const shortArcOffset: OffsetPipeParams = {
    category: 'offset',
    outerDiameterMm: 80,
    offsetType: 'vertical',
    horizontalOffsetMm: 0,
    verticalOffsetMm: 220,
    definitionMode: 'advance',
    advanceMm: 500,
    bendRadiusMm: 120,
    entryLengthMm: 100,
    exitLengthMm: 100,
    startEnd: { endType: 'flange' },
    endEnd: { endType: 'flange' },
  };
  assertOffsetContinuityAndReturn(shortArcOffset, 0, 220, 700);

  // 2. Trechos retos consecutivos separados por arco curto válido (25° e 90° justo e 135° obtuso) -> NÃO é colisão
  const gentleShortArcBend: BendPipeParams = {
    category: 'bend',
    outerDiameterMm: 100,
    entryLengthMm: 300,
    exitLengthMm: 300,
    legDimensionMode: 'tangent_length',
    bendAngleDeg: 25,
    bendRadiusMm: 100, // comprimento do arco = 43.6 mm < OD 100 mm
    initialDirection: '+X',
    bendDirection: '+Z',
    startEnd: { endType: 'plain' },
    endEnd: { endType: 'plain' },
  };
  assert.equal(calculatePartGeometry(gentleShortArcBend).valid, true);

  const tight90Bend: BendPipeParams = {
    ...gentleShortArcBend,
    bendAngleDeg: 90,
    bendRadiusMm: 65, // corda entre pStart e pEnd = 65*sqrt(2) = 91.92 mm < OD 100 mm, mas R=65 > r=50
  };
  assert.equal(calculatePartGeometry(tight90Bend).valid, true);

  const obtuse135Bend: BendPipeParams = {
    ...gentleShortArcBend,
    bendAngleDeg: 135,
    bendRadiusMm: 60, // R=60 > r=50; arcos/raios divergem após a curva sem colidir
  };
  assert.equal(calculatePartGeometry(obtuse135Bend).valid, true);

  // 3. Geometria multi-curvas válida com arcos curtos (duplo desvio em S sem retorno >= 90°)
  const validMultiShortBend: CompositePipeParams = {
    category: 'composite',
    outerDiameterMm: 100,
    inputMode: 'sequential_steps',
    initialDirection: '+X',
    legs: [],
    steps: [
      { stepType: 'straight', lengthMm: 200 },
      { stepType: 'bend', bendAngleDeg: 20, bendRadiusMm: 100, direction: '+Z' },
      { stepType: 'straight', lengthMm: 20 },
      { stepType: 'bend', bendAngleDeg: 20, bendRadiusMm: 100, direction: '-Z' },
      { stepType: 'straight', lengthMm: 200 },
    ],
    startEnd: { endType: 'plain' },
    endEnd: { endType: 'plain' },
  };
  assert.equal(calculatePartGeometry(validMultiShortBend).valid, true);

  // 4. Segmentos não consecutivos que realmente se cruzam -> DEVE rejeitar com SELF_INTERSECTION_3D
  const crossingPipe: CompositePipeParams = {
    category: 'composite',
    outerDiameterMm: 100,
    inputMode: 'sequential_steps',
    initialDirection: '+X',
    legs: [],
    steps: [
      { stepType: 'straight', lengthMm: 400 },
      { stepType: 'bend', bendAngleDeg: 90, bendRadiusMm: 100, direction: '+Z' },
      { stepType: 'straight', lengthMm: 200 },
      { stepType: 'bend', bendAngleDeg: 90, bendRadiusMm: 100, direction: '-X' },
      { stepType: 'straight', lengthMm: 150 },
      { stepType: 'bend', bendAngleDeg: 90, bendRadiusMm: 100, direction: '-Z' },
      { stepType: 'straight', lengthMm: 500 }, // atravessa o trecho inicial em z = 0
    ],
    startEnd: { endType: 'plain' },
    endEnd: { endType: 'plain' },
  };
  const crossingRes = calculatePartGeometry(crossingPipe);
  assert.equal(crossingRes.valid, false);
  assert.ok(crossingRes.issues.some((i) => i.code === 'SELF_INTERSECTION_3D'));

  // 5. Segmentos paralelos com distância < pipeOd (70 mm < OD 100 mm) -> DEVE rejeitar com SELF_INTERSECTION_3D
  const parallelTooClose: CompositePipeParams = {
    category: 'composite',
    outerDiameterMm: 100,
    inputMode: 'sequential_steps',
    initialDirection: '+X',
    legs: [],
    steps: [
      { stepType: 'straight', lengthMm: 300 },
      { stepType: 'bend', bendAngleDeg: 90, bendRadiusMm: 80, direction: '+Z' },
      { stepType: 'straight', lengthMm: 200 },
      { stepType: 'bend', bendAngleDeg: 90, bendRadiusMm: 80, direction: '-X' },
      { stepType: 'straight', lengthMm: 250 },
      { stepType: 'bend', bendAngleDeg: 90, bendRadiusMm: 80, direction: '-Z' },
      { stepType: 'straight', lengthMm: 130 }, // z cai de 360 -> 230 -> 150 (com bend seguinte fica a 70 mm)
      { stepType: 'bend', bendAngleDeg: 90, bendRadiusMm: 80, direction: '+X' },
      { stepType: 'straight', lengthMm: 250 }, // paralelo ao trecho inicial em z = 70 mm (< OD 100 mm)
    ],
    startEnd: { endType: 'plain' },
    endEnd: { endType: 'plain' },
  };
  const parallelCloseRes = calculatePartGeometry(parallelTooClose);
  assert.equal(parallelCloseRes.valid, false);
  assert.ok(parallelCloseRes.issues.some((i) => i.code === 'SELF_INTERSECTION_3D'));

  // 6. Segmentos paralelos com distância > pipeOd (140 mm > OD 100 mm) -> NÃO é colisão
  const parallelSafe: CompositePipeParams = {
    ...parallelTooClose,
    steps: [
      { stepType: 'straight', lengthMm: 300 },
      { stepType: 'bend', bendAngleDeg: 90, bendRadiusMm: 80, direction: '+Z' },
      { stepType: 'straight', lengthMm: 200 },
      { stepType: 'bend', bendAngleDeg: 90, bendRadiusMm: 80, direction: '-X' },
      { stepType: 'straight', lengthMm: 250 },
      { stepType: 'bend', bendAngleDeg: 90, bendRadiusMm: 80, direction: '-Z' },
      { stepType: 'straight', lengthMm: 60 }, // paralelo final em z = 140 mm (> OD 100 mm)
      { stepType: 'bend', bendAngleDeg: 90, bendRadiusMm: 80, direction: '+X' },
      { stepType: 'straight', lengthMm: 150 },
    ],
  };
  assert.equal(calculatePartGeometry(parallelSafe).valid, true);
});

test('Diagonal Cut e Straight com cortes diagonais: extreme_tip, centerline e validação de comprimento', () => {
  const diagStartTip: DiagonalCutPipeParams = {
    category: 'diagonal_cut',
    lengthMm: 900,
    outerDiameterMm: 100,
    cutEnd: 'start',
    diagonalCut: {
      angleDeg: 45,
      orientation: 'top',
      lengthReference: 'extreme_tip',
    },
    oppositeEnd: { endType: 'plain' },
  };
  const resTip = calculatePartGeometry(diagStartTip);
  assert.equal(resTip.valid, true);
  assert.ok(resTip.geometry);
  assertAllNumbersFinite(resTip.geometry);
  assert.equal(resTip.geometry.geometry3d.category, 'diagonal_cut');
  // Em extreme_tip com OD=100 (R=50) e 45°: pStart desloca +50mm e comprimento da linha de centro é 850mm
  assert.deepEqual(resTip.geometry.geometry3d.startPoint, [50, 0, 0]);
  assert.deepEqual(resTip.geometry.geometry3d.endPoint, [900, 0, 0]);
  assert.equal(resTip.geometry.geometry3d.totalCenterlineLengthMm, 850);

  const diagCenterline: DiagonalCutPipeParams = {
    ...diagStartTip,
    diagonalCut: {
      angleDeg: 45,
      orientation: 'bottom',
      lengthReference: 'centerline',
    },
  };
  const resCl = calculatePartGeometry(diagCenterline);
  assert.equal(resCl.valid, true);
  assert.ok(resCl.geometry);
  assert.deepEqual(resCl.geometry.geometry3d.startPoint, [0, 0, 0]);
  assert.deepEqual(resCl.geometry.geometry3d.endPoint, [900, 0, 0]);
  assert.equal(resCl.geometry.geometry3d.totalCenterlineLengthMm, 900);

  // Tubo reto com dois cortes diagonais nas extremidades
  const dualCut: StraightPipeParams = {
    category: 'straight',
    lengthMm: 1000,
    outerDiameterMm: 100,
    startEnd: {
      endType: 'diagonal_cut',
      diagonalCut: { angleDeg: 45, orientation: 'top', lengthReference: 'extreme_tip' },
    },
    endEnd: {
      endType: 'diagonal_cut',
      diagonalCut: { angleDeg: 45, orientation: 'bottom', lengthReference: 'extreme_tip' },
    },
  };
  const resDual = calculatePartGeometry(dualCut);
  assert.equal(resDual.valid, true);
  assert.ok(resDual.geometry);
  assertAllNumbersFinite(resDual.geometry);
  assert.equal(resDual.geometry.geometry3d.totalCenterlineLengthMm, 900);

  // Corte diagonal maior que comprimento do tubo -> rejeitado
  const tooShort = calculatePartGeometry({ ...dualCut, lengthMm: 120 });
  assert.equal(tooShort.valid, false);
  assert.ok(tooShort.issues.some((i) => i.code === 'DIAGONAL_CUT_EXCEEDS_LENGTH'));

  // Ângulo fora de (0, 89) -> rejeitado
  const badAngle = calculatePartGeometry({
    ...diagStartTip,
    diagonalCut: { angleDeg: 90, orientation: 'top', lengthReference: 'extreme_tip' },
  });
  assert.equal(badAngle.valid, false);
  assert.ok(badAngle.issues.some((i) => i.code === 'INVALID_CUT_ANGLE'));
});

test('Bend: modo tangent_length com preset de raio e rejeição de preset inexistente ou perna menor que recuo', () => {
  const bendPreset: BendPipeParams = {
    category: 'bend',
    outerDiameterMm: 76,
    entryLengthMm: 250,
    exitLengthMm: 350,
    legDimensionMode: 'tangent_length',
    bendAngleDeg: 90,
    bendRadiusPresetId: 1,
    initialDirection: '+X',
    bendDirection: '+Y',
    startEnd: { endType: 'flange' },
    endEnd: { endType: 'plain' },
  };
  const resPreset = calculatePartGeometry(bendPreset, { presetRadiusMap: { 1: 114 } });
  assert.equal(resPreset.valid, true);
  assert.ok(resPreset.geometry);
  assertAllNumbersFinite(resPreset.geometry);
  const expectedLen = 250 + 350 + (Math.PI / 2) * 114;
  assert.ok(Math.abs(resPreset.geometry.geometry3d.totalCenterlineLengthMm - expectedLen) < 1e-2);

  const missingPreset = calculatePartGeometry({ ...bendPreset, bendRadiusPresetId: 999 });
  assert.equal(missingPreset.valid, false);
  assert.ok(missingPreset.issues.some((i) => i.code === 'PRESET_NOT_FOUND'));

  const shortLeg = calculatePartGeometry({
    ...bendPreset,
    legDimensionMode: 'centerline_to_end',
    entryLengthMm: 80,
    bendRadiusMm: 150,
    bendRadiusPresetId: null,
  });
  assert.equal(shortLeg.valid, false);
  assert.ok(shortLeg.issues.some((i) => i.code === 'LEG_SHORTER_THAN_SETBACK'));
});
