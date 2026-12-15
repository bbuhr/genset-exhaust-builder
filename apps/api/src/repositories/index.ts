import type { SupabaseClient } from '@supabase/supabase-js';
import { BomRepository } from './bom.repository.ts';
import { MaterialsRepository } from './materials.repository.ts';
import { PartsRepository } from './parts.repository.ts';
import { PresetsRepository } from './presets.repository.ts';
import { ProjectsRepository } from './projects.repository.ts';
import { SettingsRepository } from './settings.repository.ts';
import { SheetsRepository } from './sheets.repository.ts';
import { TemplatesRepository } from './templates.repository.ts';

export interface RepositoryScopeOptions {
  userId?: string;
}

export interface RepositoriesBundle {
  projects: ProjectsRepository;
  parts: PartsRepository;
  sheets: SheetsRepository;
  bom: BomRepository;
  presets: PresetsRepository;
  materials: MaterialsRepository;
  templates: TemplatesRepository;
  settings: SettingsRepository;
}

export function createRepositories(
  getClient: () => SupabaseClient,
  options: RepositoryScopeOptions = {},
): RepositoriesBundle {
  return {
    projects: new ProjectsRepository(getClient, options.userId),
    parts: new PartsRepository(getClient),
    sheets: new SheetsRepository(getClient),
    bom: new BomRepository(getClient),
    presets: new PresetsRepository(getClient, options.userId),
    materials: new MaterialsRepository(getClient, options.userId),
    templates: new TemplatesRepository(getClient, options.userId),
    settings: new SettingsRepository(getClient, options.userId),
  };
}

export {
  BomRepository,
  MaterialsRepository,
  PartsRepository,
  PresetsRepository,
  ProjectsRepository,
  SettingsRepository,
  SheetsRepository,
  TemplatesRepository,
};
