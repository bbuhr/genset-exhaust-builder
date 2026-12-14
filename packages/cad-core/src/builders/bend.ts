import { DIRECTION_MAP, EPS, Vec3, anyPerpendicular, round6 } from '../math3d.ts';
import type { BendPipeParams } from '../types.ts';
import { validateBendRadius, validateEndSpec, validatePositive } from '../validators.ts';
import {
  advanceArc,
  appendFlangeAnchors,
  buildFlange3D,
  resolveBendRadiusInput,
  resolveBendVector,
  type BuilderContext,
} from './shared.ts';

export function buildBendGeometry(bp: BendPipeParams, ctx: BuilderContext): boolean {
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

  validatePositive(bp.entryLengthMm, 'entryLengthMm', 'Comprimento de entrada', issues);
  validatePositive(bp.exitLengthMm, 'exitLengthMm', 'Comprimento de saída', issues);
  if (!Number.isFinite(bp.bendAngleDeg) || bp.bendAngleDeg <= 0 || bp.bendAngleDeg >= 180) {
    issues.push({
      severity: 'error',
      code: 'INVALID_BEND_ANGLE',
      field: 'bendAngleDeg',
      message: `Ângulo da curva deve estar entre 0° e 180° (exclusivos). Informado: ${bp.bendAngleDeg}°.`,
    });
  }
  const radius = resolveBendRadiusInput(
    bp.bendRadiusMm,
    bp.bendRadiusPresetId,
    'bendRadiusMm',
    presetRadiusMap,
    issues,
  );
  validateBendRadius(radius, pipeRadius, 'bendRadiusMm', issues);
  validateEndSpec(bp.startEnd, 'startEnd', pipeOdUser, effectiveOd, repCfg, issues);
  validateEndSpec(bp.endEnd, 'endEnd', pipeOdUser, effectiveOd, repCfg, issues);
  if (issues.some((i) => i.severity === 'error') || radius === null) {
    return false;
  }

  const tIn = DIRECTION_MAP[bp.initialDirection];
  const refU = anyPerpendicular(tIn);
  const bendDir = resolveBendVector(
    tIn,
    refU,
    bp.bendDirection,
    bp.customRollDeg ?? 0,
    'bendDirection',
    issues,
  );
  if (!bendDir) return false;

  const angRad = (bp.bendAngleDeg * Math.PI) / 180;
  const setback = radius * Math.tan(angRad / 2);

  let tanEntry = bp.entryLengthMm;
  let tanExit = bp.exitLengthMm;
  if (bp.legDimensionMode === 'centerline_to_end') {
    tanEntry = bp.entryLengthMm - setback;
    tanExit = bp.exitLengthMm - setback;
    if (tanEntry < -EPS) {
      issues.push({
        severity: 'error',
        code: 'LEG_SHORTER_THAN_SETBACK',
        field: 'entryLengthMm',
        message: `Comprimento de entrada até o vértice (${bp.entryLengthMm.toFixed(2)} mm) é menor que o recuo da curva (${setback.toFixed(2)} mm).`,
      });
    }
    if (tanExit < -EPS) {
      issues.push({
        severity: 'error',
        code: 'LEG_SHORTER_THAN_SETBACK',
        field: 'exitLengthMm',
        message: `Comprimento de saída até o vértice (${bp.exitLengthMm.toFixed(2)} mm) é menor que o recuo da curva (${setback.toFixed(2)} mm).`,
      });
    }
    if (issues.some((i) => i.severity === 'error')) return false;
  }

  let pos = new Vec3(0, 0, 0);
  const pStartGlobal = pos;
  let idx = 0;

  if (tanEntry > EPS) {
    const pNext = pos.add(tIn.scale(tanEntry));
    primitives.push({
      kind: 'straight',
      index: idx++,
      pStart: pos.toTuple(),
      pEnd: pNext.toTuple(),
      direction: tIn.toTuple(),
      lengthMm: round6(tanEntry),
      startCutAngleDeg: 0,
      endCutAngleDeg: 0,
    });
    pos = pNext;
  }

  const arcStep = advanceArc(idx++, pos, tIn, refU, bendDir, radius, bp.bendAngleDeg);
  primitives.push(arcStep.prim);
  pos = arcStep.pos;
  const tOut = arcStep.tEnd;
  const vertex3d = new Vec3(...arcStep.prim.vertex);

  if (tanExit > EPS) {
    const pNext = pos.add(tOut.scale(tanExit));
    primitives.push({
      kind: 'straight',
      index: idx++,
      pStart: pos.toTuple(),
      pEnd: pNext.toTuple(),
      direction: tOut.toTuple(),
      lengthMm: round6(tanExit),
      startCutAngleDeg: 0,
      endCutAngleDeg: 0,
    });
    pos = pNext;
  }

  if (bp.startEnd.endType === 'flange') {
    flanges.push(
      buildFlange3D('start', pStartGlobal, tIn.neg(), bp.startEnd.flange, pipeOdUser, effectiveOd, repCfg),
    );
  }
  if (bp.endEnd.endType === 'flange') {
    flanges.push(
      buildFlange3D('end', pos, tOut, bp.endEnd.flange, pipeOdUser, effectiveOd, repCfg),
    );
  }

  if (bp.legDimensionMode === 'centerline_to_end') {
    anchors.push({
      code: 'ENTRY_CENTERLINE_TO_END',
      label: 'Perna Entrada (Eixo a Face)',
      dimType: 'linear',
      value: bp.entryLengthMm,
      unit: 'mm',
      p1_3d: pStartGlobal.toTuple(),
      p2_3d: vertex3d.toTuple(),
    });
    anchors.push({
      code: 'EXIT_CENTERLINE_TO_END',
      label: 'Perna Saída (Eixo a Face)',
      dimType: 'linear',
      value: bp.exitLengthMm,
      unit: 'mm',
      p1_3d: vertex3d.toTuple(),
      p2_3d: pos.toTuple(),
    });
  } else {
    anchors.push({
      code: 'ENTRY_TANGENT_LENGTH',
      label: 'Trecho Reto Entrada',
      dimType: 'linear',
      value: bp.entryLengthMm,
      unit: 'mm',
      p1_3d: pStartGlobal.toTuple(),
      p2_3d: arcStep.prim.pStart,
    });
    anchors.push({
      code: 'EXIT_TANGENT_LENGTH',
      label: 'Trecho Reto Saída',
      dimType: 'linear',
      value: bp.exitLengthMm,
      unit: 'mm',
      p1_3d: arcStep.prim.pEnd,
      p2_3d: pos.toTuple(),
    });
  }

  anchors.push({
    code: 'BEND_RADIUS',
    label: 'Raio de Curvatura',
    dimType: 'radius',
    value: radius,
    unit: 'mm',
    p1_3d: arcStep.prim.center,
    p2_3d: arcStep.prim.pStart,
  });
  anchors.push({
    code: 'BEND_ANGLE',
    label: 'Ângulo da Curva',
    dimType: 'angular',
    value: bp.bendAngleDeg,
    unit: 'deg',
    vertex_3d: vertex3d.toTuple(),
  });
  appendFlangeAnchors(flanges, [['start', bp.startEnd], ['end', bp.endEnd]], anchors);
  return true;
}
