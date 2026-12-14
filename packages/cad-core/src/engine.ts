import { buildPartGeometry } from './builders.ts';
import { generateAutoDimensionsForView } from './dimensioning.ts';
import { determineRecommendedViews, generateProjections } from './projections.ts';
import {
  DEFAULT_DIMENSIONING_SETTINGS,
  DEFAULT_REPRESENTATION_CONFIG,
  type DimensioningSettings,
  type GeometryCalculationResult,
  type PartGeometry3D,
  type PartParameters,
  type Projection2D,
  type RepresentationConfig,
  type ViewType,
} from './types.ts';

export interface CalculateOptions {
  representation?: RepresentationConfig;
  dimensioning?: DimensioningSettings;
  presetRadiusMap?: Record<number, number>;
  manualDimensionOffsets?: Record<string, number>;
}

export function calculatePartGeometry(
  params: PartParameters,
  options: CalculateOptions = {},
): GeometryCalculationResult<PartGeometry3D> {
  const repCfg = options.representation ?? DEFAULT_REPRESENTATION_CONFIG;
  const dimCfg = options.dimensioning ?? DEFAULT_DIMENSIONING_SETTINGS;
  const presetMap = options.presetRadiusMap ?? {};
  const manualOffsets = options.manualDimensionOffsets ?? {};

  const { geometry3d, issues } = buildPartGeometry(params, repCfg, presetMap);
  if (!geometry3d || issues.some((i) => i.severity === 'error')) {
    return {
      valid: false,
      issues,
      geometry: null,
    };
  }

  const rawProjections = generateProjections(geometry3d);
  const projections = {} as Record<ViewType, Projection2D>;
  for (const viewKey of Object.keys(rawProjections) as ViewType[]) {
    projections[viewKey] = generateAutoDimensionsForView(
      viewKey,
      rawProjections[viewKey],
      dimCfg,
      manualOffsets,
    );
  }

  const recommendedViews = determineRecommendedViews(geometry3d);

  return {
    valid: true,
    issues,
    geometry: {
      geometry3d,
      projections,
      recommendedViews,
      summary: {
        valid: true,
        category: geometry3d.category,
        totalCenterlineLengthMm: geometry3d.totalCenterlineLengthMm,
        boundingBox3d: geometry3d.boundingBox,
        primitiveCount: geometry3d.primitives.length,
        flangeCount: geometry3d.flanges.length,
        isGenericPipeOd: geometry3d.isGenericPipeOd,
        recommendedViews,
      },
    },
  };
}
