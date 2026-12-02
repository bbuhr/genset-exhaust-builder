import {
  DIRECTION_MAP,
  EPS,
  Vec3,
  anyPerpendicular,
  rotateRodrigues,
  round4,
  round6,
} from './math3d.ts';
import type {
  ArcPrimitive3D,
  BendPipeParams,
  BoundingBox3D,
  CompositePipeParams,
  DiagonalCutPipeParams,
  DiagonalCutSpec,
  DimensionAnchor,
  EndSpec,
  Flange3D,
  FlangeSpec,
  OffsetPipeParams,
  PartGeometry3D,
  PartParameters,
  Primitive3D,
  RepresentationConfig,
  StraightPipeParams,
  ValidationIssue,
} from './types.ts';
import {
  validateBendRadius,
  validateEndSpec,
  validatePositive,
  validatePrimitivesPostBuild,
} from './validators.ts';

function resolveEffectivePipeOd(
  userOd: number | null | undefined,
  repCfg: RepresentationConfig,
): { effectiveOd: number; isGeneric: boolean } {
  if (userOd !== null && userOd !== undefined) {
    return { effectiveOd: userOd, isGeneric: false };
  }
  return { effectiveOd: repCfg.genericPipeOuterDiameterMm, isGeneric: true };
}

function resolveCutTiltDir(cut: DiagonalCutSpec, tangent: Vec3, refUp: Vec3): Vec3 {
  const t = tangent.normalized();
  let candidate: Vec3;
  if (cut.orientation === 'top') candidate = new Vec3(0, 0, 1);
  else if (cut.orientation === 'bottom') candidate = new Vec3(0, 0, -1);
  else if (cut.orientation === 'left') candidate = new Vec3(0, 1, 0);
  else if (cut.orientation === 'right') candidate = new Vec3(0, -1, 0);
  else {
    return rotateRodrigues(refUp, t, ((cut.customRollDeg ?? 0) * Math.PI) / 180).normalized();
  }

  const proj = candidate.sub(t.scale(candidate.dot(t)));
  if (proj.norm() < EPS) return refUp.normalized();
  return proj.normalized();
}

function buildFlange3D(
  positionLabel: 'start' | 'end',
  centerFace: Vec3,
  outwardNormal: Vec3,
  flangeSpec: FlangeSpec | null | undefined,
  pipeOdUser: number | null | undefined,
  effectivePipeOd: number,
  repCfg: RepresentationConfig,
): Flange3D {
  const spec = flangeSpec ?? {};
  const isGeneric =
    spec.thicknessMm === null ||
    spec.thicknessMm === undefined ||
    spec.outerDiameterMm === null ||
    spec.outerDiameterMm === undefined;

  const thickness =
    spec.thicknessMm !== null && spec.thicknessMm !== undefined
      ? spec.thicknessMm
      : repCfg.genericFlangeThicknessMm;

  const od =
    spec.outerDiameterMm !== null && spec.outerDiameterMm !== undefined
      ? spec.outerDiameterMm
      : (pipeOdUser ?? repCfg.genericPipeOuterDiameterMm) + 2 * repCfg.genericFlangeOverhangMm;

  const hasValidBolts =
    Boolean(spec.boltCount && spec.boltCount > 0) &&
    spec.boltHoleDiameterMm !== null &&
    spec.boltHoleDiameterMm !== undefined &&
    spec.boltCircleDiameterMm !== null &&
    spec.boltCircleDiameterMm !== undefined;

  return {
    positionLabel,
    centerFace: centerFace.toTuple(),
    outwardNormal: outwardNormal.normalized().toTuple(),
    thicknessMm: thickness,
    outerDiameterMm: od,
    pipeOuterDiameterMm: effectivePipeOd,
    isGenericDimensions: isGeneric,
    boltCount: hasValidBolts ? spec.boltCount : null,
    boltHoleDiameterMm: hasValidBolts ? spec.boltHoleDiameterMm : null,
    boltCircleDiameterMm: hasValidBolts ? spec.boltCircleDiameterMm : null,
    boltAngleOffsetDeg: spec.boltAngleOffsetDeg ?? 0,
  };
}

