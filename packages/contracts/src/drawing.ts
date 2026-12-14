import type { PartParameters } from './parameters.ts';

export type CADLayerName =
  | 'GEOMETRIA'
  | 'COTAS'
  | 'EIXOS'
  | 'FLANGES'
  | 'ANOTACOES'
  | 'IDENTIFICACAO'
  | 'MOLDURA';

export type ViewType = 'FRONT' | 'TOP' | 'LEFT_SIDE' | 'ISOMETRIC';

export interface LayerStyleConfig {
  layer: CADLayerName;
  label: string;
  colorHex: string;
  aciColor: number;
  lineWidthMm: number;
  lineType: 'CONTINUOUS' | 'DASHDOT' | 'DASHED';
  visible: boolean;
}

export interface RepresentationConfig {
  genericPipeOuterDiameterMm: number;
  genericFlangeOverhangMm: number;
  genericFlangeThicknessMm: number;
}

export interface DimensioningSettings {
  textHeightMm: number;
  tickSizeMm: number;
  extensionOvershootMm: number;
  offsetStepMm: number;
  decimalPlaces: number;
  showRadiusPrefix: boolean;
}

export interface ValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  field?: string;
  message: string;
}

export interface BoundingBox3D {
  minPt: [number, number, number];
  maxPt: [number, number, number];
  size: [number, number, number];
}

export interface Line2D {
  entityType: 'line';
  layer: CADLayerName;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  visibility: 'visible' | 'hidden';
}

export interface Arc2D {
  entityType: 'arc';
  layer: CADLayerName;
  cx: number;
  cy: number;
  radius: number;
  startAngleDeg: number;
  endAngleDeg: number;
  ccw: boolean;
  visibility: 'visible' | 'hidden';
}

export interface Circle2D {
  entityType: 'circle';
  layer: CADLayerName;
  cx: number;
  cy: number;
  radius: number;
  visibility: 'visible' | 'hidden';
}

export interface Ellipse2D {
  entityType: 'ellipse';
  layer: CADLayerName;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  rotationDeg: number;
  visibility: 'visible' | 'hidden';
}

export interface Polyline2D {
  entityType: 'polyline';
  layer: CADLayerName;
  points: [number, number][];
  closed: boolean;
  visibility: 'visible' | 'hidden';
}

export interface Text2D {
  entityType: 'text';
  layer: CADLayerName;
  x: number;
  y: number;
  text: string;
  height: number;
  rotationDeg?: number;
  align?: 'left' | 'center' | 'right';
}

export type Entity2D = Line2D | Arc2D | Circle2D | Ellipse2D | Polyline2D | Text2D;

export interface BoundingBox2D {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export interface AutoDimension2D {
  id: string;
  code: string;
  label: string;
  dimType: 'linear' | 'angular' | 'radius' | 'diameter';
  orientation?: 'horizontal' | 'vertical' | 'aligned';
  value: number;
  text: string;
  p1: [number, number];
  p2: [number, number];
  dimLineP1: [number, number];
  dimLineP2: [number, number];
  textPos: [number, number];
  textRotationDeg: number;
  offsetPx: number;
  entities: Entity2D[];
}

export interface ProjectedAnchor {
  code: string;
  label: string;
  dimType: 'linear' | 'angular' | 'radius' | 'diameter';
  value: number;
  unit: 'mm' | 'deg';
  p1_2d?: [number, number];
  p2_2d?: [number, number];
  vertex_2d?: [number, number];
}

export interface Projection2D {
  view: ViewType;
  title: string;
  entities: Entity2D[];
  dimensions: AutoDimension2D[];
  boundingBox: BoundingBox2D;
  projectedAnchors: ProjectedAnchor[];
}

export interface GeometrySummary {
  valid: boolean;
  category: PartParameters['category'];
  totalCenterlineLengthMm: number;
  boundingBox3d: BoundingBox3D;
  primitiveCount: number;
  flangeCount: number;
  isGenericPipeOd: boolean;
  recommendedViews: ViewType[];
}

export interface Geometry3DPayload {
  category: PartParameters['category'];
  origin: [number, number, number];
  startPoint: [number, number, number];
  endPoint: [number, number, number];
  effectivePipeOdMm: number;
  isGenericPipeOd: boolean;
  totalCenterlineLengthMm: number;
  primitives: ReadonlyArray<unknown>;
  flanges: ReadonlyArray<unknown>;
  dimensionAnchors: ReadonlyArray<unknown>;
  boundingBox: BoundingBox3D;
}

export interface ComputedGeometryModel<TGeometry3D = Geometry3DPayload> {
  geometry3d: TGeometry3D;
  projections: Record<ViewType, Projection2D>;
  recommendedViews: ViewType[];
  summary: GeometrySummary;
}

export interface GeometryCalculationResult<TGeometry3D = Geometry3DPayload> {
  valid: boolean;
  issues: ValidationIssue[];
  geometry: ComputedGeometryModel<TGeometry3D> | null;
}

export const DEFAULT_REPRESENTATION_CONFIG: RepresentationConfig = {
  genericPipeOuterDiameterMm: 100,
  genericFlangeOverhangMm: 35,
  genericFlangeThicknessMm: 12,
};

export const DEFAULT_DIMENSIONING_SETTINGS: DimensioningSettings = {
  textHeightMm: 18,
  tickSizeMm: 12,
  extensionOvershootMm: 14,
  offsetStepMm: 45,
  decimalPlaces: 0,
  showRadiusPrefix: true,
};

export const DEFAULT_LAYERS: Record<CADLayerName, LayerStyleConfig> = {
  GEOMETRIA: {
    layer: 'GEOMETRIA',
    label: 'Geometria Principal',
    colorHex: '#1D4ED8',
    aciColor: 5,
    lineWidthMm: 0.35,
    lineType: 'CONTINUOUS',
    visible: true,
  },
  COTAS: {
    layer: 'COTAS',
    label: 'Cotas e Chamadas',
    colorHex: '#DC2626',
    aciColor: 1,
    lineWidthMm: 0.18,
    lineType: 'CONTINUOUS',
    visible: true,
  },
  EIXOS: {
    layer: 'EIXOS',
    label: 'Linhas de Centro / Eixos',
    colorHex: '#0891B2',
    aciColor: 4,
    lineWidthMm: 0.15,
    lineType: 'DASHDOT',
    visible: true,
  },
  FLANGES: {
    layer: 'FLANGES',
    label: 'Flanges e Furação',
    colorHex: '#1D4ED8',
    aciColor: 5,
    lineWidthMm: 0.30,
    lineType: 'CONTINUOUS',
    visible: true,
  },
  ANOTACOES: {
    layer: 'ANOTACOES',
    label: 'Anotações Auxiliares',
    colorHex: '#0891B2',
    aciColor: 4,
    lineWidthMm: 0.18,
    lineType: 'CONTINUOUS',
    visible: true,
  },
  IDENTIFICACAO: {
    layer: 'IDENTIFICACAO',
    label: 'Identificação e Títulos',
    colorHex: '#DC2626',
    aciColor: 1,
    lineWidthMm: 0.25,
    lineType: 'CONTINUOUS',
    visible: true,
  },
  MOLDURA: {
    layer: 'MOLDURA',
    label: 'Moldura e Carimbo',
    colorHex: '#16A34A',
    aciColor: 3,
    lineWidthMm: 0.35,
    lineType: 'CONTINUOUS',
    visible: true,
  },
};
