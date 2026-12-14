import type { SupabaseClient } from '@supabase/supabase-js';
import type { BomItem } from '@genset/contracts';
import { mapSupabaseError } from '../database/errors.ts';
import { mapBomRow, type BomItemRow } from '../database/types.ts';

export interface CreateBomItemInput {
  projectId: number;
  partId: number | null;
  code: string;
  description: string;
  quantity: number;
  unit: string;
  notes: string;
}

export class BomRepository {
  constructor(private readonly getClient: () => SupabaseClient) {}

  async listByProject(projectId: number): Promise<BomItem[]> {
    try {
      const { data, error } = await this.getClient()
        .from('bom_items')
        .select('id, project_id, part_id, code, description, quantity, unit, notes')
        .eq('project_id', projectId)
        .order('id', { ascending: true });

      if (error) throw mapSupabaseError(error, { entity: 'lista de materiais' });
      return ((data ?? []) as BomItemRow[]).map(mapBomRow);
    } catch (err) {
      throw mapSupabaseError(err, { entity: 'lista de materiais' });
    }
  }

  async create(input: CreateBomItemInput): Promise<BomItem> {
    try {
      const { data, error } = await this.getClient()
        .from('bom_items')
        .insert({
          project_id: input.projectId,
          part_id: input.partId,
          code: input.code,
          description: input.description,
          quantity: input.quantity,
          unit: input.unit,
          notes: input.notes,
        })
        .select('id, project_id, part_id, code, description, quantity, unit, notes')
        .single();

      if (error) {
        throw mapSupabaseError(error, {
          entity: 'lista de materiais',
          foreignKeyMessage: 'Projeto ou peça relacionada não encontrado.',
        });
      }
      return mapBomRow(data as BomItemRow);
    } catch (err) {
      throw mapSupabaseError(err, {
        entity: 'lista de materiais',
        foreignKeyMessage: 'Projeto ou peça relacionada não encontrado.',
      });
    }
  }

  async createMany(inputs: CreateBomItemInput[]): Promise<BomItem[]> {
    if (inputs.length === 0) return [];
    try {
      const payload = inputs.map((input) => ({
        project_id: input.projectId,
        part_id: input.partId,
        code: input.code,
        description: input.description,
        quantity: input.quantity,
        unit: input.unit,
        notes: input.notes,
      }));
      const { data, error } = await this.getClient()
        .from('bom_items')
        .insert(payload)
        .select('id, project_id, part_id, code, description, quantity, unit, notes');

      if (error) {
        throw mapSupabaseError(error, {
          entity: 'lista de materiais',
          foreignKeyMessage: 'Projeto ou peça relacionada não encontrado.',
        });
      }
      return ((data ?? []) as BomItemRow[]).map(mapBomRow);
    } catch (err) {
      throw mapSupabaseError(err, {
        entity: 'lista de materiais',
        foreignKeyMessage: 'Projeto ou peça relacionada não encontrado.',
      });
    }
  }

  async delete(id: number): Promise<boolean> {
    try {
      const { data, error } = await this.getClient()
        .from('bom_items')
        .delete()
        .eq('id', id)
        .select('id');

      if (error) throw mapSupabaseError(error, { entity: 'lista de materiais' });
      return Array.isArray(data) && data.length > 0;
    } catch (err) {
      throw mapSupabaseError(err, { entity: 'lista de materiais' });
    }
  }
}
