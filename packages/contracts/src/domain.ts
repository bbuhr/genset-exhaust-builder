import {
  DEFAULT_DIMENSIONING_SETTINGS,
  DEFAULT_LAYERS,
  DEFAULT_REPRESENTATION_CONFIG,
  type CADLayerName,
  type DimensioningSettings,
  type GeometrySummary,
  type LayerStyleConfig,
  type RepresentationConfig,
} from './drawing.ts';
import type { PartParameters } from './parameters.ts';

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
