import { EPS, Vec3, round4, round6 } from '../math3d.ts';
import type { OffsetPipeParams } from '../types.ts';
import { validateBendRadius, validateEndSpec, validatePositive } from '../validators.ts';
import {
  advanceArc,
  appendFlangeAnchors,
  buildFlange3D,
  resolveBendRadiusInput,
  type BuilderContext,
} from './shared.ts';

export function buildOffsetGeometry(op: OffsetPipeParams, ctx: BuilderContext): boolean {
  const {
    pipeOdUser,
    effectiveOd,
    pipeRadius,
    repCfg,
    presetRadiusMap,
    primitives,
    flanges,
    anchors,
    issues,
  } = ctx;

  validatePositive(op.entryLengthMm, 'entryLengthMm', 'Trecho reto inicial', issues, true);
  validatePositive(op.exitLengthMm, 'exitLengthMm', 'Trecho reto final', issues, true);
  const radius = resolveBendRadiusInput(
    op.bendRadiusMm,
    op.bendRadiusPresetId,
    'bendRadiusMm',
    presetRadiusMap,
    issues,
  );
  validateBendRadius(radius, pipeRadius, 'bendRadiusMm', issues);
  validateEndSpec(op.startEnd, 'startEnd', pipeOdUser, effectiveOd, repCfg, issues);
  validateEndSpec(op.endEnd, 'endEnd', pipeOdUser, effectiveOd, repCfg, issues);

  const dy = op.offsetType === 'horizontal' || op.offsetType === 'combined' ? op.horizontalOffsetMm : 0;
  const dz = op.offsetType === 'vertical' || op.offsetType === 'combined' ? op.verticalOffsetMm : 0;

  if (op.offsetType === 'horizontal' && Math.abs(dy) <= EPS) {
    issues.push({
      severity: 'error',
      code: 'ZERO_OFFSET',
      field: 'horizontalOffsetMm',
      message: 'Desvio horizontal exige deslocamento diferente de zero.',
    });
  }
  if (op.offsetType === 'vertical' && Math.abs(dz) <= EPS) {
    issues.push({
      severity: 'error',
      code: 'ZERO_OFFSET',
      field: 'verticalOffsetMm',
      message: 'Desvio vertical exige deslocamento diferente de zero.',
    });
  }
  if (op.offsetType === 'combined' && Math.hypot(dy, dz) <= EPS) {
    issues.push({
      severity: 'error',
      code: 'ZERO_OFFSET',
      field: 'horizontalOffsetMm',
      message: 'Desvio combinado exige ao menos um deslocamento não nulo.',
    });
  }

  if (issues.some((i) => i.severity === 'error') || radius === null) {
    return false;
  }

  const offsetMag = Math.hypot(dy, dz);
  const offsetDir = new Vec3(0, dy / offsetMag, dz / offsetMag);
  const tIn = new Vec3(1, 0, 0);
  const refU = offsetDir;

  let thetaDeg: number;
  let lMid: number;

  if (op.definitionMode === 'angle') {
    if (op.bendAngleDeg === null || op.bendAngleDeg === undefined || op.bendAngleDeg <= 0 || op.bendAngleDeg > 90) {
      issues.push({
        severity: 'error',
        code: 'INVALID_OFFSET_ANGLE',
        field: 'bendAngleDeg',
        message: 'Ângulo do desvio deve estar entre 0° e 90°.',
      });
      return false;
    }
    thetaDeg = op.bendAngleDeg;
    const thetaRad = (thetaDeg * Math.PI) / 180;
    const hArcs = 2 * radius * (1 - Math.cos(thetaRad));
    if (offsetMag < hArcs - EPS) {
      issues.push({
        severity: 'error',
        code: 'OFFSET_TOO_SMALL_FOR_RADIUS_ANGLE',
        field: 'bendRadiusMm',
        message: `Deslocamento (${offsetMag.toFixed(2)} mm) é menor que o mínimo produzido por duas curvas de ${thetaDeg}° com raio ${radius.toFixed(2)} mm (${hArcs.toFixed(2)} mm).`,
      });
      return false;
    }
    lMid = Math.max(0, (offsetMag - hArcs) / Math.sin(thetaRad));
  } else {
    if (op.advanceMm === null || op.advanceMm === undefined || op.advanceMm <= 0) {
      issues.push({
        severity: 'error',
        code: 'INVALID_OFFSET_ADVANCE',
        field: 'advanceMm',
        message: 'Avanço axial do desvio deve ser maior que zero.',
      });
      return false;
    }
    const advance = op.advanceMm;
    const discSq = (advance / 2) ** 2 + (offsetMag / 2 - radius) ** 2;
    if (discSq < radius * radius - EPS) {
      issues.push({
        severity: 'error',
        code: 'IMPOSSIBLE_OFFSET_GEOMETRY',
        field: 'advanceMm',
        message: `Geometria de desvio impossível para avanço (${advance.toFixed(2)} mm), deslocamento (${offsetMag.toFixed(2)} mm) e raio (${radius.toFixed(2)} mm).`,
      });
      return false;
    }
    const dDist = Math.sqrt(Math.max(radius * radius, discSq));
    lMid = 2 * Math.sqrt(Math.max(0, dDist * dDist - radius * radius));
    const beta = Math.atan2(offsetMag / 2 - radius, advance / 2);
    const ratio = Math.max(-1, Math.min(1, radius / dDist));
    const thetaRad = Math.PI / 2 + beta - Math.acos(ratio);
    thetaDeg = (thetaRad * 180) / Math.PI;
    if (thetaDeg <= 0 || thetaDeg > 90 + 1e-4) {
      issues.push({
        severity: 'error',
        code: 'OFFSET_ANGLE_OUT_OF_RANGE',
        field: 'advanceMm',
        message: `Ângulo resultante do desvio (${thetaDeg.toFixed(2)}°) excede (0°, 90°].`,
      });
      return false;
    }
  }

  let pos = new Vec3(0, 0, 0);
  const pStartGlobal = pos;
  let idx = 0;

  if (op.entryLengthMm > EPS) {
    const pNext = pos.add(tIn.scale(op.entryLengthMm));
    primitives.push({
      kind: 'straight',
      index: idx++,
      pStart: pos.toTuple(),
      pEnd: pNext.toTuple(),
      direction: tIn.toTuple(),
      lengthMm: round6(op.entryLengthMm),
      startCutAngleDeg: 0,
      endCutAngleDeg: 0,
    });
    pos = pNext;
  }

  const arc1 = advanceArc(idx++, pos, tIn, refU, offsetDir, radius, thetaDeg);
  primitives.push(arc1.prim);
  pos = arc1.pos;
  const tMid = arc1.tEnd;

  if (lMid > EPS) {
    const pNext = pos.add(tMid.scale(lMid));
    primitives.push({
      kind: 'straight',
      index: idx++,
      pStart: pos.toTuple(),
      pEnd: pNext.toTuple(),
      direction: tMid.toTuple(),
      lengthMm: round6(lMid),
      startCutAngleDeg: 0,
      endCutAngleDeg: 0,
    });
    pos = pNext;
  }

  const planeNormal = tIn.cross(offsetDir).normalized();
  const bendDir2 = tMid.cross(planeNormal).normalized();
  const arc2 = advanceArc(idx++, pos, tMid, arc1.refU, bendDir2, radius, thetaDeg);
  primitives.push(arc2.prim);
  pos = arc2.pos;
  const tOut = arc2.tEnd;

  if (op.exitLengthMm > EPS) {
    const pNext = pos.add(tOut.scale(op.exitLengthMm));
    primitives.push({
      kind: 'straight',
      index: idx++,
      pStart: pos.toTuple(),
      pEnd: pNext.toTuple(),
      direction: tOut.toTuple(),
      lengthMm: round6(op.exitLengthMm),
      startCutAngleDeg: 0,
      endCutAngleDeg: 0,
    });
    pos = pNext;
  }

  if (op.startEnd.endType === 'flange') {
    flanges.push(
      buildFlange3D('start', pStartGlobal, tIn.neg(), op.startEnd.flange, pipeOdUser, effectiveOd, repCfg),
    );
  }
  if (op.endEnd.endType === 'flange') {
    flanges.push(
      buildFlange3D('end', pos, tOut, op.endEnd.flange, pipeOdUser, effectiveOd, repCfg),
    );
  }

  anchors.push({
    code: 'OVERALL_ADVANCE',
    label: 'Comprimento Axial Total',
    dimType: 'linear',
    value: round4(pos.x - pStartGlobal.x),
    unit: 'mm',
    p1_3d: pStartGlobal.toTuple(),
    p2_3d: [pos.x, pStartGlobal.y, pStartGlobal.z],
  });
  if (Math.abs(dy) > EPS) {
    anchors.push({
      code: 'HORIZONTAL_OFFSET',
      label: 'Desvio Horizontal (ΔY)',
      dimType: 'linear',
      value: Math.abs(dy),
      unit: 'mm',
      p1_3d: pStartGlobal.toTuple(),
      p2_3d: [pStartGlobal.x, dy, pStartGlobal.z],
    });
  }
  if (Math.abs(dz) > EPS) {
    anchors.push({
      code: 'VERTICAL_OFFSET',
      label: 'Desvio Vertical (ΔZ)',
      dimType: 'linear',
      value: Math.abs(dz),
      unit: 'mm',
      p1_3d: pStartGlobal.toTuple(),
      p2_3d: [pStartGlobal.x, pStartGlobal.y, dz],
    });
  }
  anchors.push({
    code: 'BEND_RADIUS',
    label: 'Raio de Curvatura',
    dimType: 'radius',
    value: radius,
    unit: 'mm',
    p1_3d: arc1.prim.center,
    p2_3d: arc1.prim.pStart,
  });
  appendFlangeAnchors(flanges, [['start', op.startEnd], ['end', op.endEnd]], anchors);
  return true;
}
