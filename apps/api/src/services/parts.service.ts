import { calculatePartGeometry } from '@genset/cad-core';
import type { GeometryCalculationResult, PartParameters, PartRecord } from '@genset/contracts';
import { DomainError } from '../database/errors.ts';
import type { RepositoriesBundle } from '../repositories/index.ts';

function nowIso(): string {
  return new Date().toISOString();
}

function parsePositiveIntegerQuantity(raw: unknown): number {
  if (
    raw === null ||
    raw === undefined ||
    (typeof raw !== 'number' && (typeof raw !== 'string' || raw.trim() === ''))
  ) {
    throw new DomainError(400, 'Quantidade da peça deve ser um número inteiro maior ou igual a 1.');
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    throw new DomainError(400, 'Quantidade da peça deve ser um número inteiro maior ou igual a 1.');
  }
  return value;
}

function assertPayloadMatchesProjectId(
  payload: Record<string, unknown>,
  expectedProjectId: number,
): void {
  for (const [key, rawVal] of Object.entries(payload)) {
    if (key.toLowerCase().replace(/_/g, '') !== 'projectid' || rawVal === undefined) {
      continue;
    }
    const parsed =
      typeof rawVal === 'number' || (typeof rawVal === 'string' && rawVal.trim() !== '')
        ? Number(rawVal)
        : NaN;
    if (!Number.isInteger(parsed) || parsed <= 0 || parsed !== expectedProjectId) {
      throw new DomainError(400, 'Não é permitido alterar ou vincular a peça a outro projeto.');
    }
  }
}

export class PartsService {
  constructor(private readonly repos: RepositoriesBundle) {}

  async listParts(projectId: number): Promise<PartRecord[]> {
    const project = await this.repos.projects.findById(projectId);
    if (!project) {
      throw new DomainError(404, 'Projeto não encontrado.');
    }
    return this.repos.parts.listByProject(projectId);
  }

  async createPart(
    projectId: number,
    payload: {
      partNumber?: string;
      name?: string;
      quantity?: number;
      parameters?: PartParameters;
      dimensionOffsets?: Record<string, number>;
      notes?: string;
    },
  ): Promise<PartRecord> {
    const project = await this.repos.projects.findById(projectId);
    if (!project) {
      throw new DomainError(404, 'Projeto não encontrado.');
    }
    if (
      typeof payload.partNumber !== 'string' ||
      !payload.partNumber.trim() ||
      typeof payload.name !== 'string' ||
      !payload.name.trim() ||
      !payload.parameters
    ) {
      throw new DomainError(400, 'Identificação, nome e parâmetros da peça são obrigatórios.');
    }

    const quantity =
      payload.quantity === undefined ? 1 : parsePositiveIntegerQuantity(payload.quantity);

    const [appSettings, presetMap] = await Promise.all([
      this.repos.settings.getAppSettings(),
      this.repos.presets.getRadiusMap(),
    ]);
    const dimensionOffsets = payload.dimensionOffsets ?? {};
    const calc = calculatePartGeometry(payload.parameters, {
      representation: appSettings.representation,
      dimensioning: appSettings.dimensioning,
      presetRadiusMap: presetMap,
      manualDimensionOffsets: dimensionOffsets,
    });

    if (!calc.valid || !calc.geometry) {
      throw new DomainError(422, 'Parâmetros geométricos inválidos.', calc.issues);
    }

    const ts = nowIso();
    const created = await this.repos.parts.create({
      projectId,
      partNumber: payload.partNumber.trim(),
      name: payload.name.trim(),
      category: payload.parameters.category,
      quantity,
      parameters: payload.parameters,
      dimensionOffsets,
      geometrySummary: calc.geometry.summary,
      notes: String(payload.notes ?? ''),
      createdAt: ts,
      updatedAt: ts,
    });

    await this.repos.projects.touchUpdatedAt(projectId, ts);
    return created;
  }

