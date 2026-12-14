-- 005_user_ownership_and_rls.sql
-- Fase 6.2 — Propriedade dos dados por usuário (`user_id`), integridade referencial
-- entre projeto/peça/prancha/BOM, biblioteca híbrida, configurações pessoais e RLS.
--
-- REGRAS DE PRESERVAÇÃO E SEGURANÇA:
-- 1. Preserva integralmente os 25 registros migrados do SQLite (sem TRUNCATE, DELETE ou UPDATE destrutivo).
-- 2. O projeto migrado ID 1 permanece com `user_id = NULL` e inacessível a usuários comuns via RLS.
-- 3. Os 11 registros da biblioteca (`bend_radius_presets`, `material_catalog`, `part_templates`)
--    permanecem com `user_id = NULL` como catálogo global somente leitura para `authenticated`.
-- 4. O registro legado `app_settings` (`key = 'app'`) permanece preservado com `user_id = NULL`
--    como referência/default global, inacessível para alteração por usuários comuns.
-- 5. Nenhuma permissão de tabela/sequência é concedida a `anon` ou `PUBLIC`.
-- 6. O papel `service_role` mantém `BYPASSRLS` e privilégios DML para rotinas administrativas
--    e compatibilidade com o backend atual até a Fase 6.3.

BEGIN;

-- ============================================================================
-- ETAPA 1: Verificação prévia de integridade dos dados existentes
-- ============================================================================
DO $$
DECLARE
  v_bad_bom_count BIGINT;
  v_bad_sheet_count BIGINT;
