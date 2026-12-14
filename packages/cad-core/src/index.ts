export { calculatePartGeometry, type CalculateOptions } from './engine.ts';
export * from './builders.ts';
export {
  VIEW_CAMERAS,
  computeBBox2D,
  determineRecommendedViews,
  generateProjections,
} from './projections.ts';
export { generateAutoDimensionsForView } from './dimensioning.ts';
export {
  validatePositive,
  validateEndSpec,
  validateBendRadius,
  validatePrimitivesPostBuild,
} from './validators.ts';
export {
  EPS,
  Vec3,
  round4,
  round6,
  DIRECTION_MAP,
  rotateRodrigues,
  anyPerpendicular,
  segmentSegmentClosestPoints3D,
  segmentSegmentDistance3D,
} from './math3d.ts';
export {
  SHEET_DIMENSIONS_MM,
  buildTechnicalSheet,
  type BuiltSheetDrawing,
} from './sheetLayout.ts';
export { exportEntitiesToDxf } from './dxfExporter.ts';
export type {
  StraightPrimitive3D,
  ArcPrimitive3D,
  Primitive3D,
  Flange3D,
  DimensionAnchor,
  PartGeometry3D,
} from './types.ts';
