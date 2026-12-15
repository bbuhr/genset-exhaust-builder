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

const metaEnv = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};
const API_BASE_URL = (metaEnv.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '');

export interface ApiAuthHandlers {
  getAccessToken: () => Promise<string | null>;
  refreshAccessToken: () => Promise<string | null>;
  onSessionExpired?: (message?: string) => Promise<void> | void;
}

export interface ApiErrorOptions {
  status: number;
  code?: string;
  issues?: unknown[];
}

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly issues?: unknown[];

  constructor(message: string, options: ApiErrorOptions) {
    super(message);
    this.name = 'ApiError';
    this.status = options.status;
    this.code = options.code;
    this.issues = options.issues;
  }
}

let authHandlers: ApiAuthHandlers | null = null;

export function configureApiAuth(handlers: ApiAuthHandlers | null): void {
  authHandlers = handlers;
}

export function resetApiAuthForTests(): void {
  authHandlers = null;
}

function resolveApiUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  return `${API_BASE_URL}${url.startsWith('/') ? url : `/${url}`}`;
}

function defaultMessageForStatus(status: number): string {
  if (status === 401) return 'Sua sessão expirou. Faça login novamente para continuar.';
  if (status === 403) return 'Você não tem permissão para acessar ou alterar este recurso.';
  if (status === 404) return 'Recurso não encontrado ou indisponível para a sua conta.';
  if (status === 422) return 'Os dados enviados não passaram na validação técnica.';
  if (status === 503 || status === 504) {
    return 'Serviço temporariamente indisponível. Verifique sua conexão ou tente novamente em instantes.';
  }
  return `Erro HTTP ${status}`;
}

async function parseErrorResponse(res: Response): Promise<ApiError> {
  const text = await res.text();
  let parsed: { code?: string; message?: string; issues?: unknown[] } | null = null;
  try {
    parsed = JSON.parse(text) as { code?: string; message?: string; issues?: unknown[] };
  } catch {
    parsed = null;
  }

  const message =
    parsed?.message && parsed.message.trim().length > 0
      ? parsed.message
      : defaultMessageForStatus(res.status);

  return new ApiError(message, {
    status: res.status,
    code: parsed?.code,
    issues: parsed?.issues,
  });
}

interface FetchWithAuthOptions extends RequestInit {
  skipAuth?: boolean;
}

async function executeFetch(url: string, options: FetchWithAuthOptions = {}): Promise<Response> {
  const { skipAuth = false, headers: rawHeaders, ...rest } = options;
  const resolvedUrl = resolveApiUrl(url);

  const buildHeaders = (token: string | null): Record<string, string> => {
    const baseHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      ...((rawHeaders as Record<string, string> | undefined) ?? {}),
    };
    if (!skipAuth && token) {
      baseHeaders.Authorization = `Bearer ${token}`;
    }
    return baseHeaders;
  };

  let token: string | null = null;
  if (!skipAuth && authHandlers) {
    token = await authHandlers.getAccessToken();
    if (!token) {
      token = await authHandlers.refreshAccessToken();
    }
    if (!token) {
      const msg = 'Sua sessão expirou ou não está ativa. Faça login novamente.';
      await authHandlers.onSessionExpired?.(msg);
      throw new ApiError(msg, { status: 401, code: 'UNAUTHORIZED' });
    }
  }

  let res: Response;
  try {
    res = await fetch(resolvedUrl, {
      ...rest,
      headers: buildHeaders(token),
    });
  } catch {
    throw new ApiError(
      'Não foi possível conectar ao servidor da API. Verifique sua conexão e tente novamente.',
      { status: 503, code: 'NETWORK_ERROR' },
    );
  }

  if (res.status === 401 && !skipAuth && authHandlers) {
    const refreshedToken = await authHandlers.refreshAccessToken();
    if (!refreshedToken) {
      const msg = 'Sua sessão expirou. Faça login novamente para continuar.';
      await authHandlers.onSessionExpired?.(msg);
      throw new ApiError(msg, { status: 401, code: 'UNAUTHORIZED' });
    }

    let retryRes: Response;
    try {
      retryRes = await fetch(resolvedUrl, {
        ...rest,
        headers: buildHeaders(refreshedToken),
      });
    } catch {
      throw new ApiError(
        'Não foi possível conectar ao servidor da API. Verifique sua conexão e tente novamente.',
        { status: 503, code: 'NETWORK_ERROR' },
      );
    }

    if (retryRes.status === 401) {
      const msg = 'Sua sessão expirou. Faça login novamente para continuar.';
      await authHandlers.onSessionExpired?.(msg);
      throw new ApiError(msg, { status: 401, code: 'UNAUTHORIZED' });
    }

    return retryRes;
  }

  return res;
}

async function requestJson<T>(url: string, options?: FetchWithAuthOptions): Promise<T> {
  const res = await executeFetch(url, options);
  if (!res.ok) {
    throw await parseErrorResponse(res);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

async function downloadBinary(url: string, body: unknown, fallbackFilename: string): Promise<void> {
  const res = await executeFetch(url, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw await parseErrorResponse(res);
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

export interface HealthResponse {
  status: string;
  database?: {
    provider: string;
    configured: boolean;
    connected: boolean;
  };
}

export interface DashboardData {
  totalProjects: number;
  totalParts: number;
  totalSheets: number;
  recentProjects: ProjectRecord[];
}

export const api = {
  getHealth: () => requestJson<HealthResponse>('/api/health', { skipAuth: true }),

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