BEGIN
  SELECT COUNT(*)
  INTO v_bad_bom_count
  FROM public.bom_items b
  LEFT JOIN public.parts p ON p.id = b.part_id
  WHERE b.part_id IS NOT NULL
    AND (p.id IS NULL OR p.project_id <> b.project_id);

  IF v_bad_bom_count > 0 THEN
    RAISE EXCEPTION 'Migração 005 abortada: existem % registros em bom_items com part_id incompatível com project_id.', v_bad_bom_count;
  END IF;

  SELECT COUNT(*)
  INTO v_bad_sheet_count
  FROM public.sheets s
  WHERE s.part_ids_json IS NULL
     OR jsonb_typeof(s.part_ids_json) <> 'array'
     OR EXISTS (
       SELECT 1
       FROM jsonb_array_elements(s.part_ids_json) AS elem(val)
       WHERE CASE
         WHEN jsonb_typeof(elem.val) = 'number'
              AND (elem.val #>> '{}')::NUMERIC = trunc((elem.val #>> '{}')::NUMERIC)
              AND (elem.val #>> '{}')::NUMERIC >= 1
              AND (elem.val #>> '{}')::NUMERIC <= 9223372036854775807
         THEN NOT EXISTS (
           SELECT 1
           FROM public.parts pt
           WHERE pt.id = ((elem.val #>> '{}')::BIGINT)
             AND pt.project_id = s.project_id
         )
         ELSE TRUE
       END
     );

  IF v_bad_sheet_count > 0 THEN
    RAISE EXCEPTION 'Migração 005 abortada: existem % pranchas com part_ids_json inválido ou de outro projeto.', v_bad_sheet_count;
  END IF;
END
$$;

-- ============================================================================
-- ETAPA 2: Propriedade de projetos (`public.projects`)
-- ============================================================================
-- `user_id` aceita NULL nesta fase para manter o projeto migrado ID 1 sem proprietário
-- até a etapa posterior de atribuição manual.
ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_projects_user_id_updated_at
  ON public.projects (user_id, updated_at DESC);

-- ============================================================================
-- ETAPA 3: Integridade referencial em `parts`, `bom_items` e `sheets`
-- ============================================================================
-- Garante em nível de schema (inclusive para `service_role`) que `bom_items.part_id`,
-- quando informado, pertença obrigatoriamente ao mesmo `project_id` do item de BOM.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.parts'::regclass
      AND conname = 'uq_parts_project_id_id'
  ) THEN
    ALTER TABLE public.parts
      ADD CONSTRAINT uq_parts_project_id_id UNIQUE (project_id, id);
  END IF;
END
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.bom_items'::regclass
      AND conname = 'fk_bom_items_same_project_part'
  ) THEN
    ALTER TABLE public.bom_items
      ADD CONSTRAINT fk_bom_items_same_project_part
      FOREIGN KEY (project_id, part_id)
      REFERENCES public.parts (project_id, id)
      ON DELETE SET NULL (part_id);
  END IF;
END
$$;

-- Garante em nível de schema que `sheets.part_ids_json` seja sempre um array JSONB.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.sheets'::regclass
      AND conname = 'chk_sheets_part_ids_array'
  ) THEN
    ALTER TABLE public.sheets
      ADD CONSTRAINT chk_sheets_part_ids_array
      CHECK (jsonb_typeof(part_ids_json) = 'array');
  END IF;
END
$$;

-- Justificativa técnica para função auxiliar de trigger (SECURITY INVOKER):
-- Restrições CHECK em PostgreSQL não permitem subconsultas em outras tabelas (`public.parts`).
-- Esta função utiliza `SECURITY INVOKER` (nunca `SECURITY DEFINER`), sem elevação de privilégios:
-- 1. Quando acionada por `authenticated`, executa com os privilégios e políticas RLS do próprio
--    chamador em `public.parts`, além da verificação explícita `pt.project_id = NEW.project_id`.
-- 2. Quando acionada por `service_role`, o papel possui o atributo `BYPASSRLS` e portanto o RLS
--    NÃO filtra a consulta em `public.parts`; ainda assim, o trigger continua sendo executado e a
--    condição explícita `pt.id = v_part_id AND pt.project_id = NEW.project_id` impede vincular peças
--    inexistentes ou pertencentes a outro projeto.
CREATE OR REPLACE FUNCTION public.validate_sheet_part_ids()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_elem JSONB;
  v_num NUMERIC;
  v_part_id BIGINT;
BEGIN
  IF NEW.part_ids_json IS NULL OR jsonb_typeof(NEW.part_ids_json) <> 'array' THEN
    RAISE EXCEPTION 'sheets.part_ids_json deve ser um array JSONB válido.'
      USING ERRCODE = '22023';
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.project_id IS NOT DISTINCT FROM OLD.project_id
     AND NEW.part_ids_json IS NOT DISTINCT FROM OLD.part_ids_json THEN
    RETURN NEW;
  END IF;

  FOR v_elem IN
    SELECT value
    FROM jsonb_array_elements(NEW.part_ids_json) AS t(value)
  LOOP
    IF jsonb_typeof(v_elem) <> 'number' THEN
      RAISE EXCEPTION 'Todos os elementos de sheets.part_ids_json devem ser IDs numéricos inteiros positivos.'
        USING ERRCODE = '22023';
    END IF;

    v_num := (v_elem #>> '{}')::NUMERIC;
    IF v_num <> trunc(v_num) OR v_num < 1 OR v_num > 9223372036854775807 THEN
      RAISE EXCEPTION 'Elemento inválido em sheets.part_ids_json: %.', v_elem
        USING ERRCODE = '22023';
    END IF;

    v_part_id := v_num::BIGINT;

    IF NOT EXISTS (
      SELECT 1
      FROM public.parts pt
      WHERE pt.id = v_part_id
        AND pt.project_id = NEW.project_id
    ) THEN
      RAISE EXCEPTION 'Prancha referencia peça inexistente ou pertencente a outro projeto (part_id=%).', v_part_id
        USING ERRCODE = '23503';
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sheets_validate_part_ids ON public.sheets;
CREATE TRIGGER trg_sheets_validate_part_ids
  BEFORE INSERT OR UPDATE OF project_id, part_ids_json
  ON public.sheets
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_sheet_part_ids();

-- Justificativa técnica para limpeza automática ao excluir uma peça (`SECURITY INVOKER`):
-- Mantém `sheets.part_ids_json` consistente quando uma peça individual é removida,
-- evitando IDs órfãos que violariam a política RLS WITH CHECK em edições futuras da prancha.
-- Executa como `SECURITY INVOKER` (respeitando RLS para `authenticated`; para `service_role`,
-- que possui `BYPASSRLS`, atua normalmente restrito pelo filtro `s.project_id = OLD.project_id`).
-- Pula a atualização quando o projeto pai já foi removido (ex.: DELETE CASCADE de `projects`).
CREATE OR REPLACE FUNCTION public.cleanup_deleted_part_from_sheets()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.projects p
    WHERE p.id = OLD.project_id
  ) THEN
    RETURN OLD;
  END IF;

  UPDATE public.sheets s
  SET part_ids_json = COALESCE(
    (
      SELECT jsonb_agg(elem)
      FROM jsonb_array_elements(s.part_ids_json) AS elem
      WHERE NOT (
        jsonb_typeof(elem) = 'number'
        AND (elem #>> '{}')::NUMERIC = OLD.id
      )
    ),
    '[]'::jsonb
  )
  WHERE s.project_id = OLD.project_id
    AND s.part_ids_json @> to_jsonb(OLD.id);

  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_parts_cleanup_sheet_refs ON public.parts;
CREATE TRIGGER trg_parts_cleanup_sheet_refs
  AFTER DELETE
  ON public.parts
  FOR EACH ROW
  EXECUTE FUNCTION public.cleanup_deleted_part_from_sheets();

-- ============================================================================
-- ETAPA 4: Biblioteca híbrida (`bend_radius_presets`, `material_catalog`, `part_templates`)
-- ============================================================================
ALTER TABLE public.bend_radius_presets
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public.material_catalog
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE public.part_templates
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE;

-- Remove constraints UNIQUE globais legadas (1 coluna) para permitir unicidade escopada
-- via índices únicos parciais: globais (`user_id IS NULL`) e particulares (`user_id IS NOT NULL`).
DO $$
DECLARE
  v_con RECORD;
BEGIN
  FOR v_con IN
    SELECT c.conrelid::regclass AS tbl, c.conname
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    WHERE c.contype = 'u'
      AND array_length(c.conkey, 1) = 1
      AND (
        (c.conrelid = 'public.bend_radius_presets'::regclass AND a.attname = 'name')
        OR (c.conrelid = 'public.material_catalog'::regclass AND a.attname = 'code')
        OR (c.conrelid = 'public.part_templates'::regclass AND a.attname = 'name')
      )
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', v_con.tbl, v_con.conname);
  END LOOP;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_bend_radius_presets_global_name
  ON public.bend_radius_presets (name)
  WHERE user_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_bend_radius_presets_user_name
  ON public.bend_radius_presets (user_id, name)
  WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_bend_radius_presets_user_id
  ON public.bend_radius_presets (user_id)
  WHERE user_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_material_catalog_global_code
  ON public.material_catalog (code)
  WHERE user_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_material_catalog_user_code
  ON public.material_catalog (user_id, code)
  WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_material_catalog_user_id
  ON public.material_catalog (user_id)
  WHERE user_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_part_templates_global_name
  ON public.part_templates (name)
  WHERE user_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_part_templates_user_name
  ON public.part_templates (user_id, name)
  WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_part_templates_user_id
  ON public.part_templates (user_id)
  WHERE user_id IS NOT NULL;

-- ============================================================================
-- ETAPA 5: Configurações pessoais por usuário (`public.app_settings`)
-- ============================================================================
-- Substitui a chave primária simples em `key` por `id` IDENTITY, permitindo preservar
-- o registro legado (`key = 'app'`, `user_id = NULL`) e múltiplos registros com `key = 'app'`
-- para diferentes usuários sem valores sentinela artificiais.
DO $$
DECLARE
  v_pk_name TEXT;
  v_has_id BOOLEAN;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'app_settings'
      AND column_name = 'id'
  ) INTO v_has_id;

  IF NOT v_has_id THEN
    SELECT c.conname
    INTO v_pk_name
    FROM pg_constraint c
    WHERE c.conrelid = 'public.app_settings'::regclass
      AND c.contype = 'p';

    IF v_pk_name IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.app_settings DROP CONSTRAINT %I', v_pk_name);
    END IF;

    ALTER TABLE public.app_settings
      ADD COLUMN id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY;
  END IF;
END
$$;

ALTER TABLE public.app_settings
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE;

-- Constraint UNIQUE não-parcial em (user_id, key) garante unicidade por usuário e suporta
-- UPSERT via PostgREST (`onConflict: 'user_id,key'`), enquanto o índice único parcial abaixo
-- impede duplicidade do registro legado/global (`user_id IS NULL`).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.app_settings'::regclass
      AND conname = 'uq_app_settings_user_key'
  ) THEN
    ALTER TABLE public.app_settings
      ADD CONSTRAINT uq_app_settings_user_key UNIQUE (user_id, key);
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_app_settings_global_key
  ON public.app_settings (key)
  WHERE user_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_app_settings_user_id
  ON public.app_settings (user_id)
  WHERE user_id IS NOT NULL;

-- ============================================================================
-- ETAPA 6: Políticas Row Level Security (RLS)
-- ============================================================================
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.parts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sheets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bom_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bend_radius_presets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.material_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.part_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

-- 6.1. `public.projects`
DROP POLICY IF EXISTS projects_select_own ON public.projects;
CREATE POLICY projects_select_own
  ON public.projects
  FOR SELECT
  TO authenticated
  USING (user_id IS NOT NULL AND user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS projects_insert_own ON public.projects;
CREATE POLICY projects_insert_own
  ON public.projects
  FOR INSERT
  TO authenticated
  WITH CHECK (user_id IS NOT NULL AND user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS projects_update_own ON public.projects;
CREATE POLICY projects_update_own
  ON public.projects
  FOR UPDATE
  TO authenticated
  USING (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
  WITH CHECK (user_id IS NOT NULL AND user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS projects_delete_own ON public.projects;
CREATE POLICY projects_delete_own
  ON public.projects
  FOR DELETE
  TO authenticated
  USING (user_id IS NOT NULL AND user_id = (SELECT auth.uid()));

-- 6.2. `public.parts`
DROP POLICY IF EXISTS parts_select_own ON public.parts;
CREATE POLICY parts_select_own
  ON public.parts
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.projects p
      WHERE p.id = parts.project_id
        AND p.user_id IS NOT NULL
        AND p.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS parts_insert_own ON public.parts;
CREATE POLICY parts_insert_own
  ON public.parts
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.projects p
      WHERE p.id = parts.project_id
        AND p.user_id IS NOT NULL
        AND p.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS parts_update_own ON public.parts;
CREATE POLICY parts_update_own
  ON public.parts
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.projects p
      WHERE p.id = parts.project_id
        AND p.user_id IS NOT NULL
        AND p.user_id = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.projects p
      WHERE p.id = parts.project_id
        AND p.user_id IS NOT NULL
        AND p.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS parts_delete_own ON public.parts;
CREATE POLICY parts_delete_own
  ON public.parts
  FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.projects p
      WHERE p.id = parts.project_id
        AND p.user_id IS NOT NULL
        AND p.user_id = (SELECT auth.uid())
    )
  );

-- 6.3. `public.sheets` (inclui validação completa de `part_ids_json` no WITH CHECK)
DROP POLICY IF EXISTS sheets_select_own ON public.sheets;
CREATE POLICY sheets_select_own
  ON public.sheets
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.projects p
      WHERE p.id = sheets.project_id
        AND p.user_id IS NOT NULL
        AND p.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS sheets_insert_own ON public.sheets;
CREATE POLICY sheets_insert_own
  ON public.sheets
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.projects p
      WHERE p.id = sheets.project_id
        AND p.user_id IS NOT NULL
        AND p.user_id = (SELECT auth.uid())
    )
    AND jsonb_typeof(sheets.part_ids_json) = 'array'
    AND NOT EXISTS (
      SELECT 1
      FROM jsonb_array_elements(sheets.part_ids_json) AS elem(val)
      WHERE CASE
        WHEN jsonb_typeof(elem.val) = 'number'
             AND (elem.val #>> '{}')::NUMERIC = trunc((elem.val #>> '{}')::NUMERIC)
             AND (elem.val #>> '{}')::NUMERIC >= 1
             AND (elem.val #>> '{}')::NUMERIC <= 9223372036854775807
        THEN NOT EXISTS (
          SELECT 1
          FROM public.parts pt
          JOIN public.projects p ON p.id = pt.project_id
          WHERE pt.id = ((elem.val #>> '{}')::BIGINT)
            AND pt.project_id = sheets.project_id
            AND p.user_id IS NOT NULL
            AND p.user_id = (SELECT auth.uid())
        )
        ELSE TRUE
      END
    )
  );

DROP POLICY IF EXISTS sheets_update_own ON public.sheets;
CREATE POLICY sheets_update_own
  ON public.sheets
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.projects p
      WHERE p.id = sheets.project_id
        AND p.user_id IS NOT NULL
        AND p.user_id = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.projects p
      WHERE p.id = sheets.project_id
        AND p.user_id IS NOT NULL
        AND p.user_id = (SELECT auth.uid())
    )
    AND jsonb_typeof(sheets.part_ids_json) = 'array'
    AND NOT EXISTS (
      SELECT 1
      FROM jsonb_array_elements(sheets.part_ids_json) AS elem(val)
      WHERE CASE
        WHEN jsonb_typeof(elem.val) = 'number'
             AND (elem.val #>> '{}')::NUMERIC = trunc((elem.val #>> '{}')::NUMERIC)
             AND (elem.val #>> '{}')::NUMERIC >= 1
             AND (elem.val #>> '{}')::NUMERIC <= 9223372036854775807
        THEN NOT EXISTS (
          SELECT 1
          FROM public.parts pt
          JOIN public.projects p ON p.id = pt.project_id
          WHERE pt.id = ((elem.val #>> '{}')::BIGINT)
            AND pt.project_id = sheets.project_id
            AND p.user_id IS NOT NULL
            AND p.user_id = (SELECT auth.uid())
        )
        ELSE TRUE
      END
    )
  );

DROP POLICY IF EXISTS sheets_delete_own ON public.sheets;
CREATE POLICY sheets_delete_own
  ON public.sheets
  FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.projects p
      WHERE p.id = sheets.project_id
        AND p.user_id IS NOT NULL
        AND p.user_id = (SELECT auth.uid())
    )
  );

-- 6.4. `public.bom_items` (inclui verificação explícita de `part_id` do mesmo projeto)
DROP POLICY IF EXISTS bom_items_select_own ON public.bom_items;
CREATE POLICY bom_items_select_own
  ON public.bom_items
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.projects p
      WHERE p.id = bom_items.project_id
        AND p.user_id IS NOT NULL
        AND p.user_id = (SELECT auth.uid())
    )
  );

DROP POLICY IF EXISTS bom_items_insert_own ON public.bom_items;
CREATE POLICY bom_items_insert_own
  ON public.bom_items
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.projects p
      WHERE p.id = bom_items.project_id
        AND p.user_id IS NOT NULL
        AND p.user_id = (SELECT auth.uid())
    )
    AND (
      bom_items.part_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.parts pt
        JOIN public.projects p ON p.id = pt.project_id
        WHERE pt.id = bom_items.part_id
          AND pt.project_id = bom_items.project_id
          AND p.user_id IS NOT NULL
          AND p.user_id = (SELECT auth.uid())
      )
    )
  );

DROP POLICY IF EXISTS bom_items_update_own ON public.bom_items;
CREATE POLICY bom_items_update_own
  ON public.bom_items
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.projects p
      WHERE p.id = bom_items.project_id
        AND p.user_id IS NOT NULL
        AND p.user_id = (SELECT auth.uid())
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.projects p
      WHERE p.id = bom_items.project_id
        AND p.user_id IS NOT NULL
        AND p.user_id = (SELECT auth.uid())
    )
    AND (
      bom_items.part_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.parts pt
        JOIN public.projects p ON p.id = pt.project_id
        WHERE pt.id = bom_items.part_id
          AND pt.project_id = bom_items.project_id
          AND p.user_id IS NOT NULL
          AND p.user_id = (SELECT auth.uid())
      )
    )
  );

