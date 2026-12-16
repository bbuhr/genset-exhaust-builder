import type { SupabaseClient } from '@supabase/supabase-js';
import type { GeometrySummary, PartParameters, PartRecord } from '@genset/contracts';
import { mapSupabaseError } from '../database/errors.ts';
import { mapPartRow, type PartRow } from '../database/types.ts';

export interface CreatePartInput {
  projectId: number;
  partNumber: string;
  name: string;
  category: PartParameters['category'];
  quantity: number;
  parameters: PartParameters;
  dimensionOffsets: Record<string, number>;
  geometrySummary: GeometrySummary | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface UpdatePartInput {
  partNumber: string;
  name: string;
  category: PartParameters['category'];
  quantity: number;
  parameters: PartParameters;
  dimensionOffsets: Record<string, number>;
  geometrySummary: GeometrySummary | null;
  notes: string;
  updatedAt: string;
}

export class PartsRepository {
  constructor(private readonly getClient: () => SupabaseClient) {}

  async countAll(): Promise<number> {
    try {
      const { count, error } = await this.getClient()
        .from('parts')
        .select('id', { count: 'exact', head: true });
      if (error) throw mapSupabaseError(error, { entity: 'peças' });
      return count ?? 0;
    } catch (err) {
      throw mapSupabaseError(err, { entity: 'peças' });
    }
  }

  async countByProjectGrouped(projectIds?: number[]): Promise<Map<number, number>> {
    if (projectIds && projectIds.length === 0) {
      return new Map<number, number>();
    }
    try {
      let query = this.getClient().from('parts').select('project_id');
      if (projectIds && projectIds.length > 0) {
        query = query.in('project_id', projectIds);
      }
      const { data, error } = await query;
      if (error) throw mapSupabaseError(error, { entity: 'peças' });
      const counts = new Map<number, number>();
      for (const row of (data ?? []) as { project_id: number | string }[]) {
        const pid = Number(row.project_id);
        counts.set(pid, (counts.get(pid) ?? 0) + 1);
      }
      return counts;
    } catch (err) {
      throw mapSupabaseError(err, { entity: 'peças' });
    }
  }

  async listByProject(projectId: number): Promise<PartRecord[]> {
    try {
      const { data, error } = await this.getClient()
        .from('parts')
        .select(
          'id, project_id, part_number, name, category, quantity, parameters_json, dimension_offsets_json, geometry_summary_json, notes, created_at, updated_at',
        )
        .eq('project_id', projectId)
        .order('id', { ascending: true });

      if (error) throw mapSupabaseError(error, { entity: 'peças' });
      return ((data ?? []) as PartRow[]).map(mapPartRow);
    } catch (err) {
      throw mapSupabaseError(err, { entity: 'peças' });
    }
  }

  async findById(id: number): Promise<PartRecord | null> {
    try {
      const { data, error } = await this.getClient()
        .from('parts')
        .select(
          'id, project_id, part_number, name, category, quantity, parameters_json, dimension_offsets_json, geometry_summary_json, notes, created_at, updated_at',
        )
        .eq('id', id)
        .maybeSingle();

      if (error) throw mapSupabaseError(error, { entity: 'peças' });
      return data ? mapPartRow(data as PartRow) : null;
    } catch (err) {
      throw mapSupabaseError(err, { entity: 'peças' });
    }
  }

  async create(input: CreatePartInput): Promise<PartRecord> {
    try {
      const { data, error } = await this.getClient()
        .from('parts')
        .insert({
          project_id: input.projectId,
          part_number: input.partNumber,
          name: input.name,
          category: input.category,
          quantity: input.quantity,
          parameters_json: input.parameters,
          dimension_offsets_json: input.dimensionOffsets,
          geometry_summary_json: input.geometrySummary,
          notes: input.notes,
          created_at: input.createdAt,
          updated_at: input.updatedAt,
        })
        .select(
          'id, project_id, part_number, name, category, quantity, parameters_json, dimension_offsets_json, geometry_summary_json, notes, created_at, updated_at',
        )
        .single();

      if (error) {
        throw mapSupabaseError(error, {
          entity: 'peças',
          foreignKeyMessage: 'Projeto não encontrado.',
        });
      }
      return mapPartRow(data as PartRow);
    } catch (err) {
      throw mapSupabaseError(err, {
        entity: 'peças',
        foreignKeyMessage: 'Projeto não encontrado.',
      });
    }
  }

  async createMany(inputs: CreatePartInput[]): Promise<PartRecord[]> {
    if (inputs.length === 0) return [];
    try {
      const payload = inputs.map((input) => ({
        project_id: input.projectId,
        part_number: input.partNumber,
        name: input.name,
        category: input.category,
        quantity: input.quantity,
        parameters_json: input.parameters,
        dimension_offsets_json: input.dimensionOffsets,
        geometry_summary_json: input.geometrySummary,
        notes: input.notes,
        created_at: input.createdAt,
        updated_at: input.updatedAt,
      }));
      const { data, error } = await this.getClient()
        .from('parts')
        .insert(payload)
        .select(
          'id, project_id, part_number, name, category, quantity, parameters_json, dimension_offsets_json, geometry_summary_json, notes, created_at, updated_at',
        );

      if (error) {
        throw mapSupabaseError(error, {
          entity: 'peças',
          foreignKeyMessage: 'Projeto não encontrado.',
        });
      }
      return ((data ?? []) as PartRow[]).map(mapPartRow);
    } catch (err) {
      throw mapSupabaseError(err, {
        entity: 'peças',
        foreignKeyMessage: 'Projeto não encontrado.',
      });
    }
  }

  async update(
    id: number,
    input: UpdatePartInput,
    projectId?: number,
  ): Promise<PartRecord | null> {
    try {
      let query = this.getClient()
        .from('parts')
        .update({
          part_number: input.partNumber,
          name: input.name,
          category: input.category,
          quantity: input.quantity,
          parameters_json: input.parameters,
          dimension_offsets_json: input.dimensionOffsets,
          geometry_summary_json: input.geometrySummary,
          notes: input.notes,
          updated_at: input.updatedAt,
        })
        .eq('id', id);

      if (projectId !== undefined) {
        query = query.eq('project_id', projectId);
      }

      const { data, error } = await query
        .select(
          'id, project_id, part_number, name, category, quantity, parameters_json, dimension_offsets_json, geometry_summary_json, notes, created_at, updated_at',
        )
        .maybeSingle();

      if (error) throw mapSupabaseError(error, { entity: 'peças' });
      return data ? mapPartRow(data as PartRow) : null;
    } catch (err) {
      throw mapSupabaseError(err, { entity: 'peças' });
    }
  }

  async delete(id: number, projectId?: number): Promise<{ deleted: boolean; projectId?: number }> {
    try {
      let query = this.getClient().from('parts').delete().eq('id', id);
      if (projectId !== undefined) {
        query = query.eq('project_id', projectId);
      }

      const { data, error } = await query.select('id, project_id');

      if (error) throw mapSupabaseError(error, { entity: 'peças' });
      if (!Array.isArray(data) || data.length === 0) {
        return { deleted: false };
      }
      const first = data[0] as { project_id: number | string };
      return { deleted: true, projectId: Number(first.project_id) };
    } catch (err) {
      throw mapSupabaseError(err, { entity: 'peças' });
    }
  }
}
