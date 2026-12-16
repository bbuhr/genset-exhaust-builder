import type { ProjectRecord } from '@genset/contracts';
import { DomainError } from '../database/errors.ts';
import type { RepositoriesBundle } from '../repositories/index.ts';

function nowIso(): string {
  return new Date().toISOString();
}

export class ProjectsService {
  constructor(private readonly repos: RepositoriesBundle) {}

  async listProjects(search?: string): Promise<ProjectRecord[]> {
    const projects = await this.repos.projects.list();
    const countsMap = await this.repos.parts.countByProjectGrouped(projects.map((p) => p.id));
    const term = (search ?? '').trim().toLowerCase();

    return projects
      .map((p) => ({
        ...p,
        partsCount: countsMap.get(p.id) ?? 0,
      }))
      .filter((p) => {
        if (!term) return true;
        return (
          p.name.toLowerCase().includes(term) ||
          p.code.toLowerCase().includes(term) ||
          p.client.toLowerCase().includes(term)
        );
      });
  }

  async createProject(payload: {
    code?: string;
    name?: string;
    client?: string;
    description?: string;
    status?: string;
  }): Promise<ProjectRecord> {
    if (!payload.code?.trim() || !payload.name?.trim()) {
      throw new DomainError(400, 'Código e nome do projeto são obrigatórios.');
    }
    const ts = nowIso();
    const created = await this.repos.projects.create({
      code: payload.code.trim(),
      name: payload.name.trim(),
      client: String(payload.client ?? ''),
      description: String(payload.description ?? ''),
      status: String(payload.status ?? 'em_elaboracao'),
      createdAt: ts,
      updatedAt: ts,
    });
    return { ...created, partsCount: 0 };
  }

  async updateProject(
    id: number,
    payload: {
      code?: string;
      name?: string;
      client?: string;
      description?: string;
      status?: string;
    },
  ): Promise<ProjectRecord> {
    const existing = await this.repos.projects.findById(id);
    if (!existing) {
      throw new DomainError(404, 'Projeto não encontrado.');
    }

    let nextCode = existing.code;
    if (payload.code !== undefined) {
      if (typeof payload.code !== 'string' || !payload.code.trim()) {
        throw new DomainError(400, 'Código do projeto não pode ser vazio.');
      }
      nextCode = payload.code.trim();
    }

    let nextName = existing.name;
    if (payload.name !== undefined) {
      if (typeof payload.name !== 'string' || !payload.name.trim()) {
        throw new DomainError(400, 'Nome do projeto não pode ser vazio.');
      }
      nextName = payload.name.trim();
    }

    const updated = await this.repos.projects.update(id, {
      code: nextCode,
      name: nextName,
      client: String(payload.client ?? existing.client),
      description: String(payload.description ?? existing.description),
      status: String(payload.status ?? existing.status),
      updatedAt: nowIso(),
    });
    if (!updated) {
      throw new DomainError(404, 'Projeto não encontrado.');
    }

    const parts = await this.repos.parts.listByProject(id);
    return { ...updated, partsCount: parts.length };
  }

  async duplicateProject(id: number): Promise<ProjectRecord> {
    const source = await this.repos.projects.findById(id);
    if (!source) {
      throw new DomainError(404, 'Projeto não encontrado.');
    }

    const [parts, sheets, bom] = await Promise.all([
      this.repos.parts.listByProject(id),
      this.repos.sheets.listByProject(id),
      this.repos.bom.listByProject(id),
    ]);

    const ts = nowIso();
    const clone = await this.repos.projects.create({
      code: `${source.code}-COPIA`,
      name: `${source.name} (Cópia)`,
      client: source.client,
      description: source.description,
      status: 'em_elaboracao',
      createdAt: ts,
      updatedAt: ts,
    });

    try {
      const partIdMap = new Map<number, number>();
      if (parts.length > 0) {
        const clonedParts = await this.repos.parts.createMany(
          parts.map((p) => ({
            projectId: clone.id,
            partNumber: p.partNumber,
            name: p.name,
            category: p.category,
            quantity: p.quantity,
            parameters: p.parameters,
            dimensionOffsets: p.dimensionOffsets,
            geometrySummary: p.geometrySummary ?? null,
            notes: p.notes,
            createdAt: ts,
            updatedAt: ts,
          })),
        );
        parts.forEach((orig, idx) => {
          const createdPart = clonedParts[idx];
          if (createdPart) {
            partIdMap.set(orig.id, createdPart.id);
          }
        });
      }

      if (sheets.length > 0) {
        await this.repos.sheets.createMany(
          sheets.map((s) => ({
            projectId: clone.id,
            name: s.name,
            format: s.format,
            orientation: s.orientation,
            partIds: s.partIds
              .map((pid) => partIdMap.get(pid))
              .filter((v): v is number => typeof v === 'number'),
            includeBom: s.includeBom,
            titleBlock: s.titleBlock,
            createdAt: ts,
            updatedAt: ts,
          })),
        );
      }

      if (bom.length > 0) {
        await this.repos.bom.createMany(
          bom.map((b) => ({
            projectId: clone.id,
            partId: null,
            code: b.code,
            description: b.description,
            quantity: b.quantity,
            unit: b.unit,
            notes: b.notes,
          })),
        );
      }

      return { ...clone, partsCount: parts.length };
    } catch (err) {
      // Compensação transacional: remove o projeto clonado em caso de falha parcial
      await this.repos.projects.delete(clone.id).catch(() => false);
      throw err;
    }
  }

  async deleteProject(id: number): Promise<void> {
    const deleted = await this.repos.projects.delete(id);
    if (!deleted) {
      throw new DomainError(404, 'Projeto não encontrado.');
    }
  }
}
