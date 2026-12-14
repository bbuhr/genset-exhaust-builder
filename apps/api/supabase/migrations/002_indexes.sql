-- 002_indexes.sql
-- Índices para consultas frequentes por projeto, ordenação e chaves estrangeiras.

CREATE INDEX IF NOT EXISTS idx_projects_updated_at
  ON public.projects (updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_parts_project_id
  ON public.parts (project_id, id ASC);

CREATE INDEX IF NOT EXISTS idx_sheets_project_id
  ON public.sheets (project_id, id ASC);

CREATE INDEX IF NOT EXISTS idx_bom_items_project_id
  ON public.bom_items (project_id, id ASC);

CREATE INDEX IF NOT EXISTS idx_bom_items_part_id
  ON public.bom_items (part_id)
  WHERE part_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_bend_radius_presets_radius_mm
  ON public.bend_radius_presets (radius_mm ASC);
