export type DirectionAxis = '+X' | '-X' | '+Y' | '-Y' | '+Z' | '-Z';
export type BendDirectionName = DirectionAxis | 'custom_roll';
export type EndType = 'plain' | 'flange' | 'diagonal_cut';
export type CutOrientation = 'top' | 'bottom' | 'left' | 'right' | 'custom';
export type CutLengthReference = 'extreme_tip' | 'centerline';
export type LegDimensionMode = 'centerline_to_end' | 'tangent_length';
export type OffsetType = 'horizontal' | 'vertical' | 'combined';
export type OffsetDefinitionMode = 'angle' | 'advance';
export type CompositeInputMode = 'centerline_legs' | 'sequential_steps';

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

export interface AppSettings {
  companyName: string;
  companyLogoDataUrl: string;
  defaultAuthor: string;
  defaultReviewer: string;
  defaultSheetFormat: SheetFormat;
  representation: RepresentationConfig;
  dimensioning: DimensioningSettings;
  layers: Record<CADLayerName, LayerStyleConfig>;
}

export interface FlangeSpec {
  thicknessMm?: number | null;
  outerDiameterMm?: number | null;
  boltCount?: number | null;
  boltHoleDiameterMm?: number | null;
  boltCircleDiameterMm?: number | null;
  boltAngleOffsetDeg?: number;
}

export interface DiagonalCutSpec {
  angleDeg: number;
  orientation: CutOrientation;
  customRollDeg?: number;
  lengthReference: CutLengthReference;
}

export interface EndSpec {
  endType: EndType;
  flange?: FlangeSpec | null;
  diagonalCut?: DiagonalCutSpec | null;
}

export interface StraightPipeParams {
  category: 'straight';
  lengthMm: number;
  outerDiameterMm?: number | null;
  startEnd: EndSpec;
  endEnd: EndSpec;
}

export interface DiagonalCutPipeParams {
  category: 'diagonal_cut';
  lengthMm: number;
  outerDiameterMm?: number | null;
  cutEnd: 'start' | 'end';
  diagonalCut: DiagonalCutSpec;
  oppositeEnd: EndSpec;
}

export interface BendPipeParams {
  category: 'bend';
  outerDiameterMm?: number | null;
  entryLengthMm: number;
  exitLengthMm: number;
  legDimensionMode: LegDimensionMode;
  bendAngleDeg: number;
  bendRadiusMm?: number | null;
  bendRadiusPresetId?: number | null;
  initialDirection: DirectionAxis;
  bendDirection: BendDirectionName;
  customRollDeg?: number;
  startEnd: EndSpec;
  endEnd: EndSpec;
}

export interface OffsetPipeParams {
  category: 'offset';
  outerDiameterMm?: number | null;
  offsetType: OffsetType;
  horizontalOffsetMm: number;
  verticalOffsetMm: number;
  definitionMode: OffsetDefinitionMode;
  bendAngleDeg?: number | null;
  advanceMm?: number | null;
  bendRadiusMm?: number | null;
  bendRadiusPresetId?: number | null;
  entryLengthMm: number;
  exitLengthMm: number;
  startEnd: EndSpec;
  endEnd: EndSpec;
}

export interface CenterlineLegSpec {
  direction: DirectionAxis;
  lengthMm: number;
  bendRadiusToNextMm?: number | null;
  bendRadiusPresetId?: number | null;
}

export interface StraightStepSpec {
  stepType: 'straight';
  lengthMm: number;
}

export interface BendStepSpec {
  stepType: 'bend';
  bendAngleDeg: number;
  bendRadiusMm?: number | null;
  bendRadiusPresetId?: number | null;
  direction: BendDirectionName;
  customRollDeg?: number;
}

export type CompositeStep = StraightStepSpec | BendStepSpec;

export interface CompositePipeParams {
  category: 'composite';
  outerDiameterMm?: number | null;
  inputMode: CompositeInputMode;
  initialDirection: DirectionAxis;
  legs: CenterlineLegSpec[];
  steps: CompositeStep[];
  startEnd: EndSpec;
  endEnd: EndSpec;
}

export type PartParameters =
  | StraightPipeParams
  | DiagonalCutPipeParams
  | BendPipeParams
  | OffsetPipeParams
  | CompositePipeParams;

export interface ValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  field?: string;
  message: string;
}

export interface StraightPrimitive3D {
  kind: 'straight';
  index: number;
  pStart: [number, number, number];
  pEnd: [number, number, number];
  direction: [number, number, number];
  lengthMm: number;
  startCutAngleDeg: number;
  startCutTiltDir?: [number, number, number] | null;
  endCutAngleDeg: number;
  endCutTiltDir?: [number, number, number] | null;
}

export interface ArcPrimitive3D {
  kind: 'arc';
  index: number;
  center: [number, number, number];
  pStart: [number, number, number];
  pEnd: [number, number, number];
  vertex: [number, number, number];
  tStart: [number, number, number];
  tEnd: [number, number, number];
  bendDir: [number, number, number];
  radiusMm: number;
  angleDeg: number;
  arcLengthMm: number;
}

export type Primitive3D = StraightPrimitive3D | ArcPrimitive3D;

