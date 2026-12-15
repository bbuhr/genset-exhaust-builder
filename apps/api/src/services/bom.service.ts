import type { BomItem } from '@genset/contracts';
import { DomainError } from '../database/errors.ts';
import type { RepositoriesBundle } from '../repositories/index.ts';

export class BomService {
  constructor(private readonly repos: RepositoriesBundle) {}

  async listBom(projectId: number): Promise<BomItem[]> {
    const project = await this.repos.projects.findById(projectId);
    if (!project) {
      throw new DomainError(404, 'Projeto não encontrado.');
    }
    return this.repos.bom.listByProject(projectId);
  }

  async createBomItem(
    projectId: number,
    payload: {
      partId?: number | null;
      code?: string;
      description?: string;
      quantity?: number;
      unit?: string;
      notes?: string;
    },
  ): Promise<BomItem> {
    const project = await this.repos.projects.findById(projectId);
    if (!project) {
      throw new DomainError(404, 'Projeto não encontrado.');
    }
    if (!payload.code?.trim() || !payload.description?.trim()) {
      throw new DomainError(400, 'Código e descrição do material são obrigatórios.');
    }

    let normalizedPartId: number | null = null;
    if (payload.partId !== undefined && payload.partId !== null) {
      normalizedPartId = Number(payload.partId);
      if (!Number.isInteger(normalizedPartId) || normalizedPartId <= 0) {
        throw new DomainError(400, 'Identificador de peça inválido.');
      }
      const part = await this.repos.parts.findById(normalizedPartId);
      if (!part || part.projectId !== projectId) {
        throw new DomainError(404, 'Peça relacionada não encontrada neste projeto.');
      }
    }

    return this.repos.bom.create({
      projectId,
      partId: normalizedPartId,
      code: payload.code.trim(),
      description: payload.description.trim(),
      quantity: Number(payload.quantity ?? 1),
      unit: String(payload.unit ?? 'UN'),
      notes: String(payload.notes ?? ''),
    });
  }

  async deleteBomItem(id: number): Promise<void> {
    const deleted = await this.repos.bom.delete(id);
    if (!deleted) {
      throw new DomainError(404, 'Item de material não encontrado.');
    }
  }
}
