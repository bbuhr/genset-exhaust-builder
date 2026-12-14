import type { AppSettings } from '@genset/contracts';
import { DomainError } from '../database/errors.ts';
import type { RepositoriesBundle } from '../repositories/index.ts';

export class SettingsService {
  constructor(private readonly repos: RepositoriesBundle) {}

  async getSettings(): Promise<AppSettings> {
    return this.repos.settings.getAppSettings();
  }

  async updateSettings(next: AppSettings | undefined): Promise<AppSettings> {
    if (!next || !next.representation || !next.layers || !next.dimensioning) {
      throw new DomainError(400, 'Configuração incompleta.');
    }
    return this.repos.settings.saveAppSettings(next);
  }
}