  async updatePart(
    id: number,
    payload: {
      projectId?: unknown;
      project_id?: unknown;
      partNumber?: string;
      name?: string;
      quantity?: number;
      parameters?: PartParameters;
      dimensionOffsets?: Record<string, number>;
      notes?: string;
    } & Record<string, unknown>,
  ): Promise<PartRecord> {
    const existing = await this.repos.parts.findById(id);
    if (!existing) {
      throw new DomainError(404, 'Peça não encontrada.');
    }
    const project = await this.repos.projects.findById(existing.projectId);
    if (!project) {
      throw new DomainError(404, 'Projeto não encontrado.');
    }

    assertPayloadMatchesProjectId(payload, existing.projectId);

    let nextPartNumber = existing.partNumber;
    if (payload.partNumber !== undefined) {
      if (typeof payload.partNumber !== 'string' || !payload.partNumber.trim()) {
        throw new DomainError(400, 'Identificação da peça não pode ser vazia.');
      }
      nextPartNumber = payload.partNumber.trim();
    }

    let nextName = existing.name;
    if (payload.name !== undefined) {
      if (typeof payload.name !== 'string' || !payload.name.trim()) {
        throw new DomainError(400, 'Nome da peça não pode ser vazio.');
      }
      nextName = payload.name.trim();
    }

    const nextQuantity =
      payload.quantity === undefined
        ? existing.quantity
        : parsePositiveIntegerQuantity(payload.quantity);

    const parameters = payload.parameters ?? existing.parameters;
    const dimensionOffsets = payload.dimensionOffsets ?? existing.dimensionOffsets;
    const [appSettings, presetMap] = await Promise.all([
      this.repos.settings.getAppSettings(),
      this.repos.presets.getRadiusMap(),
    ]);

    const calc = calculatePartGeometry(parameters, {
      representation: appSettings.representation,
      dimensioning: appSettings.dimensioning,
      presetRadiusMap: presetMap,
      manualDimensionOffsets: dimensionOffsets,
    });

    if (!calc.valid || !calc.geometry) {
      throw new DomainError(422, 'Parâmetros geométricos inválidos.', calc.issues);
    }

    const ts = nowIso();
    const updated = await this.repos.parts.update(
      id,
      {
        partNumber: nextPartNumber,
        name: nextName,
        category: parameters.category,
        quantity: nextQuantity,
        parameters,
        dimensionOffsets,
        geometrySummary: calc.geometry.summary,
        notes: String(payload.notes ?? existing.notes),
        updatedAt: ts,
      },
      existing.projectId,
    );

    if (!updated) {
      throw new DomainError(404, 'Peça não encontrada.');
    }

    await this.repos.projects.touchUpdatedAt(existing.projectId, ts);
    return updated;
  }

  async deletePart(id: number): Promise<void> {
    const existing = await this.repos.parts.findById(id);
    if (!existing) {
      throw new DomainError(404, 'Peça não encontrada.');
    }
    const project = await this.repos.projects.findById(existing.projectId);
    if (!project) {
      throw new DomainError(404, 'Projeto não encontrado.');
    }

    const res = await this.repos.parts.delete(id, existing.projectId);
    if (!res.deleted) {
      throw new DomainError(404, 'Peça não encontrada.');
    }
    await this.repos.projects.touchUpdatedAt(existing.projectId, nowIso());
  }

  async calculateGeometry(
    parameters: PartParameters | undefined,
    manualDimensionOffsets: Record<string, number> = {},
  ): Promise<GeometryCalculationResult> {
    if (!parameters || !parameters.category) {
      throw new DomainError(400, 'Parâmetros da peça não informados.');
    }

    const [appSettings, presetMap] = await Promise.all([
      this.repos.settings.getAppSettings(),
      this.repos.presets.getRadiusMap(),
    ]);

    return calculatePartGeometry(parameters, {
      representation: appSettings.representation,
      dimensioning: appSettings.dimensioning,
      presetRadiusMap: presetMap,
      manualDimensionOffsets,
    });
  }
}
