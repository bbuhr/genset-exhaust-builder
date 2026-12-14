import type { SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_APP_SETTINGS, type AppSettings } from '@genset/contracts';
import { mapSupabaseError } from '../database/errors.ts';
import { mergeAppSettings, type AppSettingRow } from '../database/types.ts';

const SETTINGS_KEY = 'app';

export class SettingsRepository {
  constructor(private readonly getClient: () => SupabaseClient) {}

  async hasAppSettings(): Promise<boolean> {
    try {
      const { data, error } = await this.getClient()
        .from('app_settings')
        .select('key')
        .eq('key', SETTINGS_KEY)
        .maybeSingle();

      if (error) throw mapSupabaseError(error, { entity: 'configurações' });
      return Boolean(data);
    } catch (err) {
      throw mapSupabaseError(err, { entity: 'configurações' });
    }
  }

  async getAppSettings(): Promise<AppSettings> {
    try {
      const { data, error } = await this.getClient()
        .from('app_settings')
        .select('key, value_json')
        .eq('key', SETTINGS_KEY)
        .maybeSingle();

      if (error) throw mapSupabaseError(error, { entity: 'configurações' });
      if (!data) return DEFAULT_APP_SETTINGS;
      return mergeAppSettings((data as AppSettingRow).value_json);
    } catch (err) {
      throw mapSupabaseError(err, { entity: 'configurações' });
    }
  }

  async saveAppSettings(next: AppSettings): Promise<AppSettings> {
    try {
      const { error } = await this.getClient()
        .from('app_settings')
        .upsert(
          { key: SETTINGS_KEY, value_json: next },
          { onConflict: 'key' },
        );

      if (error) throw mapSupabaseError(error, { entity: 'configurações' });
      return next;
    } catch (err) {
      throw mapSupabaseError(err, { entity: 'configurações' });
    }
  }
}
