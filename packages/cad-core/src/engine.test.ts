import assert from 'node:assert/strict';
import test from 'node:test';

import { exportEntitiesToDxf } from './dxfExporter.ts';
import { calculatePartGeometry } from './engine.ts';
import { buildTechnicalSheet } from './sheetLayout.ts';
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_LAYERS,
  type BendPipeParams,
  type CompositePipeParams,
  type DiagonalCutPipeParams,
  type OffsetPipeParams,
  type PartRecord,
  type StraightPipeParams,
} from './types.ts';

test('Caso 1, 2 e 3 (Seção 16): Tubos retos flangeados 3200, 2650 e 630 mm', () => {
  for (const lengthMm of [3200, 2650, 630]) {
    const params: StraightPipeParams = {
      category: 'straight',
      lengthMm,
      startEnd: { endType: 'flange' },
      endEnd: { endType: 'flange' },
    };
    const res = calculatePartGeometry(params);
    assert.equal(res.valid, true);
    assert.ok(res.geometry);
    assert.equal(res.geometry.geometry3d.totalCenterlineLengthMm, lengthMm);
    assert.equal(res.geometry.geometry3d.isGenericPipeOd, true);
    assert.equal(res.geometry.geometry3d.flanges.length, 2);

    const anchorCodes = new Set(res.geometry.geometry3d.dimensionAnchors.map((a) => a.code));
    assert.ok(anchorCodes.has('OVERALL_LENGTH'));
    assert.ok(!anchorCodes.has('PIPE_OD'), 'Não deve inventar cota de diâmetro em tubo genérico');

    const front = res.geometry.projections.FRONT;
    assert.ok(front.dimensions.some((d) => d.text === String(lengthMm)));
    assert.equal(front.entities.filter((e) => e.layer === 'FLANGES').length, 2);
  }
});

test('Caso 4 (Seção 16): Tubo com extremidade diagonal e comprimento de 800 mm', () => {
  const params: DiagonalCutPipeParams = {
    category: 'diagonal_cut',
    lengthMm: 800,
    cutEnd: 'end',
    diagonalCut: {
      angleDeg: 45,
      orientation: 'top',
      lengthReference: 'extreme_tip',
    },
    oppositeEnd: { endType: 'flange' },
  };
  const res = calculatePartGeometry(params);
  assert.equal(res.valid, true);
  assert.ok(res.geometry);
  const front = res.geometry.projections.FRONT;
  const geomLines = front.entities.filter((e) => e.layer === 'GEOMETRIA' && e.entityType === 'line');
  assert.ok(geomLines.length >= 3);
  assert.ok(front.dimensions.some((d) => d.text === '800'));
  assert.ok(front.dimensions.some((d) => d.text === '45°'));
});

test('Caso 5 (Seção 16): Tubo com curva de 90° e segmento reto (2650 / 118 mm)', () => {
  const params: BendPipeParams = {
    category: 'bend',
    outerDiameterMm: 76,
    entryLengthMm: 118,
    exitLengthMm: 2650,
    legDimensionMode: 'centerline_to_end',
    bendAngleDeg: 90,
    bendRadiusMm: 95,
    initialDirection: '-Z',
    bendDirection: '+X',
    startEnd: { endType: 'flange' },
    endEnd: { endType: 'flange' },
  };
  const res = calculatePartGeometry(params);
  assert.equal(res.valid, true);
  assert.ok(res.geometry);
  const arcs = res.geometry.projections.FRONT.entities.filter(
    (e) => e.layer === 'GEOMETRIA' && e.entityType === 'arc',
  );
  assert.equal(arcs.length, 2);
  assert.ok(res.geometry.projections.FRONT.dimensions.some((d) => d.text === '2650'));
  assert.ok(res.geometry.projections.FRONT.dimensions.some((d) => d.text === '118'));
});

test('Caso 6 (Seção 16): Conjunto com vistas frontal e superior (3000 / 118 mm)', () => {
  const params: CompositePipeParams = {
    category: 'composite',
    outerDiameterMm: 76,
    inputMode: 'centerline_legs',
    initialDirection: '-Z',
    legs: [
      { direction: '-Z', lengthMm: 118, bendRadiusToNextMm: 95 },
      { direction: '+X', lengthMm: 3000, bendRadiusToNextMm: 95 },
      { direction: '-Y', lengthMm: 118 },
    ],
    steps: [],
    startEnd: { endType: 'flange' },
    endEnd: { endType: 'flange' },
  };
  const res = calculatePartGeometry(params);
  assert.equal(res.valid, true);
  assert.ok(res.geometry);
  assert.ok(res.geometry.recommendedViews.includes('FRONT'));
  assert.ok(res.geometry.recommendedViews.includes('TOP'));
  assert.ok(res.geometry.recommendedViews.includes('ISOMETRIC'));
  assert.ok(res.geometry.projections.TOP.dimensions.some((d) => d.text === '3000'));
  for (const dim of res.geometry.projections.FRONT.dimensions) {
    if (dim.dimType === 'linear' && dim.orientation === 'vertical') {
      const geomXs = res.geometry.projections.FRONT.entities
        .filter((e) => e.layer !== 'COTAS' && e.entityType === 'line')
        .flatMap((e) => (e.entityType === 'line' ? [e.x1, e.x2] : []));
      const minG = Math.min(...geomXs);
      const maxG = Math.max(...geomXs);
      const xDim = dim.dimLineP1[0];
      assert.ok(xDim < minG - 50 || xDim > maxG + 50, `Cota vertical ${dim.text} (${xDim}) deve ficar fora dos limites da peça [${minG}, ${maxG}]`);
    }
  }
});

