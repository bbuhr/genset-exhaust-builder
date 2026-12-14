import type { DiagonalCutPipeParams, StraightPipeParams } from '../types.ts';
import type { BuilderContext } from './shared.ts';
import { buildStraightGeometry } from './straight.ts';

export function toStraightPipeParams(dp: DiagonalCutPipeParams): StraightPipeParams {
  return {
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
}

export function buildDiagonalCutGeometry(dp: DiagonalCutPipeParams, ctx: BuilderContext): boolean {
  return buildStraightGeometry(toStraightPipeParams(dp), ctx);
}
