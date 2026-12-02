import { EPS, Vec3, segmentSegmentDistance3D } from './math3d.ts';
import type {
  EndSpec,
  Flange3D,
  Primitive3D,
  RepresentationConfig,
  ValidationIssue,
} from './types.ts';

export function validatePositive(
  value: number | null | undefined,
  field: string,
  label: string,
  issues: ValidationIssue[],
  allowZero = false,
): void {
  if (value === null || value === undefined) return;
  if (!Number.isFinite(value)) {
    issues.push({
      severity: 'error',
      code: 'INVALID_NUMBER',
      field,
      message: `${label} possui valor numérico inválido.`,
    });
    return;
  }
  if (value < 0) {
    issues.push({
      severity: 'error',
      code: 'NEGATIVE_DIMENSION',
      field,
      message: `${label} não pode ser negativo (${value} mm).`,
    });
  } else if (!allowZero && value === 0) {
    issues.push({
      severity: 'error',
      code: 'NON_POSITIVE_DIMENSION',
      field,
      message: `${label} deve ser maior que zero (informado: ${value}).`,
    });
  }
}

export function validateEndSpec(
  endSpec: EndSpec,
  endLabel: string,
  pipeOdUser: number | null | undefined,
  effectivePipeOd: number,
  repCfg: RepresentationConfig,
  issues: ValidationIssue[],
): void {
  if (endSpec.endType === 'flange') {
    const fl = endSpec.flange ?? {};
    validatePositive(fl.thicknessMm, `${endLabel}.flange.thicknessMm`, 'Espessura do flange', issues);
    validatePositive(
      fl.outerDiameterMm,
      `${endLabel}.flange.outerDiameterMm`,
      'Diâmetro externo do flange',
      issues,
    );
    if (
      fl.outerDiameterMm !== null &&
      fl.outerDiameterMm !== undefined &&
      fl.outerDiameterMm <= effectivePipeOd
    ) {
      issues.push({
        severity: 'error',
        code: 'FLANGE_SMALLER_THAN_PIPE',
        field: `${endLabel}.flange.outerDiameterMm`,
        message: `Diâmetro externo do flange (${fl.outerDiameterMm.toFixed(2)} mm) deve ser maior que o diâmetro externo do tubo (${effectivePipeOd.toFixed(2)} mm).`,
      });
    }
    if (fl.boltCount !== null && fl.boltCount !== undefined && fl.boltCount < 0) {
      issues.push({
        severity: 'error',
        code: 'INVALID_BOLT_COUNT',
        field: `${endLabel}.flange.boltCount`,
        message: 'Quantidade de furos do flange não pode ser negativa.',
      });
    }
    validatePositive(
      fl.boltHoleDiameterMm,
      `${endLabel}.flange.boltHoleDiameterMm`,
      'Diâmetro do furo do flange',
      issues,
    );
    validatePositive(
      fl.boltCircleDiameterMm,
      `${endLabel}.flange.boltCircleDiameterMm`,
      'Diâmetro de furação (PCD) do flange',
      issues,
    );

    if (fl.boltCount && fl.boltCount > 0) {
      if (
        fl.boltCircleDiameterMm !== null &&
        fl.boltCircleDiameterMm !== undefined &&
        fl.boltHoleDiameterMm !== null &&
        fl.boltHoleDiameterMm !== undefined
      ) {
        const pcd = fl.boltCircleDiameterMm;
        const holeD = fl.boltHoleDiameterMm;
        const effFlangeOd =
          fl.outerDiameterMm !== null && fl.outerDiameterMm !== undefined
            ? fl.outerDiameterMm
            : (pipeOdUser ?? repCfg.genericPipeOuterDiameterMm) + 2 * repCfg.genericFlangeOverhangMm;

        if (pcd - holeD <= effectivePipeOd) {
          issues.push({
            severity: 'error',
            code: 'BOLT_HOLE_INTERSECTS_PIPE',
            field: `${endLabel}.flange.boltCircleDiameterMm`,
            message: 'Furação do flange interfere com a parede externa do tubo.',
          });
        }
        if (
          fl.outerDiameterMm !== null &&
          fl.outerDiameterMm !== undefined &&
          pcd + holeD >= effFlangeOd
        ) {
          issues.push({
            severity: 'error',
            code: 'BOLT_HOLE_OUTSIDE_FLANGE',
            field: `${endLabel}.flange.boltCircleDiameterMm`,
            message: 'Furos ultrapassam o diâmetro externo do flange.',
          });
        }
      } else {
        issues.push({
          severity: 'warning',
          code: 'GENERIC_FLANGE_BOLT_DIMENSIONS_OMITTED',
          field: `${endLabel}.flange`,
          message:
            'Quantidade de furos informada sem PCD ou diâmetro de furo; os furos não serão desenhados sem dimensões reais.',
        });
      }
    }
  } else if (endSpec.endType === 'diagonal_cut') {
    if (!endSpec.diagonalCut) {
      issues.push({
        severity: 'error',
        code: 'MISSING_DIAGONAL_CUT_SPEC',
        field: `${endLabel}.diagonalCut`,
        message: 'Especificação do corte diagonal não informada.',
      });
    } else {
      const ang = endSpec.diagonalCut.angleDeg;
      if (!Number.isFinite(ang) || ang <= 0 || ang >= 89) {
        issues.push({
          severity: 'error',
          code: 'INVALID_CUT_ANGLE',
          field: `${endLabel}.diagonalCut.angleDeg`,
          message: `Ângulo do corte diagonal deve estar entre 0° e 89° (exclusivos). Informado: ${ang}°.`,
        });
      }
    }
  }
}

