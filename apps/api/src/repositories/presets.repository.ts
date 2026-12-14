import type { SupabaseClient } from '@supabase/supabase-js';
import type { BendRadiusPreset } from '@genset/contracts';
import { mapSupabaseError } from '../database/errors.ts';
import { mapBendPresetRow, type BendRadiusPresetRow } from '../database/types.ts';

export interface CreateBendPresetInput {
  name: string;
  nominalDiameterLabel: string;
  radiusMm: number;
  notes: string;
}

export class PresetsRepository {
  constructor(private readonly getClient: () => SupabaseClient) {}

  async countAll(): Promise<number> {
    try {
      const { count, error } = await this.getClient()
        .from('bend_radius_presets')
        .select('id', { count: 'exact', head: true });
      if (error) throw mapSupabaseError(error, { entity: 'presets de raio' });
      return count ?? 0;
    } catch (err) {
      throw mapSupabaseError(err, { entity: 'presets de raio' });
    }
  }

  async list(): Promise<BendRadiusPreset[]> {
    try {
      const { data, error } = await this.getClient()
        .from('bend_radius_presets')
        .select('id, name, nominal_diameter_label, radius_mm, notes')
        .order('radius_mm', { ascending: true });

      if (error) throw mapSupabaseError(error, { entity: 'presets de raio' });
      return ((data ?? []) as BendRadiusPresetRow[]).map(mapBendPresetRow);
    } catch (err) {
      throw mapSupabaseError(err, { entity: 'presets de raio' });
    }
  }

  async getRadiusMap(): Promise<Record<number, number>> {
    const list = await this.list();
    const map: Record<number, number> = {};
    for (const item of list) {
      map[item.id] = item.radiusMm;
    }
    return map;
  }

  async create(input: CreateBendPresetInput): Promise<BendRadiusPreset> {
    try {
      const { data, error } = await this.getClient()
        .from('bend_radius_presets')
        .insert({
          name: input.name,
          nominal_diameter_label: input.nominalDiameterLabel,
          radius_mm: input.radiusMm,
          notes: input.notes,
        })
        .select('id, name, nominal_diameter_label, radius_mm, notes')
        .single();

      if (error) {
        throw mapSupabaseError(error, {
          entity: 'presets de raio',
          uniqueMessage: 'Já existe um preset de raio com este nome.',
        });
      }
      return mapBendPresetRow(data as BendRadiusPresetRow);
    } catch (err) {
      throw mapSupabaseError(err, {
        entity: 'presets de raio',
        uniqueMessage: 'Já existe um preset de raio com este nome.',
      });
    }
  }

  async createMany(inputs: CreateBendPresetInput[]): Promise<void> {
    if (inputs.length === 0) return;
    try {
      const { error } = await this.getClient()
        .from('bend_radius_presets')
        .insert(
          inputs.map((i) => ({
            name: i.name,
            nominal_diameter_label: i.nominalDiameterLabel,
            radius_mm: i.radiusMm,
            notes: i.notes,
          })),
        );
      if (error) {
        throw mapSupabaseError(error, {
          entity: 'presets de raio',
          uniqueMessage: 'Já existe um preset de raio com este nome.',
        });
      }
    } catch (err) {
      throw mapSupabaseError(err, {
        entity: 'presets de raio',
        uniqueMessage: 'Já existe um preset de raio com este nome.',
      });
    }
  }

  async delete(id: number): Promise<boolean> {
    try {
      const { data, error } = await this.getClient()
        .from('bend_radius_presets')
        .delete()
        .eq('id', id)
        .select('id');

      if (error) throw mapSupabaseError(error, { entity: 'presets de raio' });
      return Array.isArray(data) && data.length > 0;
    } catch (err) {
      throw mapSupabaseError(err, { entity: 'presets de raio' });
    }
  }
}