test('Caso 7 (Seção 16): Peça com flange especificado e furos PCD', () => {
  const params: StraightPipeParams = {
    category: 'straight',
    lengthMm: 1200,
    outerDiameterMm: 114.3,
    startEnd: {
      endType: 'flange',
      flange: {
        thicknessMm: 16,
        outerDiameterMm: 220,
        boltCount: 8,
        boltHoleDiameterMm: 18,
        boltCircleDiameterMm: 180,
      },
    },
    endEnd: { endType: 'plain' },
  };
  const res = calculatePartGeometry(params);
  assert.equal(res.valid, true);
  assert.ok(res.geometry);
  const leftCircles = res.geometry.projections.LEFT_SIDE.entities.filter(
    (e) => e.layer === 'FLANGES' && e.entityType === 'circle',
  );
  // 1 círculo externo + 8 furos
  assert.equal(leftCircles.length, 9);
});

test('Tubos com desvio horizontal e combinado validados corretamente', () => {
  const params: OffsetPipeParams = {
    category: 'offset',
    outerDiameterMm: 100,
    offsetType: 'combined',
    horizontalOffsetMm: 240,
    verticalOffsetMm: 180,
    definitionMode: 'angle',
    bendAngleDeg: 45,
    bendRadiusMm: 150,
    entryLengthMm: 200,
    exitLengthMm: 200,
    startEnd: { endType: 'flange' },
    endEnd: { endType: 'flange' },
  };
  const res = calculatePartGeometry(params);
  assert.equal(res.valid, true);
  assert.ok(res.geometry);
  assert.equal(res.geometry.geometry3d.primitives.length, 5);
});

test('Validação rigorosa rejeita ausência de raio, dimensões negativas e colisão 3D', () => {
  // 1. Sem raio de curvatura -> erro explícito (não inventa raio)
  const noRadius: BendPipeParams = {
    category: 'bend',
    entryLengthMm: 400,
    exitLengthMm: 400,
    legDimensionMode: 'centerline_to_end',
    bendAngleDeg: 90,
    bendRadiusMm: null,
    initialDirection: '+X',
    bendDirection: '+Z',
    startEnd: { endType: 'plain' },
    endEnd: { endType: 'plain' },
  };
  const r1 = calculatePartGeometry(noRadius);
  assert.equal(r1.valid, false);
  assert.ok(r1.issues.some((i) => i.code === 'MISSING_BEND_RADIUS'));

  // 2. Comprimento negativo
  const negPipe: StraightPipeParams = {
    category: 'straight',
    lengthMm: -500,
    startEnd: { endType: 'plain' },
    endEnd: { endType: 'plain' },
  };
  const r2 = calculatePartGeometry(negPipe);
  assert.equal(r2.valid, false);
  assert.ok(r2.issues.some((i) => i.code === 'NEGATIVE_DIMENSION'));

  // 3. Autointerseção 3D (laço fechado voltando sobre si mesmo)
  const loopPipe: CompositePipeParams = {
    category: 'composite',
    outerDiameterMm: 100,
    inputMode: 'centerline_legs',
    initialDirection: '+X',
    legs: [
      { direction: '+X', lengthMm: 500, bendRadiusToNextMm: 120 },
      { direction: '+Z', lengthMm: 260, bendRadiusToNextMm: 120 },
      { direction: '-X', lengthMm: 500, bendRadiusToNextMm: 120 },
      { direction: '-Z', lengthMm: 320 },
    ],
    steps: [],
    startEnd: { endType: 'plain' },
    endEnd: { endType: 'plain' },
  };
  const r3 = calculatePartGeometry(loopPipe);
  assert.equal(r3.valid, false);
  assert.ok(r3.issues.some((i) => i.code === 'SELF_INTERSECTION_3D'));
});

test('Geração de Prancha e Exportação DXF contêm todos os layers CAD e entidades válidas', () => {
  const part: PartRecord = {
    id: 1,
    projectId: 1,
    partNumber: 'TB-01',
    name: 'Tubo Reto 3200',
    category: 'straight',
    quantity: 1,
    parameters: {
      category: 'straight',
      lengthMm: 3200,
      startEnd: { endType: 'flange' },
      endEnd: { endType: 'flange' },
    },
    dimensionOffsets: {},
    notes: '',
    createdAt: '',
    updatedAt: '',
  };

  const sheet = buildTechnicalSheet({
    format: 'A3',
    orientation: 'landscape',
    parts: [part],
    bomItems: [
      { code: 'MAT-01', description: 'Parafuso sextavado M12 x 40', quantity: 16, unit: 'UN', notes: '' },
    ],
    includeBom: true,
    titleBlock: {
      company: 'Engenharia Teste',
      client: 'Cliente A',
      project: 'PRJ-01',
      description: 'Tubo Escapamento',
      author: 'Eng. Silva',
      reviewer: 'Eng. Costa',
      date: '2026-12-02',
      scale: '1:20',
      sheetNumber: '01/01',
      revision: '00',
    },
    appSettings: DEFAULT_APP_SETTINGS,
    presetRadiusMap: {},
  });

  assert.equal(sheet.validPartsCount, 1);
  const dxf = exportEntitiesToDxf(sheet.entities, DEFAULT_LAYERS, sheet.widthMm, sheet.heightMm);
  assert.ok(dxf.includes('AC1009'));
  assert.ok(dxf.includes('$INSUNITS'));
  for (const layerName of Object.keys(DEFAULT_LAYERS)) {
    assert.ok(dxf.includes(layerName), `Layer ${layerName} deve existir no DXF`);
  }
  assert.ok(dxf.includes('3200'));
  assert.ok(dxf.includes('01 PÇ'));
  assert.ok(dxf.includes('EOF'));
});
