import {
  DIRECTION_MAP,
  EPS,
  Vec3,
  anyPerpendicular,
  rotateRodrigues,
  round4,
  round6,
} from '../math3d.ts';
import type {
  ArcPrimitive3D,
  BoundingBox3D,
  DiagonalCutSpec,
  DimensionAnchor,
  EndSpec,
  Flange3D,
  FlangeSpec,
  Primitive3D,
  RepresentationConfig,
  ValidationIssue,
} from '../types.ts';

export interface BuilderContext {
  pipeOdUser: number | null | undefined;
  effectiveOd: number;
  isGeneric: boolean;
  pipeRadius: number;
  repCfg: RepresentationConfig;
  presetRadiusMap: Record<number, number>;
  primitives: Primitive3D[];
  flanges: Flange3D[];
  anchors: DimensionAnchor[];
  issues: ValidationIssue[];
}

export function resolveEffectivePipeOd(
  userOd: number | null | undefined,
  repCfg: RepresentationConfig,
): { effectiveOd: number; isGeneric: boolean } {
  if (userOd !== null && userOd !== undefined) {
    return { effectiveOd: userOd, isGeneric: false };
  }
  return { effectiveOd: repCfg.genericPipeOuterDiameterMm, isGeneric: true };
}

export function resolveBendRadiusInput(
  explicitR: number | null | undefined,
  presetId: number | null | undefined,
  field: string,
  presetRadiusMap: Record<number, number>,
  issues: ValidationIssue[],
): number | null {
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
}

export function resolveCutTiltDir(cut: DiagonalCutSpec, tangent: Vec3, refUp: Vec3): Vec3 {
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

export function buildFlange3D(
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

export function computeBBox3D(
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

export function appendFlangeAnchors(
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

export function resolveBendVector(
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

export function advanceArc(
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
