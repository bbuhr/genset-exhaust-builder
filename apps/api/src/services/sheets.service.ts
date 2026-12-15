import type { SheetFormat, SheetRecord, TitleBlockData } from '@genset/contracts';
import { DomainError } from '../database/errors.ts';
import type { RepositoriesBundle } from '../repositories/index.ts';

function nowIso(): string {
  return new Date().toISOString();
}

export class SheetsService {
  constructor(private readonly repos: RepositoriesBundle) {}

  private async normalizeAndValidatePartIds(
    projectId: number,
    rawPartIds: unknown,
  ): Promise<number[]> {
    if (rawPartIds === undefined) return [];
    if (!Array.isArray(rawPartIds)) {
      throw new DomainError(400, 'Lista de peças da prancha inválida.');
    }
    const normalized = rawPartIds.map(Number);
    for (const pid of normalized) {
      if (!Number.isInteger(pid) || pid <= 0) {
        throw new DomainError(
          400,
          'Todos os identificadores de peças da prancha devem ser inteiros positivos.',
        );
      }
    }
    if (normalized.length > 0) {
      const projectParts = await this.repos.parts.listByProject(projectId);
      const validIds = new Set(projectParts.map((p) => p.id));
      for (const pid of normalized) {
        if (!validIds.has(pid)) {
          throw new DomainError(
            404,
            'Uma ou mais peças informadas não pertencem a este projeto.',
          );
        }
      }
    }
    return normalized;
  }

  async listSheets(projectId: number): Promise<SheetRecord[]> {
    const project = await this.repos.projects.findById(projectId);
    if (!project) {
      throw new DomainError(404, 'Projeto não encontrado.');
    }
    return this.repos.sheets.listByProject(projectId);
  }

  async createSheet(
    projectId: number,
    payload: {
      name?: string;
      format?: SheetFormat;
      orientation?: 'landscape' | 'portrait';
      partIds?: number[];
      includeBom?: boolean;
      titleBlock?: TitleBlockData;
    },
  ): Promise<SheetRecord> {
    const project = await this.repos.projects.findById(projectId);
    if (!project) {
      throw new DomainError(404, 'Projeto não encontrado.');
    }
    if (!payload.name?.trim() || !payload.titleBlock) {
      throw new DomainError(400, 'Nome da prancha e carimbo são obrigatórios.');
    }

    const partIds = await this.normalizeAndValidatePartIds(projectId, payload.partIds);
    const ts = nowIso();
    return this.repos.sheets.create({
      projectId,
      name: payload.name.trim(),
      format: payload.format ?? 'A3',
      orientation: payload.orientation === 'portrait' ? 'portrait' : 'landscape',
      partIds,
      includeBom: payload.includeBom ?? true,
      titleBlock: payload.titleBlock,
      createdAt: ts,
      updatedAt: ts,
    });
  }

  async updateSheet(
    id: number,
    payload: {
      name?: string;
      format?: SheetFormat;
      orientation?: 'landscape' | 'portrait';
      partIds?: number[];
      includeBom?: boolean;
      titleBlock?: TitleBlockData;
    },
  ): Promise<SheetRecord> {
    const existing = await this.repos.sheets.findById(id);
    if (!existing) {
      throw new DomainError(404, 'Prancha não encontrada.');
    }
    const project = await this.repos.projects.findById(existing.projectId);
    if (!project) {
      throw new DomainError(404, 'Projeto não encontrado.');
    }

    const partIds =
      payload.partIds !== undefined
        ? await this.normalizeAndValidatePartIds(existing.projectId, payload.partIds)
        : existing.partIds;

    const updated = await this.repos.sheets.update(id, {
      name: String(payload.name ?? existing.name),
      format: payload.format ?? existing.format,
      orientation:
        payload.orientation !== undefined
          ? payload.orientation === 'portrait'
            ? 'portrait'
            : 'landscape'
          : existing.orientation,
      partIds,
      includeBom: payload.includeBom ?? existing.includeBom,
      titleBlock: payload.titleBlock ?? existing.titleBlock,
      updatedAt: nowIso(),
    });
    if (!updated) {
      throw new DomainError(404, 'Prancha não encontrada.');
    }
    return updated;
  }

  async deleteSheet(id: number): Promise<void> {
    const deleted = await this.repos.sheets.delete(id);
    if (!deleted) {
      throw new DomainError(404, 'Prancha não encontrada.');
    }
  }
}
