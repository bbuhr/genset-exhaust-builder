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
  constructor(
    private readonly getClient: () => SupabaseClient,
    private readonly userId?: string,
  ) {}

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

  async findMetaById(id: number): Promise<{ id: number; userId: string | null } | null> {
    try {
      const { data, error } = await this.getClient()
        .from('material_catalog')
        .select('id, user_id')
        .eq('id', id)
        .maybeSingle();

      if (error) throw mapSupabaseError(error, { entity: 'catálogo de materiais' });
      if (!data) return null;
      const row = data as { id: number | string; user_id?: string | null };
      return {
        id: Number(row.id),
        userId: row.user_id == null ? null : String(row.user_id),
      };
    } catch (err) {
      throw mapSupabaseError(err, { entity: 'catálogo de materiais' });
    }
  }

  async create(input: CreateMaterialInput): Promise<MaterialCatalogItem> {
    try {
      const { data, error } = await this.getClient()
        .from('material_catalog')
        .insert({
          ...(this.userId ? { user_id: this.userId } : {}),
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
            ...(this.userId ? { user_id: this.userId } : {}),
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
      let query = this.getClient().from('material_catalog').delete().eq('id', id);
      if (this.userId) {
        query = query.eq('user_id', this.userId);
      }
      const { data, error } = await query.select('id');

      if (error) throw mapSupabaseError(error, { entity: 'catálogo de materiais' });
      return Array.isArray(data) && data.length > 0;
    } catch (err) {
      throw mapSupabaseError(err, { entity: 'catálogo de materiais' });
    }
  }
}