function computeBBox3D(
  primitives: Primitive3D[],
  flanges: Flange3D[],
  pipeOd: number,
): BoundingBox3D {
  const r = pipeOd / 2;
  const xs: number[] = [];
  const ys: number[] = [];
  const zs: number[] = [];

  const addPt = (pt: Vec3, margin: number) => {
    xs.push(pt.x - margin, pt.x + margin);
    ys.push(pt.y - margin, pt.y + margin);
    zs.push(pt.z - margin, pt.z + margin);
  };

  for (const prim of primitives) {
    if (prim.kind === 'straight') {
      const p0 = new Vec3(...prim.pStart);
      const p1 = new Vec3(...prim.pEnd);
      const d = new Vec3(...prim.direction);
      addPt(p0, r);
      addPt(p1, r);
      if (prim.startCutAngleDeg > 0 && prim.startCutTiltDir) {
        const ext = r * Math.tan((prim.startCutAngleDeg * Math.PI) / 180);
        addPt(p0.sub(d.scale(ext)), r);
        addPt(p0.add(d.scale(ext)), r);
      }
      if (prim.endCutAngleDeg > 0 && prim.endCutTiltDir) {
        const ext = r * Math.tan((prim.endCutAngleDeg * Math.PI) / 180);
        addPt(p1.sub(d.scale(ext)), r);
        addPt(p1.add(d.scale(ext)), r);
      }
    } else {
      const c = new Vec3(...prim.center);
      const b = new Vec3(...prim.bendDir);
      const t0 = new Vec3(...prim.tStart);
      const ang = (prim.angleDeg * Math.PI) / 180;
      for (let i = 0; i <= 16; i++) {
        const theta = ang * (i / 16);
        const pt = c
          .sub(b.scale(prim.radiusMm * Math.cos(theta)))
          .add(t0.scale(prim.radiusMm * Math.sin(theta)));
        addPt(pt, r);
      }
    }
  }

  for (const fl of flanges) {
    const rf = fl.outerDiameterMm / 2;
    const cf = new Vec3(...fl.centerFace);
    const n = new Vec3(...fl.outwardNormal);
    addPt(cf, rf);
    addPt(cf.sub(n.scale(fl.thicknessMm)), rf);
  }

  const minPt: [number, number, number] = [
    round4(Math.min(...xs)),
    round4(Math.min(...ys)),
    round4(Math.min(...zs)),
  ];
  const maxPt: [number, number, number] = [
    round4(Math.max(...xs)),
    round4(Math.max(...ys)),
    round4(Math.max(...zs)),
  ];
  return {
    minPt,
    maxPt,
    size: [
      round4(maxPt[0] - minPt[0]),
      round4(maxPt[1] - minPt[1]),
      round4(maxPt[2] - minPt[2]),
    ],
  };
}

function appendFlangeAnchors(
  flanges: Flange3D[],
  endSpecs: [string, EndSpec][],
  anchors: DimensionAnchor[],
): void {
  const map = new Map(endSpecs);
  for (const fl of flanges) {
    const spec = map.get(fl.positionLabel);
    if (!spec?.flange) continue;
    const fspec = spec.flange;
    if (fspec.outerDiameterMm !== null && fspec.outerDiameterMm !== undefined) {
      anchors.push({
        code: `FLANGE_${fl.positionLabel.toUpperCase()}_OD`,
        label: `Ø Flange (${fl.positionLabel === 'start' ? 'Início' : 'Fim'})`,
        dimType: 'diameter',
        value: fspec.outerDiameterMm,
        unit: 'mm',
        p1_3d: fl.centerFace,
      });
    }
    if (fspec.thicknessMm !== null && fspec.thicknessMm !== undefined) {
      const cf = new Vec3(...fl.centerFace);
      const n = new Vec3(...fl.outwardNormal);
      anchors.push({
        code: `FLANGE_${fl.positionLabel.toUpperCase()}_THICKNESS`,
        label: `Esp. Flange (${fl.positionLabel === 'start' ? 'Início' : 'Fim'})`,
        dimType: 'linear',
        value: fspec.thicknessMm,
        unit: 'mm',
        p1_3d: cf.sub(n.scale(fspec.thicknessMm)).toTuple(),
        p2_3d: cf.toTuple(),
      });
    }
    if (fspec.boltCircleDiameterMm !== null && fspec.boltCircleDiameterMm !== undefined) {
      anchors.push({
        code: `FLANGE_${fl.positionLabel.toUpperCase()}_PCD`,
        label: `Ø Furação PCD (${fl.positionLabel === 'start' ? 'Início' : 'Fim'})`,
        dimType: 'diameter',
        value: fspec.boltCircleDiameterMm,
        unit: 'mm',
        p1_3d: fl.centerFace,
      });
    }
  }
}

