import type { ProjectRecord } from '@genset/contracts';
import type { RepositoriesBundle } from '../repositories/index.ts';

export interface DashboardSummary {
  totalProjects: number;
  totalParts: number;
  totalSheets: number;
  recentProjects: ProjectRecord[];
}

export class DashboardService {
  constructor(private readonly repos: RepositoriesBundle) {}

  async getDashboard(): Promise<DashboardSummary> {
    const [totalProjects, totalParts, totalSheets, recent] = await Promise.all([
      this.repos.projects.countAll(),
      this.repos.parts.countAll(),
      this.repos.sheets.countAll(),
      this.repos.projects.list(6),
    ]);
    const countsMap = await this.repos.parts.countByProjectGrouped(recent.map((p) => p.id));

    return {
      totalProjects,
      totalParts,
      totalSheets,
      recentProjects: recent.map((p) => ({
        ...p,
        partsCount: countsMap.get(p.id) ?? 0,
      })),
    };
  }
}
