import type { SupabaseClient } from "@supabase/supabase-js";
import type { ProjectRecord } from "@genset/contracts";
import { mapSupabaseError } from "../database/errors.ts";
import { mapProjectRow, type ProjectRow } from "../database/types.ts";

export type ProjectEntity = Omit<ProjectRecord, "partsCount">;

export interface CreateProjectInput {
  code: string;
  name: string;
  client: string;
  description: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface UpdateProjectInput {
  code: string;
  name: string;
  client: string;
  description: string;
  status: string;
  updatedAt: string;
}

export class ProjectsRepository {
  constructor(
    private readonly getClient: () => SupabaseClient,
    private readonly userId?: string,
  ) {}

  async countAll(): Promise<number> {
    try {
      let query = this.getClient()
        .from("projects")
        .select("id", { count: "exact", head: true });
      if (this.userId) {
        query = query.eq("user_id", this.userId);
      }
      const { count, error } = await query;
      if (error) throw mapSupabaseError(error, { entity: 'projetos' });      
      return count ?? 0;
    } catch (err) {
      throw mapSupabaseError(err, { entity: "projetos" });
    }
  }

  async list(limit?: number): Promise<ProjectEntity[]> {
    try {
      let query = this.getClient()
        .from("projects")
        .select(
          "id, code, name, client, description, status, created_at, updated_at",
        );

      if (this.userId) {
        query = query.eq("user_id", this.userId);
      }

      query = query.order("updated_at", { ascending: false });

      if (typeof limit === "number" && limit > 0) {
        query = query.limit(limit);
      }

      const { data, error } = await query;
      if (error) throw mapSupabaseError(error, { entity: "projetos" });
      return ((data ?? []) as ProjectRow[]).map((row) => {
        const mapped = mapProjectRow(row, 0);
        const { partsCount: _ignored, ...entity } = mapped;
        return entity;
      });
    } catch (err) {
      throw mapSupabaseError(err, { entity: "projetos" });
    }
  }

  async findById(id: number): Promise<ProjectEntity | null> {
    try {
      let query = this.getClient()
        .from("projects")
        .select(
          "id, code, name, client, description, status, created_at, updated_at",
        )
        .eq("id", id);

      if (this.userId) {
        query = query.eq("user_id", this.userId);
      }

      const { data, error } = await query.maybeSingle();

      if (error) throw mapSupabaseError(error, { entity: "projetos" });
      if (!data) return null;
      const mapped = mapProjectRow(data as ProjectRow, 0);
      const { partsCount: _ignored, ...entity } = mapped;
      return entity;
    } catch (err) {
      throw mapSupabaseError(err, { entity: "projetos" });
    }
  }

  async create(input: CreateProjectInput): Promise<ProjectEntity> {
    try {
      const { data, error } = await this.getClient()
        .from("projects")
        .insert({
          ...(this.userId ? { user_id: this.userId } : {}),
          code: input.code,
          name: input.name,
          client: input.client,
          description: input.description,
          status: input.status,
          created_at: input.createdAt,
          updated_at: input.updatedAt,
        })
        .select(
          "id, code, name, client, description, status, created_at, updated_at",
        )
        .single();

      if (error) throw mapSupabaseError(error, { entity: "projetos" });
      const mapped = mapProjectRow(data as ProjectRow, 0);
      const { partsCount: _ignored, ...entity } = mapped;
      return entity;
    } catch (err) {
      throw mapSupabaseError(err, { entity: "projetos" });
    }
  }

  async update(
    id: number,
    input: UpdateProjectInput,
  ): Promise<ProjectEntity | null> {
    try {
      let query = this.getClient()
        .from("projects")
        .update({
          code: input.code,
          name: input.name,
          client: input.client,
          description: input.description,
          status: input.status,
          updated_at: input.updatedAt,
        })
        .eq("id", id);

      if (this.userId) {
        query = query.eq("user_id", this.userId);
      }

      const { data, error } = await query
        .select(
          "id, code, name, client, description, status, created_at, updated_at",
        )
        .maybeSingle();

      if (error) throw mapSupabaseError(error, { entity: "projetos" });
      if (!data) return null;
      const mapped = mapProjectRow(data as ProjectRow, 0);
      const { partsCount: _ignored, ...entity } = mapped;
      return entity;
    } catch (err) {
      throw mapSupabaseError(err, { entity: "projetos" });
    }
  }

  async touchUpdatedAt(id: number, updatedAt: string): Promise<void> {
    try {
      let query = this.getClient()
        .from("projects")
        .update({ updated_at: updatedAt })
        .eq("id", id);
      if (this.userId) {
        query = query.eq("user_id", this.userId);
      }
      const { error } = await query;
      if (error) throw mapSupabaseError(error, { entity: "projetos" });
    } catch (err) {
      throw mapSupabaseError(err, { entity: "projetos" });
    }
  }

  async delete(id: number): Promise<boolean> {
    try {
      let query = this.getClient().from("projects").delete().eq("id", id);
      if (this.userId) {
        query = query.eq("user_id", this.userId);
      }
      const { data, error } = await query.select("id");

      if (error) throw mapSupabaseError(error, { entity: "projetos" });
      return Array.isArray(data) && data.length > 0;
    } catch (err) {
      throw mapSupabaseError(err, { entity: "projetos" });
    }
  }
}
