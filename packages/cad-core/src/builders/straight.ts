import { EPS, Vec3, round6 } from '../math3d.ts';
import type { StraightPipeParams } from '../types.ts';
import { validateEndSpec, validatePositive } from '../validators.ts';
import {
  appendFlangeAnchors,
  buildFlange3D,
  resolveCutTiltDir,
  type BuilderContext,
} from './shared.ts';

export function buildStraightGeometry(p: StraightPipeParams, ctx: BuilderContext): boolean {
  const { pipeOdUser, effectiveOd, pipeRadius, repCfg, primitives, flanges, anchors, issues } = ctx;

  validatePositive(p.lengthMm, 'lengthMm', 'Comprimento total', issues);
  validateEndSpec(p.startEnd, 'startEnd', pipeOdUser, effectiveOd, repCfg, issues);
  validateEndSpec(p.endEnd, 'endEnd', pipeOdUser, effectiveOd, repCfg, issues);
  if (issues.some((i) => i.severity === 'error')) return false;

  const tDir = new Vec3(1, 0, 0);
  const refUp = new Vec3(0, 0, 1);
  let p0Center = new Vec3(0, 0, 0);
  let p1Center = new Vec3(p.lengthMm, 0, 0);
  const anchorStart = new Vec3(0, 0, 0);
  const anchorEnd = new Vec3(p.lengthMm, 0, 0);

  let startCutAngle = 0;
  let startCutTilt: [number, number, number] | null = null;
  let endCutAngle = 0;
  let endCutTilt: [number, number, number] | null = null;

  if (p.startEnd.endType === 'diagonal_cut' && p.startEnd.diagonalCut) {
    const sc = p.startEnd.diagonalCut;
    startCutAngle = sc.angleDeg;
    const tilt = resolveCutTiltDir(sc, tDir, refUp);
    startCutTilt = tilt.toTuple();
    if (sc.lengthReference === 'extreme_tip') {
      const delta = pipeRadius * Math.tan((startCutAngle * Math.PI) / 180);
      p0Center = new Vec3(delta, 0, 0);
    }
  }

  if (p.endEnd.endType === 'diagonal_cut' && p.endEnd.diagonalCut) {
    const ec = p.endEnd.diagonalCut;
    endCutAngle = ec.angleDeg;
    const tilt = resolveCutTiltDir(ec, tDir, refUp);
    endCutTilt = tilt.toTuple();
    if (ec.lengthReference === 'extreme_tip') {
      const delta = pipeRadius * Math.tan((endCutAngle * Math.PI) / 180);
      p1Center = new Vec3(p.lengthMm - delta, 0, 0);
    }
  }

  const clLen = p1Center.sub(p0Center).norm();
  if (clLen <= EPS) {
    issues.push({
      severity: 'error',
      code: 'INVALID_STRAIGHT_CENTERLINE',
      field: 'lengthMm',
      message: 'Comprimento útil da linha de centro resultante é nulo ou negativo.',
    });
    return false;
  }

  primitives.push({
    kind: 'straight',
    index: 0,
    pStart: p0Center.toTuple(),
    pEnd: p1Center.toTuple(),
    direction: tDir.toTuple(),
    lengthMm: round6(clLen),
    startCutAngleDeg: startCutAngle,
    startCutTiltDir: startCutTilt,
    endCutAngleDeg: endCutAngle,
    endCutTiltDir: endCutTilt,
  });

  if (p.startEnd.endType === 'flange') {
    flanges.push(
      buildFlange3D('start', p0Center, tDir.neg(), p.startEnd.flange, pipeOdUser, effectiveOd, repCfg),
    );
  }
  if (p.endEnd.endType === 'flange') {
    flanges.push(
      buildFlange3D('end', p1Center, tDir, p.endEnd.flange, pipeOdUser, effectiveOd, repCfg),
    );
  }

  anchors.push({
    code: 'OVERALL_LENGTH',
    label: 'Comprimento Total',
    dimType: 'linear',
    value: p.lengthMm,
    unit: 'mm',
    p1_3d: anchorStart.toTuple(),
    p2_3d: anchorEnd.toTuple(),
  });
  if (startCutAngle > 0) {
    anchors.push({
      code: 'START_CUT_ANGLE',
      label: 'Ângulo Corte Inicial',
      dimType: 'angular',
      value: startCutAngle,
      unit: 'deg',
      vertex_3d: p0Center.toTuple(),
    });
  }
  if (endCutAngle > 0) {
    anchors.push({
      code: 'END_CUT_ANGLE',
      label: 'Ângulo Corte Final',
      dimType: 'angular',
      value: endCutAngle,
      unit: 'deg',
      vertex_3d: p1Center.toTuple(),
    });
  }
  appendFlangeAnchors(flanges, [['start', p.startEnd], ['end', p.endEnd]], anchors);
  return true;
}
