import type { SupabaseClient } from '@supabase/supabase-js';
import type { MaterialCatalogItem } from '@genset/contracts';
import { mapSupabaseError } from '../database/errors.ts';
import { mapMaterialCatalogRow, type MaterialCatalogRow } from '../database/types.ts';

export interface CreateMaterialInput {
  code: string;
  description: string;
  unit: string;
  defaultNotes: string;
}

export class MaterialsRepository {
  constructor(private readonly getClient: () => SupabaseClient) {}

  async countAll(): Promise<number> {
    try {
      const { count, error } = await this.getClient()
        .from('material_catalog')
        .select('id', { count: 'exact', head: true });
      if (error) throw mapSupabaseError(error, { entity: 'catálogo de materiais' });
      return count ?? 0;
    } catch (err) {
      throw mapSupabaseError(err, { entity: 'catálogo de materiais' });
    }
  }

  async list(): Promise<MaterialCatalogItem[]> {
    try {
      const { data, error } = await this.getClient()
        .from('material_catalog')
        .select('id, code, description, unit, default_notes')
        .order('code', { ascending: true });

      if (error) throw mapSupabaseError(error, { entity: 'catálogo de materiais' });
      return ((data ?? []) as MaterialCatalogRow[]).map(mapMaterialCatalogRow);
    } catch (err) {
      throw mapSupabaseError(err, { entity: 'catálogo de materiais' });
    }
  }

  async create(input: CreateMaterialInput): Promise<MaterialCatalogItem> {
    try {
      const { data, error } = await this.getClient()
        .from('material_catalog')
        .insert({
          code: input.code,
          description: input.description,
          unit: input.unit,
          default_notes: input.defaultNotes,
        })
        .select('id, code, description, unit, default_notes')
        .single();

      if (error) {
        throw mapSupabaseError(error, {
          entity: 'catálogo de materiais',
          uniqueMessage: 'Código de material já cadastrado.',
        });
      }
      return mapMaterialCatalogRow(data as MaterialCatalogRow);
    } catch (err) {
      throw mapSupabaseError(err, {
        entity: 'catálogo de materiais',
        uniqueMessage: 'Código de material já cadastrado.',
      });
    }
  }

  async createMany(inputs: CreateMaterialInput[]): Promise<void> {
    if (inputs.length === 0) return;
    try {
      const { error } = await this.getClient()
        .from('material_catalog')
        .insert(
          inputs.map((i) => ({
            code: i.code,
            description: i.description,
            unit: i.unit,
            default_notes: i.defaultNotes,
          })),
        );
      if (error) {
        throw mapSupabaseError(error, {
          entity: 'catálogo de materiais',
          uniqueMessage: 'Código de material já cadastrado.',
        });
      }
    } catch (err) {
      throw mapSupabaseError(err, {
        entity: 'catálogo de materiais',
        uniqueMessage: 'Código de material já cadastrado.',
      });
    }
  }

  async delete(id: number): Promise<boolean> {
    try {
      const { data, error } = await this.getClient()
        .from('material_catalog')
        .delete()
        .eq('id', id)
        .select('id');

      if (error) throw mapSupabaseError(error, { entity: 'catálogo de materiais' });
      return Array.isArray(data) && data.length > 0;
    } catch (err) {
      throw mapSupabaseError(err, { entity: 'catálogo de materiais' });
    }
  }
}
