import type { SupabaseClient } from '@supabase/supabase-js';
import type { SheetFormat, SheetRecord, TitleBlockData } from '@genset/contracts';
import { mapSupabaseError } from '../database/errors.ts';
import { mapSheetRow, type SheetRow } from '../database/types.ts';

export interface CreateSheetInput {
  projectId: number;
  name: string;
  format: SheetFormat;
  orientation: 'landscape' | 'portrait';
  partIds: number[];
  includeBom: boolean;
  titleBlock: TitleBlockData;
  createdAt: string;
  updatedAt: string;
}

export interface UpdateSheetInput {
  name: string;
  format: SheetFormat;
  orientation: 'landscape' | 'portrait';
  partIds: number[];
  includeBom: boolean;
  titleBlock: TitleBlockData;
  updatedAt: string;
}

export class SheetsRepository {
  constructor(private readonly getClient: () => SupabaseClient) {}

  async countAll(): Promise<number> {
    try {
      const { count, error } = await this.getClient()
        .from('sheets')
        .select('id', { count: 'exact', head: true });
      if (error) throw mapSupabaseError(error, { entity: 'pranchas' });
      return count ?? 0;
    } catch (err) {
      throw mapSupabaseError(err, { entity: 'pranchas' });
    }
  }

  async listByProject(projectId: number): Promise<SheetRecord[]> {
    try {
      const { data, error } = await this.getClient()
        .from('sheets')
        .select(
          'id, project_id, name, format, orientation, part_ids_json, include_bom, title_block_json, created_at, updated_at',
        )
        .eq('project_id', projectId)
        .order('id', { ascending: true });

      if (error) throw mapSupabaseError(error, { entity: 'pranchas' });
      return ((data ?? []) as SheetRow[]).map(mapSheetRow);
    } catch (err) {
      throw mapSupabaseError(err, { entity: 'pranchas' });
    }
  }

  async findById(id: number): Promise<SheetRecord | null> {
    try {
      const { data, error } = await this.getClient()
        .from('sheets')
        .select(
          'id, project_id, name, format, orientation, part_ids_json, include_bom, title_block_json, created_at, updated_at',
        )
        .eq('id', id)
        .maybeSingle();

      if (error) throw mapSupabaseError(error, { entity: 'pranchas' });
      return data ? mapSheetRow(data as SheetRow) : null;
    } catch (err) {
      throw mapSupabaseError(err, { entity: 'pranchas' });
    }
  }

  async create(input: CreateSheetInput): Promise<SheetRecord> {
    try {
      const { data, error } = await this.getClient()
        .from('sheets')
        .insert({
          project_id: input.projectId,
          name: input.name,
          format: input.format,
          orientation: input.orientation,
          part_ids_json: input.partIds,
          include_bom: input.includeBom,
          title_block_json: input.titleBlock,
          created_at: input.createdAt,
          updated_at: input.updatedAt,
        })
        .select(
          'id, project_id, name, format, orientation, part_ids_json, include_bom, title_block_json, created_at, updated_at',
        )
        .single();

      if (error) {
        throw mapSupabaseError(error, {
          entity: 'pranchas',
          foreignKeyMessage: 'Projeto não encontrado.',
        });
      }
      return mapSheetRow(data as SheetRow);
    } catch (err) {
      throw mapSupabaseError(err, {
        entity: 'pranchas',
        foreignKeyMessage: 'Projeto não encontrado.',
      });
    }
  }

  async createMany(inputs: CreateSheetInput[]): Promise<SheetRecord[]> {
    if (inputs.length === 0) return [];
    try {
      const payload = inputs.map((input) => ({
        project_id: input.projectId,
        name: input.name,
        format: input.format,
        orientation: input.orientation,
        part_ids_json: input.partIds,
        include_bom: input.includeBom,
        title_block_json: input.titleBlock,
        created_at: input.createdAt,
        updated_at: input.updatedAt,
      }));
      const { data, error } = await this.getClient()
        .from('sheets')
        .insert(payload)
        .select(
          'id, project_id, name, format, orientation, part_ids_json, include_bom, title_block_json, created_at, updated_at',
        );

      if (error) {
        throw mapSupabaseError(error, {
          entity: 'pranchas',
          foreignKeyMessage: 'Projeto não encontrado.',
        });
      }
      return ((data ?? []) as SheetRow[]).map(mapSheetRow);
    } catch (err) {
      throw mapSupabaseError(err, {
        entity: 'pranchas',
        foreignKeyMessage: 'Projeto não encontrado.',
      });
    }
  }

  async update(id: number, input: UpdateSheetInput): Promise<SheetRecord | null> {
    try {
      const { data, error } = await this.getClient()
        .from('sheets')
        .update({
          name: input.name,
          format: input.format,
          orientation: input.orientation,
          part_ids_json: input.partIds,
          include_bom: input.includeBom,
          title_block_json: input.titleBlock,
          updated_at: input.updatedAt,
        })
        .eq('id', id)
        .select(
          'id, project_id, name, format, orientation, part_ids_json, include_bom, title_block_json, created_at, updated_at',
        )
        .maybeSingle();

      if (error) throw mapSupabaseError(error, { entity: 'pranchas' });
      return data ? mapSheetRow(data as SheetRow) : null;
    } catch (err) {
      throw mapSupabaseError(err, { entity: 'pranchas' });
    }
  }

  async delete(id: number): Promise<boolean> {
    try {
      const { data, error } = await this.getClient()
        .from('sheets')
        .delete()
        .eq('id', id)
        .select('id');

      if (error) throw mapSupabaseError(error, { entity: 'pranchas' });
      return Array.isArray(data) && data.length > 0;
    } catch (err) {
      throw mapSupabaseError(err, { entity: 'pranchas' });
    }
  }
}
