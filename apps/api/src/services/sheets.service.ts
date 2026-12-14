import type { SheetFormat, SheetRecord, TitleBlockData } from '@genset/contracts';
import { DomainError } from '../database/errors.ts';
import type { RepositoriesBundle } from '../repositories/index.ts';

function nowIso(): string {
  return new Date().toISOString();
}

export class SheetsService {
  constructor(private readonly repos: RepositoriesBundle) {}

  async listSheets(projectId: number): Promise<SheetRecord[]> {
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
    if (!payload.name?.trim() || !payload.titleBlock) {
      throw new DomainError(400, 'Nome da prancha e carimbo são obrigatórios.');
    }

    const ts = nowIso();
    return this.repos.sheets.create({
      projectId,
      name: payload.name.trim(),
      format: payload.format ?? 'A3',
      orientation: payload.orientation === 'portrait' ? 'portrait' : 'landscape',
      partIds: Array.isArray(payload.partIds) ? payload.partIds.map(Number) : [],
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

    const updated = await this.repos.sheets.update(id, {
      name: String(payload.name ?? existing.name),
      format: payload.format ?? existing.format,
      orientation:
        payload.orientation !== undefined
          ? payload.orientation === 'portrait'
            ? 'portrait'
            : 'landscape'
          : existing.orientation,
      partIds: payload.partIds ?? existing.partIds,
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
    await this.repos.sheets.delete(id);
  }
}
