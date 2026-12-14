import { createRepositories, type RepositoriesBundle } from '../repositories/index.ts';
import { BomService } from './bom.service.ts';
import { DashboardService } from './dashboard.service.ts';
import { ExportService } from './export.service.ts';
import { LibraryService } from './library.service.ts';
import { PartsService } from './parts.service.ts';
import { ProjectsService } from './projects.service.ts';
import { SettingsService } from './settings.service.ts';
import { SheetsService } from './sheets.service.ts';

export interface ServicesBundle {
  dashboard: DashboardService;
  projects: ProjectsService;
  parts: PartsService;
  sheets: SheetsService;
  bom: BomService;
  library: LibraryService;
  settings: SettingsService;
  exports: ExportService;
}

export function createServices(
  repos: RepositoriesBundle = createRepositories(),
): ServicesBundle {
  return {
    dashboard: new DashboardService(repos),
    projects: new ProjectsService(repos),
    parts: new PartsService(repos),
    sheets: new SheetsService(repos),
    bom: new BomService(repos),
    library: new LibraryService(repos),
    settings: new SettingsService(repos),
    exports: new ExportService(repos),
  };
}

export {
  BomService,
  DashboardService,
  ExportService,
  LibraryService,
  PartsService,
  ProjectsService,
  SettingsService,
  SheetsService,
};
