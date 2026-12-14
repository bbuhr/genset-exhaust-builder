import type { Geometry3DPayload } from '@genset/contracts';

export * from '@genset/contracts';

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

export interface PartGeometry3D extends Geometry3DPayload {
  primitives: Primitive3D[];
  flanges: Flange3D[];
  dimensionAnchors: DimensionAnchor[];
}
