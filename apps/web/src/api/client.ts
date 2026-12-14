import type {
  AppSettings,
  BendRadiusPreset,
  BomItem,
  GeometryCalculationResult,
  MaterialCatalogItem,
  PartParameters,
  PartRecord,
  PartTemplateItem,
  ProjectRecord,
  SheetFormat,
  SheetRecord,
  TitleBlockData,
  ViewType,
} from '@genset/contracts';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '');

function resolveApiUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  return `${API_BASE_URL}${url.startsWith('/') ? url : `/${url}`}`;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(resolveApiUrl(url), {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  if (!res.ok) {
    const text = await res.text();
    let parsed: { message?: string; issues?: unknown[] } | null = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
    throw new Error(parsed?.message || `Erro HTTP ${res.status}`);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

async function downloadBinary(url: string, body: unknown, fallbackFilename: string): Promise<void> {
  const res = await fetch(resolveApiUrl(url), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    let msg = `Erro HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(text) as { message?: string };
      if (parsed.message) msg = parsed.message;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = fallbackFilename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objUrl);
}

export interface DashboardData {
  totalProjects: number;
  totalParts: number;
  totalSheets: number;
  recentProjects: ProjectRecord[];
}

export const api = {
  getDashboard: () => requestJson<DashboardData>('/api/dashboard'),

  listProjects: (search?: string) =>
    requestJson<ProjectRecord[]>(
      `/api/projects${search ? `?search=${encodeURIComponent(search)}` : ''}`,
    ),
  createProject: (payload: {
    code: string;
    name: string;
    client: string;
    description: string;
    status: string;
  }) => requestJson<ProjectRecord>('/api/projects', { method: 'POST', body: JSON.stringify(payload) }),
  updateProject: (
    id: number,
    payload: Partial<{ code: string; name: string; client: string; description: string; status: string }>,
  ) => requestJson<ProjectRecord>(`/api/projects/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  duplicateProject: (id: number) =>
    requestJson<ProjectRecord>(`/api/projects/${id}/duplicate`, { method: 'POST' }),
  deleteProject: (id: number) =>
    requestJson<void>(`/api/projects/${id}`, { method: 'DELETE' }),

  listParts: (projectId: number) => requestJson<PartRecord[]>(`/api/projects/${projectId}/parts`),
  createPart: (
    projectId: number,
    payload: {
      partNumber: string;
      name: string;
      quantity: number;
      parameters: PartParameters;
      dimensionOffsets: Record<string, number>;
      notes: string;
    },
  ) =>
    requestJson<PartRecord>(`/api/projects/${projectId}/parts`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updatePart: (
    partId: number,
    payload: {
      partNumber?: string;
      name?: string;
      quantity?: number;
      parameters?: PartParameters;
      dimensionOffsets?: Record<string, number>;
      notes?: string;
    },
  ) => requestJson<PartRecord>(`/api/parts/${partId}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deletePart: (partId: number) => requestJson<void>(`/api/parts/${partId}`, { method: 'DELETE' }),

  calculateGeometry: (parameters: PartParameters, manualDimensionOffsets: Record<string, number> = {}) =>
    requestJson<GeometryCalculationResult>('/api/geometry/calculate', {
      method: 'POST',
      body: JSON.stringify({ parameters, manualDimensionOffsets }),
    }),

  listSheets: (projectId: number) => requestJson<SheetRecord[]>(`/api/projects/${projectId}/sheets`),
  createSheet: (
    projectId: number,
    payload: {
      name: string;
      format: SheetFormat;
      orientation: 'landscape' | 'portrait';
      partIds: number[];
      includeBom: boolean;
      titleBlock: TitleBlockData;
    },
  ) =>
    requestJson<SheetRecord>(`/api/projects/${projectId}/sheets`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateSheet: (
    sheetId: number,
    payload: Partial<{
      name: string;
      format: SheetFormat;
      orientation: 'landscape' | 'portrait';
      partIds: number[];
      includeBom: boolean;
      titleBlock: TitleBlockData;
    }>,
  ) => requestJson<SheetRecord>(`/api/sheets/${sheetId}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteSheet: (sheetId: number) => requestJson<void>(`/api/sheets/${sheetId}`, { method: 'DELETE' }),

  listBom: (projectId: number) => requestJson<BomItem[]>(`/api/projects/${projectId}/bom`),
  createBomItem: (projectId: number, item: Omit<BomItem, 'id' | 'projectId'>) =>
    requestJson<BomItem>(`/api/projects/${projectId}/bom`, { method: 'POST', body: JSON.stringify(item) }),
  deleteBomItem: (id: number) => requestJson<void>(`/api/bom/${id}`, { method: 'DELETE' }),

  listBendPresets: () => requestJson<BendRadiusPreset[]>('/api/library/bend-radii'),
  createBendPreset: (payload: Omit<BendRadiusPreset, 'id'>) =>
    requestJson<BendRadiusPreset>('/api/library/bend-radii', { method: 'POST', body: JSON.stringify(payload) }),
  deleteBendPreset: (id: number) => requestJson<void>(`/api/library/bend-radii/${id}`, { method: 'DELETE' }),

  listMaterials: () => requestJson<MaterialCatalogItem[]>('/api/library/materials'),
  createMaterial: (payload: Omit<MaterialCatalogItem, 'id'>) =>
    requestJson<MaterialCatalogItem>('/api/library/materials', { method: 'POST', body: JSON.stringify(payload) }),
  deleteMaterial: (id: number) => requestJson<void>(`/api/library/materials/${id}`, { method: 'DELETE' }),

  listTemplates: () => requestJson<PartTemplateItem[]>('/api/library/templates'),
  createTemplate: (payload: { name: string; description: string; parameters: PartParameters }) =>
    requestJson<PartTemplateItem>('/api/library/templates', { method: 'POST', body: JSON.stringify(payload) }),
  deleteTemplate: (id: number) => requestJson<void>(`/api/library/templates/${id}`, { method: 'DELETE' }),

  getSettings: () => requestJson<AppSettings>('/api/settings'),
  updateSettings: (settings: AppSettings) =>
    requestJson<AppSettings>('/api/settings', { method: 'PUT', body: JSON.stringify(settings) }),

  exportPartDxf: (
    parameters: PartParameters,
    dimensionOffsets: Record<string, number>,
    view: ViewType,
    filename: string,
  ) =>
    downloadBinary(
      '/api/export/dxf',
      { mode: 'part', parameters, dimensionOffsets, view, filename },
      filename,
    ),
  exportPartPdf: (
    parameters: PartParameters,
    dimensionOffsets: Record<string, number>,
    view: ViewType,
    filename: string,
  ) =>
    downloadBinary(
      '/api/export/pdf',
      { mode: 'part', parameters, dimensionOffsets, view, filename },
      filename,
    ),
  exportSheetDxf: (
    payload: {
      projectId: number;
      format: SheetFormat;
      orientation: 'landscape' | 'portrait';
      partIds: number[];
      includeBom: boolean;
      titleBlock: TitleBlockData;
    },
    filename: string,
  ) => downloadBinary('/api/export/dxf', { mode: 'sheet', ...payload, filename }, filename),
  exportSheetPdf: (
    payload: {
      projectId: number;
      format: SheetFormat;
      orientation: 'landscape' | 'portrait';
      partIds: number[];
      includeBom: boolean;
      titleBlock: TitleBlockData;
    },
    filename: string,
  ) => downloadBinary('/api/export/pdf', { mode: 'sheet', ...payload, filename }, filename),
  exportSheetDwg: (payload: {
    projectId: number;
    format: SheetFormat;
    orientation: 'landscape' | 'portrait';
    partIds: number[];
    includeBom: boolean;
    titleBlock: TitleBlockData;
  }) => downloadBinary('/api/export/dwg', { mode: 'sheet', ...payload, filename: 'prancha.dwg' }, 'prancha.dwg'),
  exportBomXlsx: (projectId: number, filename: string) =>
    downloadBinary('/api/export/xlsx', { projectId, filename }, filename),
};
