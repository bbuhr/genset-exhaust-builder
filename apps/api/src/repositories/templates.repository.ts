import type { SupabaseClient } from '@supabase/supabase-js';
import type { PartParameters, PartTemplateItem } from '@genset/contracts';
import { mapSupabaseError } from '../database/errors.ts';
import { mapPartTemplateRow, type PartTemplateRow } from '../database/types.ts';

export interface CreateTemplateInput {
  name: string;
  category: PartParameters['category'];
  description: string;
  parameters: PartParameters;
}

export class TemplatesRepository {
  constructor(private readonly getClient: () => SupabaseClient) {}

  async countAll(): Promise<number> {
    try {
      const { count, error } = await this.getClient()
        .from('part_templates')
        .select('id', { count: 'exact', head: true });
      if (error) throw mapSupabaseError(error, { entity: 'modelos de peça' });
      return count ?? 0;
    } catch (err) {
      throw mapSupabaseError(err, { entity: 'modelos de peça' });
    }
  }

  async list(): Promise<PartTemplateItem[]> {
    try {
      const { data, error } = await this.getClient()
        .from('part_templates')
        .select('id, name, category, description, parameters_json')
        .order('id', { ascending: false });

      if (error) throw mapSupabaseError(error, { entity: 'modelos de peça' });
      return ((data ?? []) as PartTemplateRow[]).map(mapPartTemplateRow);
    } catch (err) {
      throw mapSupabaseError(err, { entity: 'modelos de peça' });
    }
  }

  async create(input: CreateTemplateInput): Promise<PartTemplateItem> {
    try {
      const { data, error } = await this.getClient()
        .from('part_templates')
        .insert({
          name: input.name,
          category: input.category,
          description: input.description,
          parameters_json: input.parameters,
        })
        .select('id, name, category, description, parameters_json')
        .single();

      if (error) {
        throw mapSupabaseError(error, {
          entity: 'modelos de peça',
          uniqueMessage: 'Já existe um modelo de peça com este nome.',
        });
      }
      return mapPartTemplateRow(data as PartTemplateRow);
    } catch (err) {
      throw mapSupabaseError(err, {
        entity: 'modelos de peça',
        uniqueMessage: 'Já existe um modelo de peça com este nome.',
      });
    }
  }

  async createMany(inputs: CreateTemplateInput[]): Promise<void> {
    if (inputs.length === 0) return;
    try {
      const { error } = await this.getClient()
        .from('part_templates')
        .insert(
          inputs.map((i) => ({
            name: i.name,
            category: i.category,
            description: i.description,
            parameters_json: i.parameters,
          })),
        );
      if (error) {
        throw mapSupabaseError(error, {
          entity: 'modelos de peça',
          uniqueMessage: 'Já existe um modelo de peça com este nome.',
        });
      }
    } catch (err) {
      throw mapSupabaseError(err, {
        entity: 'modelos de peça',
        uniqueMessage: 'Já existe um modelo de peça com este nome.',
      });
    }
  }

  async delete(id: number): Promise<boolean> {
    try {
      const { data, error } = await this.getClient()
        .from('part_templates')
        .delete()
        .eq('id', id)
        .select('id');

      if (error) throw mapSupabaseError(error, { entity: 'modelos de peça' });
      return Array.isArray(data) && data.length > 0;
    } catch (err) {
      throw mapSupabaseError(err, { entity: 'modelos de peça' });
    }
  }
}
