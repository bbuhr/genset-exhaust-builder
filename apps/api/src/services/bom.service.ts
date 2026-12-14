import type { BomItem } from '@genset/contracts';
import { DomainError } from '../database/errors.ts';
import type { RepositoriesBundle } from '../repositories/index.ts';

export class BomService {
  constructor(private readonly repos: RepositoriesBundle) {}

  async listBom(projectId: number): Promise<BomItem[]> {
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
    if (!payload.code?.trim() || !payload.description?.trim()) {
      throw new DomainError(400, 'Código e descrição do material são obrigatórios.');
    }

    return this.repos.bom.create({
      projectId,
      partId: payload.partId ?? null,
      code: payload.code.trim(),
      description: payload.description.trim(),
      quantity: Number(payload.quantity ?? 1),
      unit: String(payload.unit ?? 'UN'),
      notes: String(payload.notes ?? ''),
    });
  }

  async deleteBomItem(id: number): Promise<void> {
    await this.repos.bom.delete(id);
  }
}