export interface Flange3D {
  positionLabel: 'start' | 'end';
  centerFace: [number, number, number];
  outwardNormal: [number, number, number];
  thicknessMm: number;
  outerDiameterMm: number;
  pipeOuterDiameterMm: number;
  isGenericDimensions: boolean;
  boltCount?: number | null;
  boltHoleDiameterMm?: number | null;
  boltCircleDiameterMm?: number | null;
  boltAngleOffsetDeg: number;
}

export interface DimensionAnchor {
  code: string;
  label: string;
  dimType: 'linear' | 'angular' | 'radius' | 'diameter';
  value: number;
  unit: 'mm' | 'deg';
  p1_3d?: [number, number, number];
  p2_3d?: [number, number, number];
  vertex_3d?: [number, number, number];
}

export interface BoundingBox3D {
  minPt: [number, number, number];
  maxPt: [number, number, number];
  size: [number, number, number];
}

export interface PartGeometry3D {
  category: PartParameters['category'];
  origin: [number, number, number];
  startPoint: [number, number, number];
  endPoint: [number, number, number];
  effectivePipeOdMm: number;
  isGenericPipeOd: boolean;
  totalCenterlineLengthMm: number;
  primitives: Primitive3D[];
  flanges: Flange3D[];
  dimensionAnchors: DimensionAnchor[];
  boundingBox: BoundingBox3D;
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

export interface ComputedGeometryModel {
  geometry3d: PartGeometry3D;
  projections: Record<ViewType, Projection2D>;
  recommendedViews: ViewType[];
  summary: GeometrySummary;
}

export interface GeometryCalculationResult {
  valid: boolean;
  issues: ValidationIssue[];
  geometry: ComputedGeometryModel | null;
}

export type SheetFormat = 'A4' | 'A3' | 'A2' | 'A1' | 'A0';

export interface TitleBlockData {
  company: string;
  client: string;
  project: string;
  description: string;
  author: string;
  reviewer: string;
  date: string;
  scale: string;
  sheetNumber: string;
  revision: string;
  logoDataUrl?: string;
}

export interface BomItem {
  id?: number;
  projectId?: number;
  partId?: number | null;
  code: string;
  description: string;
  quantity: number;
  unit: string;
  notes: string;
}

export interface ProjectRecord {
  id: number;
  code: string;
  name: string;
  client: string;
  description: string;
  status: string;
  partsCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface PartRecord {
  id: number;
  projectId: number;
  partNumber: string;
  name: string;
  category: PartParameters['category'];
  quantity: number;
  parameters: PartParameters;
  dimensionOffsets: Record<string, number>;
  geometrySummary?: GeometrySummary | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface SheetRecord {
  id: number;
  projectId: number;
  name: string;
  format: SheetFormat;
  orientation: 'landscape' | 'portrait';
  partIds: number[];
  includeBom: boolean;
  titleBlock: TitleBlockData;
  createdAt: string;
  updatedAt: string;
}

export interface BendRadiusPreset {
  id: number;
  name: string;
  nominalDiameterLabel: string;
  radiusMm: number;
  notes: string;
}

export interface MaterialCatalogItem {
  id: number;
  code: string;
  description: string;
  unit: string;
  defaultNotes: string;
}

export interface PartTemplateItem {
  id: number;
  name: string;
  category: PartParameters['category'];
  description: string;
  parameters: PartParameters;
}

export interface ComponentFamilyDescriptor {
  id: PartParameters['category'];
  name: string;
  shortDescription: string;
  extensiblePluginReady: boolean;
}

export const COMPONENT_FAMILIES: ComponentFamilyDescriptor[] = [
  {
    id: 'straight',
    name: 'Tubos Retos',
    shortDescription: 'Trecho reto com extremidades lisas, flangeadas ou cortes especiais.',
    extensiblePluginReady: true,
  },
  {
    id: 'bend',
    name: 'Tubos com Curvas',
    shortDescription: 'Curva de 90°, 45° ou ângulo personalizado com trechos retos e raio informado.',
    extensiblePluginReady: true,
  },
  {
    id: 'offset',
    name: 'Tubos com Desvios',
    shortDescription: 'Desvios horizontais, verticais ou combinados com deslocamento entre eixos.',
    extensiblePluginReady: true,
  },
  {
    id: 'diagonal_cut',
    name: 'Tubos com Cortes Diagonais',
    shortDescription: 'Tubo com extremidade chanfrada em ângulo e referência dimensional configurável.',
    extensiblePluginReady: true,
  },
  {
    id: 'composite',
    name: 'Conjuntos e Peças Compostas',
    shortDescription: 'Múltiplas curvas 3D e segmentos retos combinados (ex: 3000 / 118 mm).',
    extensiblePluginReady: true,
  },
];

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

export const DEFAULT_APP_SETTINGS: AppSettings = {
  companyName: '',
  companyLogoDataUrl: '',
  defaultAuthor: '',
  defaultReviewer: '',
  defaultSheetFormat: 'A3',
  representation: DEFAULT_REPRESENTATION_CONFIG,
  dimensioning: DEFAULT_DIMENSIONING_SETTINGS,
  layers: DEFAULT_LAYERS,
};
