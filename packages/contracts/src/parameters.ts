export type DirectionAxis = '+X' | '-X' | '+Y' | '-Y' | '+Z' | '-Z';
export type BendDirectionName = DirectionAxis | 'custom_roll';
export type EndType = 'plain' | 'flange' | 'diagonal_cut';
export type CutOrientation = 'top' | 'bottom' | 'left' | 'right' | 'custom';
export type CutLengthReference = 'extreme_tip' | 'centerline';
export type LegDimensionMode = 'centerline_to_end' | 'tangent_length';
export type OffsetType = 'horizontal' | 'vertical' | 'combined';
export type OffsetDefinitionMode = 'angle' | 'advance';
export type CompositeInputMode = 'centerline_legs' | 'sequential_steps';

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
