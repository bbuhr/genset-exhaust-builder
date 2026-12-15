import { calculatePartGeometry } from '@genset/cad-core';
import type { GeometryCalculationResult, PartParameters, PartRecord } from '@genset/contracts';
import { DomainError } from '../database/errors.ts';
import type { RepositoriesBundle } from '../repositories/index.ts';

function nowIso(): string {
  return new Date().toISOString();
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
    if (!payload.partNumber?.trim() || !payload.name?.trim() || !payload.parameters) {
      throw new DomainError(400, 'Identificação, nome e parâmetros da peça são obrigatórios.');
    }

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
      quantity: Math.max(1, Number(payload.quantity ?? 1)),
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
      partNumber?: string;
      name?: string;
      quantity?: number;
      parameters?: PartParameters;
      dimensionOffsets?: Record<string, number>;
      notes?: string;
    },
  ): Promise<PartRecord> {
    const existing = await this.repos.parts.findById(id);
    if (!existing) {
      throw new DomainError(404, 'Peça não encontrada.');
    }
    const project = await this.repos.projects.findById(existing.projectId);
    if (!project) {
      throw new DomainError(404, 'Projeto não encontrado.');
    }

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
    const updated = await this.repos.parts.update(id, {
      partNumber: String(payload.partNumber ?? existing.partNumber).trim(),
      name: String(payload.name ?? existing.name).trim(),
      category: parameters.category,
      quantity: Math.max(1, Number(payload.quantity ?? existing.quantity)),
      parameters,
      dimensionOffsets,
      geometrySummary: calc.geometry.summary,
      notes: String(payload.notes ?? existing.notes),
      updatedAt: ts,
    });

    if (!updated) {
      throw new DomainError(404, 'Peça não encontrada.');
    }

    await this.repos.projects.touchUpdatedAt(existing.projectId, ts);
    return updated;
  }

  async deletePart(id: number): Promise<void> {
    const res = await this.repos.parts.delete(id);
    if (!res.deleted) {
      throw new DomainError(404, 'Peça não encontrada.');
    }
    if (res.projectId !== undefined) {
      await this.repos.projects.touchUpdatedAt(res.projectId, nowIso());
    }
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
