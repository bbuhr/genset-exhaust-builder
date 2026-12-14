import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type BendRadiusPreset,
  type BomItem,
  type GeometrySummary,
  type MaterialCatalogItem,
  type PartParameters,
  type PartRecord,
  type PartTemplateItem,
  type ProjectRecord,
  type SheetFormat,
  type SheetRecord,
  type TitleBlockData,
} from '@genset/contracts';
import { PersistenceError } from './errors.ts';

export interface ProjectRow {
  id: number | string;
  code: string;
  name: string;
  client: string;
  description: string;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface PartRow {
  id: number | string;
  project_id: number | string;
  part_number: string;
  name: string;
  category: string;
  quantity: number | string;
  parameters_json: PartParameters | string;
  dimension_offsets_json: Record<string, number> | string;
  geometry_summary_json: GeometrySummary | string | null;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface SheetRow {
  id: number | string;
  project_id: number | string;
  name: string;
  format: string;
  orientation: string;
  part_ids_json: number[] | string;
  include_bom: boolean | number;
  title_block_json: TitleBlockData | string;
  created_at: string;
  updated_at: string;
}

export interface BomItemRow {
  id: number | string;
  project_id: number | string;
  part_id: number | string | null;
  code: string;
  description: string;
  quantity: number | string;
  unit: string;
  notes: string;
}

export interface BendRadiusPresetRow {
  id: number | string;
  name: string;
  nominal_diameter_label: string;
  radius_mm: number | string;
  notes: string;
}

export interface MaterialCatalogRow {
  id: number | string;
  code: string;
  description: string;
  unit: string;
  default_notes: string;
}

export interface PartTemplateRow {
  id: number | string;
  name: string;
  category: string;
  description: string;
  parameters_json: PartParameters | string;
}

export interface AppSettingRow {
  key: string;
  value_json: Partial<AppSettings> | string;
}

function parseJsonValue<T>(raw: T | string | null | undefined, fieldName: string): T {
  if (raw === null || raw === undefined) {
    throw new PersistenceError(
      'CONVERSION_ERROR',
      500,
      `Campo obrigatório ausente na leitura do banco (${fieldName}).`,
      'CONVERSION_ERROR',
    );
  }
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as T;
    } catch {
      throw new PersistenceError(
        'CONVERSION_ERROR',
        500,
        `Erro ao converter dados estruturados do banco (${fieldName}).`,
        'CONVERSION_ERROR',
      );
    }
  }
  return raw;
}

function toFiniteNumber(raw: unknown, fieldName: string): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    throw new PersistenceError(
      'CONVERSION_ERROR',
      500,
      `Valor numérico inválido retornado pelo banco (${fieldName}).`,
      'CONVERSION_ERROR',
    );
  }
  return n;
}

export function mapProjectRow(row: ProjectRow, partsCount: number): ProjectRecord {
  return {
    id: toFiniteNumber(row.id, 'projects.id'),
    code: String(row.code),
    name: String(row.name),
    client: String(row.client ?? ''),
    description: String(row.description ?? ''),
    status: String(row.status ?? 'em_elaboracao'),
    partsCount,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapPartRow(row: PartRow): PartRecord {
  const parameters = parseJsonValue<PartParameters>(row.parameters_json, 'parts.parameters_json');
  const dimensionOffsets =
    row.dimension_offsets_json === null || row.dimension_offsets_json === undefined
      ? {}
      : parseJsonValue<Record<string, number>>(
          row.dimension_offsets_json,
          'parts.dimension_offsets_json',
        );
  const geometrySummary =
    row.geometry_summary_json === null || row.geometry_summary_json === undefined
      ? null
      : parseJsonValue<GeometrySummary>(row.geometry_summary_json, 'parts.geometry_summary_json');

  return {
    id: toFiniteNumber(row.id, 'parts.id'),
    projectId: toFiniteNumber(row.project_id, 'parts.project_id'),
    partNumber: String(row.part_number),
    name: String(row.name),
    category: String(row.category) as PartParameters['category'],
    quantity: toFiniteNumber(row.quantity, 'parts.quantity'),
    parameters,
    dimensionOffsets,
    geometrySummary,
    notes: String(row.notes ?? ''),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapSheetRow(row: SheetRow): SheetRecord {
  const partIdsRaw =
    row.part_ids_json === null || row.part_ids_json === undefined
      ? []
      : parseJsonValue<number[]>(row.part_ids_json, 'sheets.part_ids_json');
  const titleBlock = parseJsonValue<TitleBlockData>(row.title_block_json, 'sheets.title_block_json');

  return {
    id: toFiniteNumber(row.id, 'sheets.id'),
    projectId: toFiniteNumber(row.project_id, 'sheets.project_id'),
    name: String(row.name),
    format: String(row.format) as SheetFormat,
    orientation: (row.orientation === 'portrait' ? 'portrait' : 'landscape'),
    partIds: Array.isArray(partIdsRaw) ? partIdsRaw.map(Number) : [],
    includeBom: Boolean(row.include_bom),
    titleBlock,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapBomRow(row: BomItemRow): BomItem {
  return {
    id: toFiniteNumber(row.id, 'bom_items.id'),
    projectId: toFiniteNumber(row.project_id, 'bom_items.project_id'),
    partId:
      row.part_id === null || row.part_id === undefined
        ? null
        : toFiniteNumber(row.part_id, 'bom_items.part_id'),
    code: String(row.code),
    description: String(row.description),
    quantity: toFiniteNumber(row.quantity, 'bom_items.quantity'),
    unit: String(row.unit ?? 'UN'),
    notes: String(row.notes ?? ''),
  };
}

export function mapBendPresetRow(row: BendRadiusPresetRow): BendRadiusPreset {
  return {
    id: toFiniteNumber(row.id, 'bend_radius_presets.id'),
    name: String(row.name),
    nominalDiameterLabel: String(row.nominal_diameter_label ?? ''),
    radiusMm: toFiniteNumber(row.radius_mm, 'bend_radius_presets.radius_mm'),
    notes: String(row.notes ?? ''),
  };
}

export function mapMaterialCatalogRow(row: MaterialCatalogRow): MaterialCatalogItem {
  return {
    id: toFiniteNumber(row.id, 'material_catalog.id'),
    code: String(row.code),
    description: String(row.description),
    unit: String(row.unit ?? 'UN'),
    defaultNotes: String(row.default_notes ?? ''),
  };
}

export function mapPartTemplateRow(row: PartTemplateRow): PartTemplateItem {
  return {
    id: toFiniteNumber(row.id, 'part_templates.id'),
    name: String(row.name),
    category: String(row.category) as PartParameters['category'],
    description: String(row.description ?? ''),
    parameters: parseJsonValue<PartParameters>(
      row.parameters_json,
      'part_templates.parameters_json',
    ),
  };
}

export function mergeAppSettings(raw: Partial<AppSettings> | string | null | undefined): AppSettings {
  if (!raw) return DEFAULT_APP_SETTINGS;
  const parsed = parseJsonValue<Partial<AppSettings>>(raw, 'app_settings.value_json');
  return {
    ...DEFAULT_APP_SETTINGS,
    ...parsed,
    representation: {
      ...DEFAULT_APP_SETTINGS.representation,
      ...(parsed.representation ?? {}),
    },
    dimensioning: {
      ...DEFAULT_APP_SETTINGS.dimensioning,
      ...(parsed.dimensioning ?? {}),
    },
    layers: {
      ...DEFAULT_APP_SETTINGS.layers,
      ...(parsed.layers ?? {}),
    },
  };
}
