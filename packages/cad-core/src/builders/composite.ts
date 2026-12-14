import { DIRECTION_MAP, EPS, Vec3, anyPerpendicular, round6 } from '../math3d.ts';
import type { CompositePipeParams } from '../types.ts';
import { validateBendRadius, validateEndSpec, validatePositive } from '../validators.ts';
import {
  advanceArc,
  appendFlangeAnchors,
  buildFlange3D,
  resolveBendRadiusInput,
  resolveBendVector,
  type BuilderContext,
} from './shared.ts';

export function buildCompositeGeometry(cp: CompositePipeParams, ctx: BuilderContext): boolean {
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
      return false;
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
      const rVal = resolveBendRadiusInput(
        cp.legs[i].bendRadiusToNextMm,
        cp.legs[i].bendRadiusPresetId,
        `legs[${i}].bendRadiusToNextMm`,
        presetRadiusMap,
        issues,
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

    if (issues.some((i) => i.severity === 'error')) return false;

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

    if (issues.some((i) => i.severity === 'error')) return false;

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
      return false;
    }
    let currT = DIRECTION_MAP[cp.initialDirection];
    tStartGlobal = currT;
    let refU = anyPerpendicular(currT);
    for (let i = 0; i < cp.steps.length; i++) {
      const st = cp.steps[i];
      if (st.stepType === 'straight') {
        validatePositive(st.lengthMm, `steps[${i}].lengthMm`, `Segmento reto #${i + 1}`, issues);
        if (issues.some((e) => e.severity === 'error')) return false;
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
        const rVal = resolveBendRadiusInput(
          st.bendRadiusMm,
          st.bendRadiusPresetId,
          `steps[${i}].bendRadiusMm`,
          presetRadiusMap,
          issues,
        );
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
          return false;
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
  return true;
}
