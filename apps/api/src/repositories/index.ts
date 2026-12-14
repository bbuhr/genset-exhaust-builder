import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseClient } from '../database/supabase.ts';
import { BomRepository } from './bom.repository.ts';
import { MaterialsRepository } from './materials.repository.ts';
import { PartsRepository } from './parts.repository.ts';
import { PresetsRepository } from './presets.repository.ts';
import { ProjectsRepository } from './projects.repository.ts';
import { SettingsRepository } from './settings.repository.ts';
import { SheetsRepository } from './sheets.repository.ts';
import { TemplatesRepository } from './templates.repository.ts';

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
  getClient: () => SupabaseClient = getSupabaseClient,
): RepositoriesBundle {
  return {
    projects: new ProjectsRepository(getClient),
    parts: new PartsRepository(getClient),
    sheets: new SheetsRepository(getClient),
    bom: new BomRepository(getClient),
    presets: new PresetsRepository(getClient),
    materials: new MaterialsRepository(getClient),
    templates: new TemplatesRepository(getClient),
    settings: new SettingsRepository(getClient),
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