function resolveBendVector(
  currentT: Vec3,
  refU: Vec3,
  direction: string,
  customRollDeg: number,
  field: string,
  issues: ValidationIssue[],
): Vec3 | null {
  if (direction === 'custom_roll') {
    return rotateRodrigues(refU, currentT, (customRollDeg * Math.PI) / 180).normalized();
  }
  const target = DIRECTION_MAP[direction as keyof typeof DIRECTION_MAP];
  if (!target) return null;
  const proj = target.sub(currentT.scale(target.dot(currentT)));
  if (proj.norm() < EPS) {
    issues.push({
      severity: 'error',
      code: 'INVALID_BEND_DIRECTION',
      field,
      message: `Direção da curva '${direction}' é colinear com o eixo atual do tubo. Escolha uma direção perpendicular ou rolagem personalizada.`,
    });
    return null;
  }
  return proj.normalized();
}

function advanceArc(
  index: number,
  pos: Vec3,
  tangent: Vec3,
  refU: Vec3,
  bendDir: Vec3,
  radiusMm: number,
  angleDeg: number,
): { prim: ArcPrimitive3D; pos: Vec3; tEnd: Vec3; refU: Vec3 } {
  const angRad = (angleDeg * Math.PI) / 180;
  const center = pos.add(bendDir.scale(radiusMm));
  const pEnd = pos
    .add(tangent.scale(radiusMm * Math.sin(angRad)))
    .add(bendDir.scale(radiusMm * (1 - Math.cos(angRad))));
  const tEnd = tangent.scale(Math.cos(angRad)).add(bendDir.scale(Math.sin(angRad))).normalized();
  const vertex = pos.add(tangent.scale(radiusMm * Math.tan(angRad / 2)));

  const planeNormal = tangent.cross(bendDir);
  const newRefU =
    planeNormal.norm() > EPS
      ? rotateRodrigues(refU, planeNormal.normalized(), angRad).normalized()
      : anyPerpendicular(tEnd);

  return {
    prim: {
      kind: 'arc',
      index,
      center: center.toTuple(),
      pStart: pos.toTuple(),
      pEnd: pEnd.toTuple(),
      vertex: vertex.toTuple(),
      tStart: tangent.toTuple(),
      tEnd: tEnd.toTuple(),
      bendDir: bendDir.toTuple(),
      radiusMm: round6(radiusMm),
      angleDeg: round6(angleDeg),
      arcLengthMm: round6(radiusMm * angRad),
    },
    pos: pEnd,
    tEnd,
    refU: newRefU,
  };
}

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

  const resolveRadius = (
    explicitR: number | null | undefined,
    presetId: number | null | undefined,
    field: string,
  ): number | null => {
    if (explicitR !== null && explicitR !== undefined) return explicitR;
    if (presetId !== null && presetId !== undefined) {
      if (presetRadiusMap[presetId] !== undefined) return presetRadiusMap[presetId];
      issues.push({
        severity: 'error',
        code: 'PRESET_NOT_FOUND',
        field,
        message: `Preset de raio de curvatura ID=${presetId} não encontrado.`,
      });
      return null;
    }
    return null;
  };

  if (params.category === 'straight') {
    const p: StraightPipeParams = params;
    validatePositive(p.lengthMm, 'lengthMm', 'Comprimento total', issues);
    validateEndSpec(p.startEnd, 'startEnd', pipeOdUser, effectiveOd, repCfg, issues);
    validateEndSpec(p.endEnd, 'endEnd', pipeOdUser, effectiveOd, repCfg, issues);
    if (issues.some((i) => i.severity === 'error')) return { geometry3d: null, issues };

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
      return { geometry3d: null, issues };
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
  } else if (params.category === 'diagonal_cut') {
    const dp: DiagonalCutPipeParams = params;
    const delegated: StraightPipeParams = {
      category: 'straight',
      lengthMm: dp.lengthMm,
      outerDiameterMm: dp.outerDiameterMm,
      startEnd:
        dp.cutEnd === 'start'
          ? { endType: 'diagonal_cut', diagonalCut: dp.diagonalCut }
          : dp.oppositeEnd,
      endEnd:
        dp.cutEnd === 'end'
          ? { endType: 'diagonal_cut', diagonalCut: dp.diagonalCut }
          : dp.oppositeEnd,
    };
    const res = buildPartGeometry(delegated, repCfg, presetRadiusMap);
    if (res.geometry3d) res.geometry3d.category = 'diagonal_cut';
    return res;
  } else if (params.category === 'bend') {
    const bp: BendPipeParams = params;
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
    const radius = resolveRadius(bp.bendRadiusMm, bp.bendRadiusPresetId, 'bendRadiusMm');
    validateBendRadius(radius, pipeRadius, 'bendRadiusMm', issues);
    validateEndSpec(bp.startEnd, 'startEnd', pipeOdUser, effectiveOd, repCfg, issues);
    validateEndSpec(bp.endEnd, 'endEnd', pipeOdUser, effectiveOd, repCfg, issues);
    if (issues.some((i) => i.severity === 'error') || radius === null) {
      return { geometry3d: null, issues };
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
    if (!bendDir) return { geometry3d: null, issues };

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
      if (issues.some((i) => i.severity === 'error')) return { geometry3d: null, issues };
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
  } else if (params.category === 'offset') {
    const op: OffsetPipeParams = params;
    validatePositive(op.entryLengthMm, 'entryLengthMm', 'Trecho reto inicial', issues, true);
    validatePositive(op.exitLengthMm, 'exitLengthMm', 'Trecho reto final', issues, true);
    const radius = resolveRadius(op.bendRadiusMm, op.bendRadiusPresetId, 'bendRadiusMm');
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
      return { geometry3d: null, issues };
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
        return { geometry3d: null, issues };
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
        return { geometry3d: null, issues };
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
        return { geometry3d: null, issues };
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
        return { geometry3d: null, issues };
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
        return { geometry3d: null, issues };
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
    const bendDir2 = planeNormal.cross(tMid).normalized();
    const arc2 = advanceArc(idx++, pos, tMid, refU, bendDir2, radius, thetaDeg);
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
  } else if (params.category === 'composite') {
    const cp: CompositePipeParams = params;
    validateEndSpec(cp.startEnd, 'startEnd', pipeOdUser, effectiveOd, repCfg, issues);
    validateEndSpec(cp.endEnd, 'endEnd', pipeOdUser, effectiveOd, repCfg, issues);

    let pos = new Vec3(0, 0, 0);
    const pStartGlobal = pos;
    let tStartGlobal = new Vec3(1, 0, 0);
    let tEndGlobal = new Vec3(1, 0, 0);

    if (cp.inputMode === 'centerline_legs') {
      if (cp.legs.length < 1) {
        issues.push({
          severity: 'error',
          code: 'EMPTY_COMPOSITE_LEGS',
          field: 'legs',
          message: 'Informe ao menos uma perna de linha de centro.',
        });
        return { geometry3d: null, issues };
      }

      const n = cp.legs.length;
      const dirs: Vec3[] = [];
      const radii: number[] = [];
      const angles: number[] = [];
      const sbStart = new Array<number>(n).fill(0);
      const sbEnd = new Array<number>(n).fill(0);

      cp.legs.forEach((leg, i) => {
        validatePositive(leg.lengthMm, `legs[${i}].lengthMm`, `Comprimento da perna ${i + 1}`, issues);
        dirs.push(DIRECTION_MAP[leg.direction]);
      });

      for (let i = 0; i < n - 1; i++) {
        const dCurr = dirs[i];
        const dNext = dirs[i + 1];
        const dotVal = Math.max(-1, Math.min(1, dCurr.dot(dNext)));
        if (Math.abs(dotVal - 1) < EPS) {
          issues.push({
            severity: 'error',
            code: 'COLLINEAR_CONSECUTIVE_LEGS',
            field: `legs[${i + 1}].direction`,
            message: `Pernas ${i + 1} e ${i + 2} possuem a mesma direção sem curva.`,
          });
          continue;
        }
        if (Math.abs(dotVal + 1) < EPS) {
          issues.push({
            severity: 'error',
            code: 'AMBIGUOUS_180_LEG',
            field: `legs[${i + 1}].direction`,
            message: `Inversão direta de 180° entre pernas ${i + 1} e ${i + 2} é ambígua.`,
          });
          continue;
        }
        const thetaRad = Math.acos(dotVal);
        const rVal = resolveRadius(
          cp.legs[i].bendRadiusToNextMm,
          cp.legs[i].bendRadiusPresetId,
          `legs[${i}].bendRadiusToNextMm`,
        );
        if (!validateBendRadius(rVal, pipeRadius, `legs[${i}].bendRadiusToNextMm`, issues) || rVal === null) {
          continue;
        }
        const sb = rVal * Math.tan(thetaRad / 2);
        sbEnd[i] = sb;
        sbStart[i + 1] = sb;
        radii.push(rVal);
        angles.push((thetaRad * 180) / Math.PI);
      }

      if (issues.some((i) => i.severity === 'error')) return { geometry3d: null, issues };

      const tangents: number[] = [];
      cp.legs.forEach((leg, i) => {
        const tLen = leg.lengthMm - sbStart[i] - sbEnd[i];
        if (tLen < -EPS) {
          issues.push({
            severity: 'error',
            code: 'LEG_SHORTER_THAN_SETBACKS',
            field: `legs[${i}].lengthMm`,
            message: `Perna ${i + 1} (${leg.lengthMm.toFixed(2)} mm) é menor que a soma dos recuos das curvas (${(sbStart[i] + sbEnd[i]).toFixed(2)} mm).`,
          });
        }
        tangents.push(Math.max(0, tLen));
      });

      if (issues.some((i) => i.severity === 'error')) return { geometry3d: null, issues };

      tStartGlobal = dirs[0];
      let refU = anyPerpendicular(tStartGlobal);
      const vertexPts: Vec3[] = [pos];
      let vCursor = pos;
      for (let i = 0; i < n; i++) {
        vCursor = vCursor.add(dirs[i].scale(cp.legs[i].lengthMm));
        vertexPts.push(vCursor);
      }

      let primIdx = 0;
      for (let i = 0; i < n; i++) {
        const dCurr = dirs[i];
        if (tangents[i] > EPS) {
          const pNext = pos.add(dCurr.scale(tangents[i]));
          primitives.push({
            kind: 'straight',
            index: primIdx++,
            pStart: pos.toTuple(),
            pEnd: pNext.toTuple(),
            direction: dCurr.toTuple(),
            lengthMm: round6(tangents[i]),
            startCutAngleDeg: 0,
            endCutAngleDeg: 0,
          });
          pos = pNext;
        }
        if (i < n - 1) {
          const dNext = dirs[i + 1];
          const bendDir = dNext.sub(dCurr.scale(dCurr.dot(dNext))).normalized();
          const arcStep = advanceArc(primIdx++, pos, dCurr, refU, bendDir, radii[i], angles[i]);
          primitives.push(arcStep.prim);
          pos = arcStep.pos;
          refU = arcStep.refU;
          anchors.push({
            code: `BEND_${i + 1}_RADIUS`,
            label: `Raio Curva ${i + 1}`,
            dimType: 'radius',
            value: radii[i],
            unit: 'mm',
            p1_3d: arcStep.prim.center,
            p2_3d: arcStep.prim.pStart,
          });
        }
        anchors.push({
          code: `LEG_${i + 1}_CENTERLINE`,
          label: `Perna ${i + 1}`,
          dimType: 'linear',
          value: cp.legs[i].lengthMm,
          unit: 'mm',
          p1_3d: vertexPts[i].toTuple(),
          p2_3d: vertexPts[i + 1].toTuple(),
        });
      }
      tEndGlobal = dirs[n - 1];
    } else {
      if (cp.steps.length < 1) {
        issues.push({
          severity: 'error',
          code: 'EMPTY_COMPOSITE_STEPS',
          field: 'steps',
          message: 'Informe ao menos um passo construtivo.',
        });
        return { geometry3d: null, issues };
      }
      let currT = DIRECTION_MAP[cp.initialDirection];
      tStartGlobal = currT;
      let refU = anyPerpendicular(currT);
      for (let i = 0; i < cp.steps.length; i++) {
        const st = cp.steps[i];
        if (st.stepType === 'straight') {
          validatePositive(st.lengthMm, `steps[${i}].lengthMm`, `Segmento reto #${i + 1}`, issues);
          if (issues.some((e) => e.severity === 'error')) return { geometry3d: null, issues };
          const pNext = pos.add(currT.scale(st.lengthMm));
          primitives.push({
            kind: 'straight',
            index: primitives.length,
            pStart: pos.toTuple(),
            pEnd: pNext.toTuple(),
            direction: currT.toTuple(),
            lengthMm: round6(st.lengthMm),
            startCutAngleDeg: 0,
            endCutAngleDeg: 0,
          });
          anchors.push({
            code: `STEP_${i + 1}_LENGTH`,
            label: `Segmento #${i + 1}`,
            dimType: 'linear',
            value: st.lengthMm,
            unit: 'mm',
            p1_3d: pos.toTuple(),
            p2_3d: pNext.toTuple(),
          });
          pos = pNext;
        } else {
          if (!Number.isFinite(st.bendAngleDeg) || st.bendAngleDeg <= 0 || st.bendAngleDeg >= 180) {
            issues.push({
              severity: 'error',
              code: 'INVALID_BEND_ANGLE',
              field: `steps[${i}].bendAngleDeg`,
              message: `Ângulo da curva #${i + 1} deve estar entre 0° e 180°.`,
            });
          }
          const rVal = resolveRadius(st.bendRadiusMm, st.bendRadiusPresetId, `steps[${i}].bendRadiusMm`);
          validateBendRadius(rVal, pipeRadius, `steps[${i}].bendRadiusMm`, issues);
          const bendDir = resolveBendVector(
            currT,
            refU,
            st.direction,
            st.customRollDeg ?? 0,
            `steps[${i}].direction`,
            issues,
          );
          if (issues.some((e) => e.severity === 'error') || rVal === null || !bendDir) {
            return { geometry3d: null, issues };
          }
          const arcStep = advanceArc(primitives.length, pos, currT, refU, bendDir, rVal, st.bendAngleDeg);
          primitives.push(arcStep.prim);
          pos = arcStep.pos;
          currT = arcStep.tEnd;
          refU = arcStep.refU;
          anchors.push({
            code: `STEP_${i + 1}_RADIUS`,
            label: `Raio Curva #${i + 1}`,
            dimType: 'radius',
            value: rVal,
            unit: 'mm',
            p1_3d: arcStep.prim.center,
            p2_3d: arcStep.prim.pStart,
          });
        }
      }
      tEndGlobal = currT;
    }

    if (cp.startEnd.endType === 'flange') {
      flanges.push(
        buildFlange3D('start', pStartGlobal, tStartGlobal.neg(), cp.startEnd.flange, pipeOdUser, effectiveOd, repCfg),
      );
    }
    if (cp.endEnd.endType === 'flange') {
      flanges.push(
        buildFlange3D('end', pos, tEndGlobal, cp.endEnd.flange, pipeOdUser, effectiveOd, repCfg),
      );
    }
    appendFlangeAnchors(flanges, [['start', cp.startEnd], ['end', cp.endEnd]], anchors);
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
