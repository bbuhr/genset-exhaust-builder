import type {
  BendRadiusPreset,
  MaterialCatalogItem,
  PartParameters,
  PartTemplateItem,
} from '@genset/contracts';
import { DomainError } from '../database/errors.ts';
import type { RepositoriesBundle } from '../repositories/index.ts';

export class LibraryService {
  constructor(private readonly repos: RepositoriesBundle) {}

  async listBendPresets(): Promise<BendRadiusPreset[]> {
    return this.repos.presets.list();
  }

  async createBendPreset(payload: {
    name?: string;
    nominalDiameterLabel?: string;
    radiusMm?: number;
    notes?: string;
  }): Promise<BendRadiusPreset> {
    if (!payload.name?.trim() || !(Number(payload.radiusMm) > 0)) {
      throw new DomainError(400, 'Nome e raio positivo em mm são obrigatórios.');
    }
    return this.repos.presets.create({
      name: payload.name.trim(),
      nominalDiameterLabel: String(payload.nominalDiameterLabel ?? ''),
      radiusMm: Number(payload.radiusMm),
      notes: String(payload.notes ?? ''),
    });
  }

  async deleteBendPreset(id: number): Promise<void> {
    await this.repos.presets.delete(id);
  }

  async listMaterials(): Promise<MaterialCatalogItem[]> {
    return this.repos.materials.list();
  }

  async createMaterial(payload: {
    code?: string;
    description?: string;
    unit?: string;
    defaultNotes?: string;
  }): Promise<MaterialCatalogItem> {
    if (!payload.code?.trim() || !payload.description?.trim()) {
      throw new DomainError(400, 'Código e descrição são obrigatórios.');
    }
    return this.repos.materials.create({
      code: payload.code.trim(),
      description: payload.description.trim(),
      unit: String(payload.unit ?? 'UN'),
      defaultNotes: String(payload.defaultNotes ?? ''),
    });
  }

  async deleteMaterial(id: number): Promise<void> {
    await this.repos.materials.delete(id);
  }

  async listTemplates(): Promise<PartTemplateItem[]> {
    return this.repos.templates.list();
  }

  async createTemplate(payload: {
    name?: string;
    description?: string;
    parameters?: PartParameters;
  }): Promise<PartTemplateItem> {
    if (!payload.name?.trim() || !payload.parameters?.category) {
      throw new DomainError(400, 'Nome e parâmetros são obrigatórios.');
    }
    return this.repos.templates.create({
      name: payload.name.trim(),
      category: payload.parameters.category,
      description: String(payload.description ?? ''),
      parameters: payload.parameters,
    });
  }

  async deleteTemplate(id: number): Promise<void> {
    await this.repos.templates.delete(id);
  }
}
