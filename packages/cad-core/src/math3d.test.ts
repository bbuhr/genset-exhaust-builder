import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DIRECTION_MAP,
  EPS,
  Vec3,
  anyPerpendicular,
  rotateRodrigues,
  round4,
  round6,
  segmentSegmentClosestPoints3D,
  segmentSegmentDistance3D,
} from './math3d.ts';

test('Vec3: operações vetoriais básicas, norma, normalização e erro em vetor nulo', () => {
  const a = new Vec3(3, 4, 0);
  const b = new Vec3(1, -2, 5);

  assert.deepEqual(a.add(b).toTuple(), [4, 2, 5]);
  assert.deepEqual(a.sub(b).toTuple(), [2, 6, -5]);
  assert.deepEqual(a.scale(2).toTuple(), [6, 8, 0]);
  const neg = a.neg();
  assert.equal(neg.x, -3);
  assert.equal(neg.y, -4);
  assert.equal(neg.z === 0, true);
  assert.equal(a.dot(b), -5);
  assert.equal(a.normSq(), 25);
  assert.equal(a.norm(), 5);

  const unit = a.normalized();
  assert.ok(Math.abs(unit.norm() - 1) < EPS);
  assert.deepEqual(unit.toTuple(), [0.6, 0.8, 0]);

  const cross = new Vec3(1, 0, 0).cross(new Vec3(0, 1, 0));
  assert.deepEqual(cross.toTuple(), [0, 0, 1]);

  assert.throws(() => new Vec3(0, 0, 0).normalized());
});

test('round4, round6 e DIRECTION_MAP possuem precisão e ortonormalidade esperadas', () => {
  assert.equal(round4(12.34567), 12.3457);
  assert.equal(round6(1.23456789), 1.234568);

  const axes = Object.values(DIRECTION_MAP);
  assert.equal(axes.length, 6);
  for (const v of axes) {
    assert.ok(Math.abs(v.norm() - 1) < EPS);
  }
  assert.deepEqual(DIRECTION_MAP['+X'].add(DIRECTION_MAP['-X']).toTuple(), [0, 0, 0]);
  assert.deepEqual(DIRECTION_MAP['+Y'].add(DIRECTION_MAP['-Y']).toTuple(), [0, 0, 0]);
  assert.deepEqual(DIRECTION_MAP['+Z'].add(DIRECTION_MAP['-Z']).toTuple(), [0, 0, 0]);
});

test('rotateRodrigues gira corretamente preservando módulo', () => {
  const v = new Vec3(2, 0, 0);
  const zAxis = new Vec3(0, 0, 1);

  const rot90 = rotateRodrigues(v, zAxis, Math.PI / 2);
  assert.deepEqual(rot90.toTuple(), [0, 2, 0]);
  assert.ok(Math.abs(rot90.norm() - 2) < EPS);

  const rot180 = rotateRodrigues(v, zAxis, Math.PI);
  assert.deepEqual(rot180.toTuple(), [-2, 0, 0]);
});

test('anyPerpendicular retorna vetor unitário ortogonal inclusive próximo a +Z/-Z', () => {
  for (const input of [
    new Vec3(1, 0, 0),
    new Vec3(0, 1, 0),
    new Vec3(0, 0, 1),
    new Vec3(0, 0, -1),
    new Vec3(1.5, -2.3, 4.1),
  ]) {
    const perp = anyPerpendicular(input);
    assert.ok(Math.abs(perp.norm() - 1) < EPS);
    assert.ok(Math.abs(perp.dot(input.normalized())) < EPS);
  }
});

test('segmentSegmentDistance3D calcula distâncias entre segmentos paralelos, concorrentes, reversos e degenerados', () => {
  // Segmentos reversos ortogonais separados de 25 mm em Z
  const dSkew = segmentSegmentDistance3D(
    new Vec3(0, 0, 0),
    new Vec3(100, 0, 0),
    new Vec3(50, -50, 25),
    new Vec3(50, 50, 25),
  );
  assert.ok(Math.abs(dSkew - 25) < EPS);

  // Segmentos concorrentes no mesmo plano
  const dCross = segmentSegmentDistance3D(
    new Vec3(0, 0, 0),
    new Vec3(10, 10, 0),
    new Vec3(0, 10, 0),
    new Vec3(10, 0, 0),
  );
  assert.ok(Math.abs(dCross) < EPS);

  // Segmentos paralelos deslocados de 40 mm
  const dParallel = segmentSegmentDistance3D(
    new Vec3(0, 0, 0),
    new Vec3(100, 0, 0),
    new Vec3(20, 40, 0),
    new Vec3(80, 40, 0),
  );
  assert.ok(Math.abs(dParallel - 40) < EPS);

  // Dois pontos degenerados
  const dPoints = segmentSegmentDistance3D(
    new Vec3(0, 0, 0),
    new Vec3(0, 0, 0),
    new Vec3(3, 4, 0),
    new Vec3(3, 4, 0),
  );
  assert.ok(Math.abs(dPoints - 5) < EPS);
});

test('segmentSegmentClosestPoints3D retorna distância e parâmetros normalizados s, t exatos', () => {
  // Segmentos reversos ortogonais que se cruzam no ponto médio (s=0.5, t=0.5) separados de 25 mm em Z
  const skew = segmentSegmentClosestPoints3D(
    new Vec3(0, 0, 0),
    new Vec3(100, 0, 0),
    new Vec3(50, -50, 25),
    new Vec3(50, 50, 25),
  );
  assert.ok(Math.abs(skew.dist - 25) < EPS);
  assert.ok(Math.abs(skew.s - 0.5) < EPS);
  assert.ok(Math.abs(skew.t - 0.5) < EPS);

  // Segmentos separados por extremidades (s=1, t=0)
  const endpoints = segmentSegmentClosestPoints3D(
    new Vec3(-100, 0, 0),
    new Vec3(0, 0, 0),
    new Vec3(30, 40, 0),
    new Vec3(130, 80, 0),
  );
  assert.ok(Math.abs(endpoints.dist - 50) < EPS);
  assert.ok(Math.abs(endpoints.s - 1) < EPS);
  assert.ok(Math.abs(endpoints.t - 0) < EPS);
});