DROP POLICY IF EXISTS bom_items_delete_own ON public.bom_items;
CREATE POLICY bom_items_delete_own
  ON public.bom_items
  FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.projects p
      WHERE p.id = bom_items.project_id
        AND p.user_id IS NOT NULL
        AND p.user_id = (SELECT auth.uid())
    )
  );

-- 6.5. Biblioteca híbrida: `public.bend_radius_presets`
DROP POLICY IF EXISTS bend_radius_presets_select_global_or_own ON public.bend_radius_presets;
CREATE POLICY bend_radius_presets_select_global_or_own
  ON public.bend_radius_presets
  FOR SELECT
  TO authenticated
  USING (user_id IS NULL OR user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS bend_radius_presets_insert_own ON public.bend_radius_presets;
CREATE POLICY bend_radius_presets_insert_own
  ON public.bend_radius_presets
  FOR INSERT
  TO authenticated
  WITH CHECK (user_id IS NOT NULL AND user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS bend_radius_presets_update_own ON public.bend_radius_presets;
CREATE POLICY bend_radius_presets_update_own
  ON public.bend_radius_presets
  FOR UPDATE
  TO authenticated
  USING (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
  WITH CHECK (user_id IS NOT NULL AND user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS bend_radius_presets_delete_own ON public.bend_radius_presets;
CREATE POLICY bend_radius_presets_delete_own
  ON public.bend_radius_presets
  FOR DELETE
  TO authenticated
  USING (user_id IS NOT NULL AND user_id = (SELECT auth.uid()));

-- 6.6. Biblioteca híbrida: `public.material_catalog`
DROP POLICY IF EXISTS material_catalog_select_global_or_own ON public.material_catalog;
CREATE POLICY material_catalog_select_global_or_own
  ON public.material_catalog
  FOR SELECT
  TO authenticated
  USING (user_id IS NULL OR user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS material_catalog_insert_own ON public.material_catalog;
CREATE POLICY material_catalog_insert_own
  ON public.material_catalog
  FOR INSERT
  TO authenticated
  WITH CHECK (user_id IS NOT NULL AND user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS material_catalog_update_own ON public.material_catalog;
CREATE POLICY material_catalog_update_own
  ON public.material_catalog
  FOR UPDATE
  TO authenticated
  USING (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
  WITH CHECK (user_id IS NOT NULL AND user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS material_catalog_delete_own ON public.material_catalog;
CREATE POLICY material_catalog_delete_own
  ON public.material_catalog
  FOR DELETE
  TO authenticated
  USING (user_id IS NOT NULL AND user_id = (SELECT auth.uid()));

-- 6.7. Biblioteca híbrida: `public.part_templates`
DROP POLICY IF EXISTS part_templates_select_global_or_own ON public.part_templates;
CREATE POLICY part_templates_select_global_or_own
  ON public.part_templates
  FOR SELECT
  TO authenticated
  USING (user_id IS NULL OR user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS part_templates_insert_own ON public.part_templates;
CREATE POLICY part_templates_insert_own
  ON public.part_templates
  FOR INSERT
  TO authenticated
  WITH CHECK (user_id IS NOT NULL AND user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS part_templates_update_own ON public.part_templates;
CREATE POLICY part_templates_update_own
  ON public.part_templates
  FOR UPDATE
  TO authenticated
  USING (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
  WITH CHECK (user_id IS NOT NULL AND user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS part_templates_delete_own ON public.part_templates;
CREATE POLICY part_templates_delete_own
  ON public.part_templates
  FOR DELETE
  TO authenticated
  USING (user_id IS NOT NULL AND user_id = (SELECT auth.uid()));

-- 6.8. Configurações pessoais: `public.app_settings`
-- O registro legado (`user_id IS NULL`, `key = 'app'`) permanece preservado no banco
-- apenas como referência/default administrativo, bloqueado para leitura/edição direta de usuários comuns.
DROP POLICY IF EXISTS app_settings_select_own ON public.app_settings;
CREATE POLICY app_settings_select_own
  ON public.app_settings
  FOR SELECT
  TO authenticated
  USING (user_id IS NOT NULL AND user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS app_settings_insert_own ON public.app_settings;
CREATE POLICY app_settings_insert_own
  ON public.app_settings
  FOR INSERT
  TO authenticated
  WITH CHECK (user_id IS NOT NULL AND user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS app_settings_update_own ON public.app_settings;
CREATE POLICY app_settings_update_own
  ON public.app_settings
  FOR UPDATE
  TO authenticated
  USING (user_id IS NOT NULL AND user_id = (SELECT auth.uid()))
  WITH CHECK (user_id IS NOT NULL AND user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS app_settings_delete_own ON public.app_settings;
CREATE POLICY app_settings_delete_own
  ON public.app_settings
  FOR DELETE
  TO authenticated
  USING (user_id IS NOT NULL AND user_id = (SELECT auth.uid()));

-- ============================================================================
-- ETAPA 7: Privilégios SQL (`PUBLIC`, `anon`, `authenticated`, `service_role`)
-- ============================================================================
REVOKE CREATE ON SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE USAGE ON SCHEMA public FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA public TO authenticated, service_role;

REVOKE ALL ON TABLE
  public.projects,
  public.parts,
  public.sheets,
  public.bom_items,
  public.bend_radius_presets,
  public.material_catalog,
  public.part_templates,
  public.app_settings
FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.projects,
  public.parts,
  public.sheets,
  public.bom_items,
  public.bend_radius_presets,
  public.material_catalog,
  public.part_templates,
  public.app_settings
TO authenticated, service_role;

REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;

-- Concede somente `USAGE` (necessário para `nextval()` em `INSERT`) apenas nas 8 sequências
-- IDENTITY das tabelas autorizadas para `authenticated`, evitando acesso amplo a outras sequências
-- e impedindo `SELECT`/`UPDATE` diretos nos metadados das sequências.
DO $$
DECLARE
  v_tbl TEXT;
  v_seq TEXT;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'projects',
    'parts',
    'sheets',
    'bom_items',
    'bend_radius_presets',
    'material_catalog',
    'part_templates',
    'app_settings'
  ]
  LOOP
    v_seq := pg_get_serial_sequence(format('public.%I', v_tbl), 'id');
    IF v_seq IS NULL THEN
      RAISE EXCEPTION 'Sequência IDENTITY não encontrada para public.%.id.', v_tbl;
    END IF;
    EXECUTE format('GRANT USAGE ON SEQUENCE %s TO authenticated', v_seq);
  END LOOP;
END
$$;

REVOKE ALL ON FUNCTION public.sync_identity_sequences() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_identity_sequences() TO service_role;

REVOKE ALL ON FUNCTION public.validate_sheet_part_ids() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cleanup_deleted_part_from_sheets() FROM PUBLIC, anon, authenticated;

-- Privilégios padrão seguros para futuras tabelas, sequences e funções criadas pelo papel executor:
-- evita concessão automática a `PUBLIC`, `anon` ou `authenticated`, preservando `service_role`.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO service_role;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO service_role;

COMMIT;
