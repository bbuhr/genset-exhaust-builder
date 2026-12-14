import { round4, round6 } from '../math3d.ts';
import type {
  DimensionAnchor,
  Flange3D,
  PartGeometry3D,
  PartParameters,
  Primitive3D,
  RepresentationConfig,
  ValidationIssue,
} from '../types.ts';
import { validatePositive, validatePrimitivesPostBuild } from '../validators.ts';
import { buildBendGeometry } from './bend.ts';
import { buildCompositeGeometry } from './composite.ts';
import { buildDiagonalCutGeometry } from './diagonalCut.ts';
import { buildOffsetGeometry } from './offset.ts';
import {
  computeBBox3D,
  resolveEffectivePipeOd,
  type BuilderContext,
} from './shared.ts';
import { buildStraightGeometry } from './straight.ts';

export { buildBendGeometry } from './bend.ts';
export { buildCompositeGeometry } from './composite.ts';
export { buildDiagonalCutGeometry, toStraightPipeParams } from './diagonalCut.ts';
export { buildOffsetGeometry } from './offset.ts';
export {
  advanceArc,
  appendFlangeAnchors,
  buildFlange3D,
  computeBBox3D,
  resolveBendRadiusInput,
  resolveBendVector,
  resolveCutTiltDir,
  resolveEffectivePipeOd,
  type BuilderContext,
} from './shared.ts';
export { buildStraightGeometry } from './straight.ts';

export function buildPartGeometry(
  params: PartParameters,
  repCfg: RepresentationConfig,
  presetRadiusMap: Record<number, number> = {},
): { geometry3d: PartGeometry3D | null; issues: ValidationIssue[] } {
  const issues: ValidationIssue[] = [];
  const pipeOdUser = params.outerDiameterMm;
  validatePositive(pipeOdUser, 'outerDiameterMm', 'Diâmetro externo do tubo', issues);

  const { effectiveOd, isGeneric } = resolveEffectivePipeOd(pipeOdUser, repCfg);
  const pipeRadius = effectiveOd / 2;

  const primitives: Primitive3D[] = [];
  const flanges: Flange3D[] = [];
  const anchors: DimensionAnchor[] = [];

  if (pipeOdUser !== null && pipeOdUser !== undefined) {
    anchors.push({
      code: 'PIPE_OD',
      label: 'Ø Externo do Tubo',
      dimType: 'diameter',
      value: pipeOdUser,
      unit: 'mm',
      p1_3d: [0, 0, 0],
    });
  }

  const ctx: BuilderContext = {
    pipeOdUser,
    effectiveOd,
    isGeneric,
    pipeRadius,
    repCfg,
    presetRadiusMap,
    primitives,
    flanges,
    anchors,
    issues,
  };

  let ok = false;
  if (params.category === 'straight') {
    ok = buildStraightGeometry(params, ctx);
  } else if (params.category === 'diagonal_cut') {
    ok = buildDiagonalCutGeometry(params, ctx);
  } else if (params.category === 'bend') {
    ok = buildBendGeometry(params, ctx);
  } else if (params.category === 'offset') {
    ok = buildOffsetGeometry(params, ctx);
  } else if (params.category === 'composite') {
    ok = buildCompositeGeometry(params, ctx);
  }

  if (!ok) {
    return { geometry3d: null, issues };
  }

  validatePrimitivesPostBuild(primitives, flanges, effectiveOd, issues);
  if (issues.some((i) => i.severity === 'error')) return { geometry3d: null, issues };

  const totalCl = primitives.reduce(
    (acc, pr) => acc + (pr.kind === 'straight' ? pr.lengthMm : pr.arcLengthMm),
    0,
  );
  const first = primitives[0];
  const last = primitives[primitives.length - 1];
  const bbox3d = computeBBox3D(primitives, flanges, effectiveOd);

  return {
    geometry3d: {
      category: params.category,
      origin: [0, 0, 0],
      startPoint: first.pStart,
      endPoint: last.pEnd,
      effectivePipeOdMm: round6(effectiveOd),
      isGenericPipeOd: isGeneric,
      totalCenterlineLengthMm: round4(totalCl),
      primitives,
      flanges,
      dimensionAnchors: anchors,
      boundingBox: bbox3d,
    },
    issues,
  };
}