export function validateBendRadius(
  bendRadiusMm: number | null | undefined,
  pipeOuterRadiusMm: number,
  field: string,
  issues: ValidationIssue[],
): boolean {
  if (bendRadiusMm === null || bendRadiusMm === undefined) {
    issues.push({
      severity: 'error',
      code: 'MISSING_BEND_RADIUS',
      field,
      message:
        'Raio de curvatura obrigatório não informado. Informe o valor em mm ou selecione um preset cadastrado.',
    });
    return false;
  }
  validatePositive(bendRadiusMm, field, 'Raio de curvatura', issues);
  if (bendRadiusMm <= pipeOuterRadiusMm) {
    issues.push({
      severity: 'error',
      code: 'BEND_RADIUS_TOO_SMALL',
      field,
      message: `Raio de curvatura (${bendRadiusMm.toFixed(2)} mm) deve ser maior que o raio externo do tubo (${pipeOuterRadiusMm.toFixed(2)} mm).`,
    });
    return false;
  }
  return true;
}

export function validatePrimitivesPostBuild(
  primitives: Primitive3D[],
  flanges: Flange3D[],
  pipeOd: number,
  issues: ValidationIssue[],
): void {
  if (primitives.length === 0) {
    issues.push({
      severity: 'error',
      code: 'EMPTY_GEOMETRY',
      message: 'Nenhuma entidade geométrica foi gerada.',
    });
    return;
  }

  const r = pipeOd / 2;
  primitives.forEach((prim, idx) => {
    if (prim.kind === 'straight') {
      const startLoss =
        prim.startCutAngleDeg > 0 ? r * Math.tan((prim.startCutAngleDeg * Math.PI) / 180) : 0;
      const endLoss =
        prim.endCutAngleDeg > 0 ? r * Math.tan((prim.endCutAngleDeg * Math.PI) / 180) : 0;
      const minWallLen = prim.lengthMm - startLoss - endLoss;
      if (minWallLen <= EPS) {
        issues.push({
          severity: 'error',
          code: 'DIAGONAL_CUT_EXCEEDS_LENGTH',
          message: `Trecho reto #${idx + 1} (${prim.lengthMm.toFixed(2)} mm) é insuficiente para acomodar o(s) corte(s) diagonal(is).`,
        });
      }
    }
  });

  for (const fl of flanges) {
    if (fl.positionLabel === 'start') {
      const first = primitives[0];
      if (first.kind === 'arc') {
        issues.push({
          severity: 'error',
          code: 'FLANGE_WITHOUT_TANGENT_START',
          message: 'Flange inicial requer trecho reto mínimo compatível com sua espessura antes da curva.',
        });
      } else {
        const endLoss =
          first.endCutAngleDeg > 0 ? r * Math.tan((first.endCutAngleDeg * Math.PI) / 180) : 0;
        if (first.lengthMm - endLoss < fl.thicknessMm - EPS) {
          issues.push({
            severity: 'error',
            code: 'FLANGE_OVERLAPS_GEOMETRY_START',
            message: `Flange inicial (espessura ${fl.thicknessMm.toFixed(2)} mm) sobrepõe a geometria adjacente (disponível: ${(first.lengthMm - endLoss).toFixed(2)} mm).`,
          });
        }
      }
    } else if (fl.positionLabel === 'end') {
      const last = primitives[primitives.length - 1];
      if (last.kind === 'arc') {
        issues.push({
          severity: 'error',
          code: 'FLANGE_WITHOUT_TANGENT_END',
          message: 'Flange final requer trecho reto mínimo compatível com sua espessura após a curva.',
        });
      } else {
        const startLoss =
          last.startCutAngleDeg > 0 ? r * Math.tan((last.startCutAngleDeg * Math.PI) / 180) : 0;
        if (last.lengthMm - startLoss < fl.thicknessMm - EPS) {
          issues.push({
            severity: 'error',
            code: 'FLANGE_OVERLAPS_GEOMETRY_END',
            message: `Flange final (espessura ${fl.thicknessMm.toFixed(2)} mm) sobrepõe a geometria adjacente (disponível: ${(last.lengthMm - startLoss).toFixed(2)} mm).`,
          });
        }
      }
    }
  }

  const polychords: { idx: number; p1: Vec3; p2: Vec3 }[] = [];
  primitives.forEach((prim, idx) => {
    if (prim.kind === 'straight' && prim.lengthMm > EPS) {
      polychords.push({
        idx,
        p1: new Vec3(...prim.pStart),
        p2: new Vec3(...prim.pEnd),
      });
    } else if (prim.kind === 'arc') {
      const steps = 8;
      const c = new Vec3(...prim.center);
      const b = new Vec3(...prim.bendDir);
      const t0 = new Vec3(...prim.tStart);
      const angRad = (prim.angleDeg * Math.PI) / 180;
      let prev = new Vec3(...prim.pStart);
      for (let s = 1; s <= steps; s++) {
        const theta = angRad * (s / steps);
        const curr = c.sub(b.scale(prim.radiusMm * Math.cos(theta))).add(t0.scale(prim.radiusMm * Math.sin(theta)));
        polychords.push({ idx, p1: prev, p2: curr });
        prev = curr;
      }
    }
  });

  for (let i = 0; i < polychords.length; i++) {
    for (let j = i + 1; j < polychords.length; j++) {
      if (Math.abs(polychords[i].idx - polychords[j].idx) <= 1) continue;
      const dist = segmentSegmentDistance3D(
        polychords[i].p1,
        polychords[i].p2,
        polychords[j].p1,
        polychords[j].p2,
      );
      if (dist < pipeOd - 1e-3) {
        issues.push({
          severity: 'error',
          code: 'SELF_INTERSECTION_3D',
          message: `Colisão espacial detectada entre o elemento #${polychords[i].idx + 1} e o elemento #${polychords[j].idx + 1} (distância: ${dist.toFixed(2)} mm < diâmetro ${pipeOd.toFixed(2)} mm).`,
        });
        return;
      }
    }
  }
}
