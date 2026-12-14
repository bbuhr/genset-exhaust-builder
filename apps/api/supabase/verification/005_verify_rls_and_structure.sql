-- 005_verify_rls_and_structure.sql
-- Script somente-leitura + testes transacionais reversíveis (ROLLBACK) para validar
-- estrutura, políticas RLS (incluindo comparação completa de definições), privilégios,
-- triggers de integridade e preservação dos 25 registros após aplicar `005_user_ownership_and_rls.sql`.
--
-- REGRAS DE SEGURANÇA:
-- 1. Execute no SQL Editor do Supabase somente APÓS aplicar `005_user_ownership_and_rls.sql`.
-- 2. Nenhum dado real (os 25 registros migrados) é modificado ou excluído.
-- 3. Todos os testes de escrita usam registros temporários criados dentro de transações
--    encerradas com `ROLLBACK`.
-- 4. Cada teste de negação valida explicitamente o SQLSTATE e a origem esperada do bloqueio
--    (privilégio SQL vs política RLS vs integridade referencial/trigger), usando flag `v_blocked`
--    para impedir que falhas do próprio teste sejam capturadas pelo bloco EXCEPTION.

-- 1. Verificar colunas `user_id` e chaves estrangeiras para `auth.users(id)`
SELECT
  tc.table_name,
  kcu.column_name,
  ccu.table_schema AS foreign_schema,
  ccu.table_name AS foreign_table,
  ccu.column_name AS foreign_column,
  rc.delete_rule
FROM information_schema.table_constraints tc
JOIN information_schema.key_column_usage kcu
  ON tc.constraint_name = kcu.constraint_name
  AND tc.table_schema = kcu.table_schema
JOIN information_schema.constraint_column_usage ccu
  ON ccu.constraint_name = tc.constraint_name
JOIN information_schema.referential_constraints rc
  ON rc.constraint_name = tc.constraint_name
  AND rc.constraint_schema = tc.table_schema
WHERE tc.table_schema = 'public'
  AND tc.constraint_type = 'FOREIGN KEY'
  AND kcu.column_name = 'user_id'
ORDER BY tc.table_name;

-- 2. Verificar RLS habilitado nas 8 tabelas
SELECT
  relname AS table_name,
  relrowsecurity AS rls_enabled,
  relforcerowsecurity AS force_rls
FROM pg_class
WHERE relnamespace = 'public'::regnamespace
  AND relkind = 'r'
  AND relname IN (
    'projects',
    'parts',
    'sheets',
    'bom_items',
    'bend_radius_presets',
    'material_catalog',
    'part_templates',
    'app_settings'
  )
ORDER BY relname;

-- 3. Listar todas as políticas RLS ativas nas 8 tabelas
SELECT
  tablename,
  policyname,
  permissive,
  roles,
  cmd,
  qual,
  with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN (
    'projects',
    'parts',
    'sheets',
    'bom_items',
    'bend_radius_presets',
    'material_catalog',
    'part_templates',
    'app_settings'
  )
ORDER BY tablename, cmd, policyname;

-- 3b. Auditoria completa de políticas RLS (ausentes, inesperadas/preexistentes e definições divergentes):
-- Compara para todas as 32 políticas esperadas: `tablename`, `policyname`, `permissive`, `roles`,
-- `cmd`, `qual` e `with_check`.
-- REGRAS DE NORMALIZAÇÃO BASEADA EM TOKENS SQL (sem alterar literais nem remover parênteses):
-- - Tokeniza a expressão separando literais string (`'...'`), identificadores entre aspas duplas (`"..."`)
--   e trechos SQL não cotados via `regexp_matches(..., 'g') WITH ORDINALITY`.
-- - Preserva integralmente o conteúdo e a capitalização de literais string (ex.: `'ADMIN'` != `'admin'`,
--   `'public.projects'` permanece `'public.projects'`) e de identificadores cotados (`"..."`).
-- - Preserva integralmente todos os parênteses internos e a estrutura lógica (ex.: `(A AND B) OR C` != `A AND (B OR C)`).
-- - Preserva a distinção estrita entre `NULL` e string vazia (`''`).
-- - Normaliza apenas em tokens SQL não cotados: caixa (`lower`), espaços irrelevantes (`\s+`, `\(\s+`, `\s+\)`, `\s*,\s*`),
--   qualificação do schema padrão `public.` e aliases implícitos do `pg_get_expr()` (`auth.uid() AS uid`, `AS elem(val)`).
-- - Remove casts redundantes exclusivamente em literais constantes (`'...'::text`, `'{}'::text[]`, `'dígitos'::bigint|numeric`),
--   preservando o conteúdo literal e mantendo intactos casts sobre colunas/expressões (ex.: `(elem.val #>> '{}')::numeric`).
-- - Não remove nem altera nenhuma política automaticamente.
WITH expected_policies(
  tablename,
  policyname,
  expected_permissive,
  expected_roles,
  expected_cmd,
  expected_qual,
  expected_with_check
) AS (
  VALUES
    -- `projects`
    (
      'projects',
      'projects_select_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'SELECT',
      '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))',
      NULL::TEXT
    ),
    (
      'projects',
      'projects_insert_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'INSERT',
      NULL::TEXT,
      '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))'
    ),
    (
      'projects',
      'projects_update_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'UPDATE',
      '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))',
      '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))'
    ),
    (
      'projects',
      'projects_delete_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'DELETE',
      '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))',
      NULL::TEXT
    ),
    -- `parts`
    (
      'parts',
      'parts_select_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'SELECT',
      '(EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = parts.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))',
      NULL::TEXT
    ),
    (
      'parts',
      'parts_insert_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'INSERT',
      NULL::TEXT,
      '(EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = parts.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))'
    ),
    (
      'parts',
      'parts_update_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'UPDATE',
      '(EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = parts.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))',
      '(EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = parts.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))'
    ),
    (
      'parts',
      'parts_delete_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'DELETE',
      '(EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = parts.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))',
      NULL::TEXT
    ),
    -- `sheets`
    (
      'sheets',
      'sheets_select_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'SELECT',
      '(EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = sheets.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))',
      NULL::TEXT
    ),
    (
      'sheets',
      'sheets_insert_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'INSERT',
      NULL::TEXT,
      '((EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = sheets.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid()))))) AND (jsonb_typeof(part_ids_json) = ''array'') AND (NOT (EXISTS (SELECT 1 FROM jsonb_array_elements(sheets.part_ids_json) AS elem(val) WHERE CASE WHEN ((jsonb_typeof(elem.val) = ''number'') AND ((elem.val #>> ''{}'')::NUMERIC = trunc((elem.val #>> ''{}'')::NUMERIC)) AND ((elem.val #>> ''{}'')::NUMERIC >= 1) AND ((elem.val #>> ''{}'')::NUMERIC <= 9223372036854775807)) THEN (NOT (EXISTS (SELECT 1 FROM (public.parts pt JOIN public.projects p ON ((p.id = pt.project_id))) WHERE ((pt.id = (elem.val #>> ''{}'')::BIGINT) AND (pt.project_id = sheets.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))) ELSE TRUE END))))'
    ),
    (
      'sheets',
      'sheets_update_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'UPDATE',
      '(EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = sheets.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))',
      '((EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = sheets.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid()))))) AND (jsonb_typeof(part_ids_json) = ''array'') AND (NOT (EXISTS (SELECT 1 FROM jsonb_array_elements(sheets.part_ids_json) AS elem(val) WHERE CASE WHEN ((jsonb_typeof(elem.val) = ''number'') AND ((elem.val #>> ''{}'')::NUMERIC = trunc((elem.val #>> ''{}'')::NUMERIC)) AND ((elem.val #>> ''{}'')::NUMERIC >= 1) AND ((elem.val #>> ''{}'')::NUMERIC <= 9223372036854775807)) THEN (NOT (EXISTS (SELECT 1 FROM (public.parts pt JOIN public.projects p ON ((p.id = pt.project_id))) WHERE ((pt.id = (elem.val #>> ''{}'')::BIGINT) AND (pt.project_id = sheets.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))) ELSE TRUE END))))'
    ),
    (
      'sheets',
      'sheets_delete_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'DELETE',
      '(EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = sheets.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))',
      NULL::TEXT
    ),
    -- `bom_items`
    (
      'bom_items',
      'bom_items_select_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'SELECT',
      '(EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = bom_items.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))',
      NULL::TEXT
    ),
    (
      'bom_items',
      'bom_items_insert_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'INSERT',
      NULL::TEXT,
      '((EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = bom_items.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid()))))) AND ((part_id IS NULL) OR (EXISTS (SELECT 1 FROM (public.parts pt JOIN public.projects p ON ((p.id = pt.project_id))) WHERE ((pt.id = bom_items.part_id) AND (pt.project_id = bom_items.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))))'
    ),
    (
      'bom_items',
      'bom_items_update_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'UPDATE',
      '(EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = bom_items.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))',
      '((EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = bom_items.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid()))))) AND ((part_id IS NULL) OR (EXISTS (SELECT 1 FROM (public.parts pt JOIN public.projects p ON ((p.id = pt.project_id))) WHERE ((pt.id = bom_items.part_id) AND (pt.project_id = bom_items.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))))'
    ),
    (
      'bom_items',
      'bom_items_delete_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'DELETE',
      '(EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = bom_items.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))',
      NULL::TEXT
    ),
    -- `bend_radius_presets`
    (
      'bend_radius_presets',
      'bend_radius_presets_select_global_or_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'SELECT',
      '((user_id IS NULL) OR (user_id = (SELECT auth.uid())))',
      NULL::TEXT
    ),
    (
      'bend_radius_presets',
      'bend_radius_presets_insert_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'INSERT',
      NULL::TEXT,
      '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))'
    ),
    (
      'bend_radius_presets',
      'bend_radius_presets_update_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'UPDATE',
      '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))',
      '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))'
    ),
    (
      'bend_radius_presets',
      'bend_radius_presets_delete_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'DELETE',
      '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))',
      NULL::TEXT
    ),
    -- `material_catalog`
    (
      'material_catalog',
      'material_catalog_select_global_or_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'SELECT',
      '((user_id IS NULL) OR (user_id = (SELECT auth.uid())))',
      NULL::TEXT
    ),
    (
      'material_catalog',
      'material_catalog_insert_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'INSERT',
      NULL::TEXT,
      '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))'
    ),
    (
      'material_catalog',
      'material_catalog_update_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'UPDATE',
      '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))',
      '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))'
    ),
    (
      'material_catalog',
      'material_catalog_delete_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'DELETE',
      '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))',
      NULL::TEXT
    ),
    -- `part_templates`
    (
      'part_templates',
      'part_templates_select_global_or_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'SELECT',
      '((user_id IS NULL) OR (user_id = (SELECT auth.uid())))',
      NULL::TEXT
    ),
    (
      'part_templates',
      'part_templates_insert_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'INSERT',
      NULL::TEXT,
      '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))'
    ),
    (
      'part_templates',
      'part_templates_update_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'UPDATE',
      '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))',
      '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))'
    ),
    (
      'part_templates',
      'part_templates_delete_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'DELETE',
      '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))',
      NULL::TEXT
    ),
    -- `app_settings`
    (
      'app_settings',
      'app_settings_select_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'SELECT',
      '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))',
      NULL::TEXT
    ),
    (
      'app_settings',
      'app_settings_insert_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'INSERT',
      NULL::TEXT,
      '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))'
    ),
    (
      'app_settings',
      'app_settings_update_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'UPDATE',
      '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))',
      '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))'
    ),
    (
      'app_settings',
      'app_settings_delete_own',
      'PERMISSIVE',
      ARRAY['authenticated']::name[],
      'DELETE',
      '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))',
      NULL::TEXT
    )
),
actual_policies AS (
  SELECT
    p.tablename,
    p.policyname,
    p.permissive,
    p.roles,
    p.cmd,
    p.qual,
    p.with_check
  FROM pg_policies p
  WHERE p.schemaname = 'public'
    AND p.tablename IN (
      'projects',
      'parts',
      'sheets',
      'bom_items',
      'bend_radius_presets',
      'material_catalog',
      'part_templates',
      'app_settings'
    )
),
compared AS (
  SELECT
    COALESCE(ep.tablename, ap.tablename) AS tablename,
    COALESCE(ep.policyname, ap.policyname) AS policyname,
    ep.policyname IS NOT NULL AS is_expected,
    ap.policyname IS NOT NULL AS is_present,
    (ap.roles && ARRAY['public', 'anon']::name[]) AS grants_public_or_anon,
    ap.permissive AS actual_permissive,
    ep.expected_permissive,
    ap.roles AS actual_roles,
    ep.expected_roles,
    ap.cmd AS actual_cmd,
    ep.expected_cmd,
    ap.qual AS actual_qual,
    ep.expected_qual,
    ap.with_check AS actual_with_check,
    ep.expected_with_check,
    (ap.permissive IS DISTINCT FROM ep.expected_permissive) AS diff_permissive,
    (ap.roles IS DISTINCT FROM ep.expected_roles) AS diff_roles,
    (ap.cmd IS DISTINCT FROM ep.expected_cmd) AS diff_cmd,
    (
      (ap.qual IS NULL) IS DISTINCT FROM (ep.expected_qual IS NULL)
      OR n.norm_actual_qual IS DISTINCT FROM n.norm_expected_qual
    ) AS diff_qual,
    (
      (ap.with_check IS NULL) IS DISTINCT FROM (ep.expected_with_check IS NULL)
      OR n.norm_actual_with_check IS DISTINCT FROM n.norm_expected_with_check
    ) AS diff_with_check
  FROM expected_policies ep
  FULL OUTER JOIN actual_policies ap
    ON ap.tablename = ep.tablename
   AND ap.policyname = ep.policyname
  CROSS JOIN LATERAL (
    SELECT
      MAX(norm_expr) FILTER (WHERE slot = 'actual_qual') AS norm_actual_qual,
      MAX(norm_expr) FILTER (WHERE slot = 'expected_qual') AS norm_expected_qual,
      MAX(norm_expr) FILTER (WHERE slot = 'actual_with_check') AS norm_actual_with_check,
      MAX(norm_expr) FILTER (WHERE slot = 'expected_with_check') AS norm_expected_with_check
    FROM (
      SELECT
        inputs.slot,
        CASE
          WHEN inputs.raw_expr IS NULL THEN NULL
          WHEN inputs.raw_expr = '' THEN ''
          ELSE (
            SELECT btrim(
              COALESCE(
                string_agg(
                  CASE
                    WHEN tok_wrap.tok ~* '^''\{\}''\s*::\s*text\[\]$'
                      THEN '''{}'''
                    WHEN tok_wrap.tok ~* '^''((?:[^'']|'''')*)''\s*::\s*text$'
                      THEN regexp_replace(tok_wrap.tok, '^''((?:[^'']|'''')*)''\s*::\s*text$', '''\1''', 'i')
                    WHEN tok_wrap.tok ~* '^''([0-9]+)''\s*::\s*(?:bigint|numeric)$'
                      THEN regexp_replace(tok_wrap.tok, '^''([0-9]+)''\s*::\s*(?:bigint|numeric)$', '\1', 'i')
                    WHEN tok_wrap.tok LIKE '''%' OR tok_wrap.tok LIKE '"%'
                      THEN tok_wrap.tok
                    ELSE
                      regexp_replace(
                        regexp_replace(
                          regexp_replace(
                            regexp_replace(
                              regexp_replace(
                                regexp_replace(
                                  regexp_replace(
                                    lower(tok_wrap.tok),
                                    '\s+', ' ', 'g'
                                  ),
                                  '\(\s+', '(', 'g'
                                ),
                                '\s+\)', ')', 'g'
                              ),
                              '\s*,\s*', ', ', 'g'
                            ),
                            '(^|[^a-z0-9_])public\.', '\1', 'g'
                          ),
                          '\yselect\s+auth\.uid\(\)\s+as\s+uid\y', 'select auth.uid()', 'g'
                        ),
                        '\yjsonb_array_elements\(([^)]+)\)\s+as\s+(elem\(val\))', 'jsonb_array_elements(\1) \2', 'g'
                      )
                  END,
                  '' ORDER BY t.ord
                ),
                ''
              )
            )
            FROM regexp_matches(
              inputs.raw_expr,
              '(?:''(?:[^'']|'''')*''(?:\s*::\s*(?:text\[\]|text|bigint|numeric)(?![a-z0-9_\[]))?|"(?:[^"]|"")*"|[^''"]+|''|")',
              'g'
            ) WITH ORDINALITY AS t(m, ord)
            CROSS JOIN LATERAL (SELECT t.m[1] AS tok) AS tok_wrap
          )
        END AS norm_expr
      FROM (
        VALUES
          ('actual_qual', ap.qual),
          ('expected_qual', ep.expected_qual),
          ('actual_with_check', ap.with_check),
          ('expected_with_check', ep.expected_with_check)
      ) AS inputs(slot, raw_expr)
    ) AS norm_rows
  ) AS n
)
SELECT
  tablename,
  policyname,
  CASE
    WHEN NOT is_expected AND grants_public_or_anon THEN 'INESPERADA_ACESSO_ANON_OU_PUBLIC'
    WHEN NOT is_expected THEN 'INESPERADA_PREEXISTENTE'
    WHEN NOT is_present THEN 'AUSENTE'
    WHEN diff_permissive OR diff_roles OR diff_cmd OR diff_qual OR diff_with_check THEN 'DEFINICAO_DIVERGENTE'
    ELSE 'OK'
  END AS audit_status,
  NULLIF(
    concat_ws(
      ', ',
      CASE WHEN diff_permissive THEN 'permissive' END,
      CASE WHEN diff_roles THEN 'roles' END,
      CASE WHEN diff_cmd THEN 'cmd' END,
      CASE WHEN diff_qual THEN 'qual' END,
      CASE WHEN diff_with_check THEN 'with_check' END
    ),
    ''
  ) AS divergent_fields,
  actual_permissive,
  expected_permissive,
  actual_roles,
  expected_roles,
  actual_cmd,
  expected_cmd,
  actual_qual,
  expected_qual,
  actual_with_check,
  expected_with_check
FROM compared
ORDER BY
  CASE
    WHEN NOT is_expected AND grants_public_or_anon THEN 1
    WHEN NOT is_expected THEN 2
    WHEN NOT is_present THEN 3
    WHEN diff_permissive OR diff_roles OR diff_cmd OR diff_qual OR diff_with_check THEN 4
    ELSE 5
  END,
  tablename,
  policyname;

-- 3c. Veredicto inequívoco da auditoria de políticas RLS:
-- Utiliza exatamente a mesma estratégia de normalização segura da Seção 3b.
-- Somente é 'APROVADO' quando todas as 32 políticas estão presentes com definição exata
-- e não existe nenhuma política ausente, inesperada/preexistente ou divergente.
WITH expected_policies(
  tablename,
  policyname,
  expected_permissive,
  expected_roles,
  expected_cmd,
  expected_qual,
  expected_with_check
) AS (
  VALUES
    ('projects', 'projects_select_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'SELECT', '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))', NULL::TEXT),
    ('projects', 'projects_insert_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'INSERT', NULL::TEXT, '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))'),
    ('projects', 'projects_update_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'UPDATE', '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))', '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))'),
    ('projects', 'projects_delete_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'DELETE', '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))', NULL::TEXT),
    ('parts', 'parts_select_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'SELECT', '(EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = parts.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))', NULL::TEXT),
    ('parts', 'parts_insert_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'INSERT', NULL::TEXT, '(EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = parts.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))'),
    ('parts', 'parts_update_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'UPDATE', '(EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = parts.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))', '(EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = parts.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))'),
    ('parts', 'parts_delete_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'DELETE', '(EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = parts.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))', NULL::TEXT),
    ('sheets', 'sheets_select_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'SELECT', '(EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = sheets.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))', NULL::TEXT),
    ('sheets', 'sheets_insert_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'INSERT', NULL::TEXT, '((EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = sheets.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid()))))) AND (jsonb_typeof(part_ids_json) = ''array'') AND (NOT (EXISTS (SELECT 1 FROM jsonb_array_elements(sheets.part_ids_json) AS elem(val) WHERE CASE WHEN ((jsonb_typeof(elem.val) = ''number'') AND ((elem.val #>> ''{}'')::NUMERIC = trunc((elem.val #>> ''{}'')::NUMERIC)) AND ((elem.val #>> ''{}'')::NUMERIC >= 1) AND ((elem.val #>> ''{}'')::NUMERIC <= 9223372036854775807)) THEN (NOT (EXISTS (SELECT 1 FROM (public.parts pt JOIN public.projects p ON ((p.id = pt.project_id))) WHERE ((pt.id = (elem.val #>> ''{}'')::BIGINT) AND (pt.project_id = sheets.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))) ELSE TRUE END))))'),
    ('sheets', 'sheets_update_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'UPDATE', '(EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = sheets.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))', '((EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = sheets.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid()))))) AND (jsonb_typeof(part_ids_json) = ''array'') AND (NOT (EXISTS (SELECT 1 FROM jsonb_array_elements(sheets.part_ids_json) AS elem(val) WHERE CASE WHEN ((jsonb_typeof(elem.val) = ''number'') AND ((elem.val #>> ''{}'')::NUMERIC = trunc((elem.val #>> ''{}'')::NUMERIC)) AND ((elem.val #>> ''{}'')::NUMERIC >= 1) AND ((elem.val #>> ''{}'')::NUMERIC <= 9223372036854775807)) THEN (NOT (EXISTS (SELECT 1 FROM (public.parts pt JOIN public.projects p ON ((p.id = pt.project_id))) WHERE ((pt.id = (elem.val #>> ''{}'')::BIGINT) AND (pt.project_id = sheets.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))) ELSE TRUE END))))'),
    ('sheets', 'sheets_delete_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'DELETE', '(EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = sheets.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))', NULL::TEXT),
    ('bom_items', 'bom_items_select_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'SELECT', '(EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = bom_items.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))', NULL::TEXT),
    ('bom_items', 'bom_items_insert_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'INSERT', NULL::TEXT, '((EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = bom_items.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid()))))) AND ((part_id IS NULL) OR (EXISTS (SELECT 1 FROM (public.parts pt JOIN public.projects p ON ((p.id = pt.project_id))) WHERE ((pt.id = bom_items.part_id) AND (pt.project_id = bom_items.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))))'),
    ('bom_items', 'bom_items_update_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'UPDATE', '(EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = bom_items.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))', '((EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = bom_items.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid()))))) AND ((part_id IS NULL) OR (EXISTS (SELECT 1 FROM (public.parts pt JOIN public.projects p ON ((p.id = pt.project_id))) WHERE ((pt.id = bom_items.part_id) AND (pt.project_id = bom_items.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))))'),
    ('bom_items', 'bom_items_delete_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'DELETE', '(EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = bom_items.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid())))))', NULL::TEXT),
    ('bend_radius_presets', 'bend_radius_presets_select_global_or_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'SELECT', '((user_id IS NULL) OR (user_id = (SELECT auth.uid())))', NULL::TEXT),
    ('bend_radius_presets', 'bend_radius_presets_insert_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'INSERT', NULL::TEXT, '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))'),
    ('bend_radius_presets', 'bend_radius_presets_update_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'UPDATE', '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))', '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))'),
    ('bend_radius_presets', 'bend_radius_presets_delete_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'DELETE', '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))', NULL::TEXT),
    ('material_catalog', 'material_catalog_select_global_or_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'SELECT', '((user_id IS NULL) OR (user_id = (SELECT auth.uid())))', NULL::TEXT),
    ('material_catalog', 'material_catalog_insert_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'INSERT', NULL::TEXT, '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))'),
    ('material_catalog', 'material_catalog_update_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'UPDATE', '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))', '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))'),
    ('material_catalog', 'material_catalog_delete_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'DELETE', '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))', NULL::TEXT),
    ('part_templates', 'part_templates_select_global_or_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'SELECT', '((user_id IS NULL) OR (user_id = (SELECT auth.uid())))', NULL::TEXT),
    ('part_templates', 'part_templates_insert_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'INSERT', NULL::TEXT, '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))'),
    ('part_templates', 'part_templates_update_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'UPDATE', '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))', '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))'),
    ('part_templates', 'part_templates_delete_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'DELETE', '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))', NULL::TEXT),
    ('app_settings', 'app_settings_select_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'SELECT', '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))', NULL::TEXT),
    ('app_settings', 'app_settings_insert_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'INSERT', NULL::TEXT, '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))'),
    ('app_settings', 'app_settings_update_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'UPDATE', '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))', '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))'),
    ('app_settings', 'app_settings_delete_own', 'PERMISSIVE', ARRAY['authenticated']::name[], 'DELETE', '((user_id IS NOT NULL) AND (user_id = (SELECT auth.uid())))', NULL::TEXT)
),
actual_policies AS (
  SELECT
    p.tablename,
    p.policyname,
    p.permissive,
    p.roles,
    p.cmd,
    p.qual,
    p.with_check
  FROM pg_policies p
  WHERE p.schemaname = 'public'
    AND p.tablename IN (
      'projects',
      'parts',
      'sheets',
      'bom_items',
      'bend_radius_presets',
      'material_catalog',
      'part_templates',
      'app_settings'
    )
),
statuses AS (
  SELECT
    CASE
      WHEN ep.policyname IS NULL THEN 'INESPERADA'
      WHEN ap.policyname IS NULL THEN 'AUSENTE'
      WHEN ap.permissive IS DISTINCT FROM ep.expected_permissive
        OR ap.roles IS DISTINCT FROM ep.expected_roles
        OR ap.cmd IS DISTINCT FROM ep.expected_cmd
        OR (ap.qual IS NULL) IS DISTINCT FROM (ep.expected_qual IS NULL)
        OR n.norm_actual_qual IS DISTINCT FROM n.norm_expected_qual
        OR (ap.with_check IS NULL) IS DISTINCT FROM (ep.expected_with_check IS NULL)
        OR n.norm_actual_with_check IS DISTINCT FROM n.norm_expected_with_check
      THEN 'DIVERGENTE'
      ELSE 'OK'
    END AS status
  FROM expected_policies ep
  FULL OUTER JOIN actual_policies ap
    ON ap.tablename = ep.tablename
   AND ap.policyname = ep.policyname
  CROSS JOIN LATERAL (
    SELECT
      MAX(norm_expr) FILTER (WHERE slot = 'actual_qual') AS norm_actual_qual,
      MAX(norm_expr) FILTER (WHERE slot = 'expected_qual') AS norm_expected_qual,
      MAX(norm_expr) FILTER (WHERE slot = 'actual_with_check') AS norm_actual_with_check,
      MAX(norm_expr) FILTER (WHERE slot = 'expected_with_check') AS norm_expected_with_check
    FROM (
      SELECT
        inputs.slot,
        CASE
          WHEN inputs.raw_expr IS NULL THEN NULL
          WHEN inputs.raw_expr = '' THEN ''
          ELSE (
            SELECT btrim(
              COALESCE(
                string_agg(
                  CASE
                    WHEN tok_wrap.tok ~* '^''\{\}''\s*::\s*text\[\]$'
                      THEN '''{}'''
                    WHEN tok_wrap.tok ~* '^''((?:[^'']|'''')*)''\s*::\s*text$'
                      THEN regexp_replace(tok_wrap.tok, '^''((?:[^'']|'''')*)''\s*::\s*text$', '''\1''', 'i')
                    WHEN tok_wrap.tok ~* '^''([0-9]+)''\s*::\s*(?:bigint|numeric)$'
                      THEN regexp_replace(tok_wrap.tok, '^''([0-9]+)''\s*::\s*(?:bigint|numeric)$', '\1', 'i')
                    WHEN tok_wrap.tok LIKE '''%' OR tok_wrap.tok LIKE '"%'
                      THEN tok_wrap.tok
                    ELSE
                      regexp_replace(
                        regexp_replace(
                          regexp_replace(
                            regexp_replace(
                              regexp_replace(
                                regexp_replace(
                                  regexp_replace(
                                    lower(tok_wrap.tok),
                                    '\s+', ' ', 'g'
                                  ),
                                  '\(\s+', '(', 'g'
                                ),
                                '\s+\)', ')', 'g'
                              ),
                              '\s*,\s*', ', ', 'g'
                            ),
                            '(^|[^a-z0-9_])public\.', '\1', 'g'
                          ),
                          '\yselect\s+auth\.uid\(\)\s+as\s+uid\y', 'select auth.uid()', 'g'
                        ),
                        '\yjsonb_array_elements\(([^)]+)\)\s+as\s+(elem\(val\))', 'jsonb_array_elements(\1) \2', 'g'
                      )
                  END,
                  '' ORDER BY t.ord
                ),
                ''
              )
            )
            FROM regexp_matches(
              inputs.raw_expr,
              '(?:''(?:[^'']|'''')*''(?:\s*::\s*(?:text\[\]|text|bigint|numeric)(?![a-z0-9_\[]))?|"(?:[^"]|"")*"|[^''"]+|''|")',
              'g'
            ) WITH ORDINALITY AS t(m, ord)
            CROSS JOIN LATERAL (SELECT t.m[1] AS tok) AS tok_wrap
          )
        END AS norm_expr
      FROM (
        VALUES
          ('actual_qual', ap.qual),
          ('expected_qual', ep.expected_qual),
          ('actual_with_check', ap.with_check),
          ('expected_with_check', ep.expected_with_check)
      ) AS inputs(slot, raw_expr)
    ) AS norm_rows
  ) AS n
)
SELECT
  32 AS expected_count,
  COUNT(*) FILTER (WHERE status = 'OK') AS ok_count,
  COUNT(*) FILTER (WHERE status = 'AUSENTE') AS missing_count,
  COUNT(*) FILTER (WHERE status = 'INESPERADA') AS unexpected_count,
  COUNT(*) FILTER (WHERE status = 'DIVERGENTE') AS divergent_count,
  CASE
    WHEN COUNT(*) FILTER (WHERE status = 'OK') = 32
     AND COUNT(*) FILTER (WHERE status = 'AUSENTE') = 0
     AND COUNT(*) FILTER (WHERE status = 'INESPERADA') = 0
     AND COUNT(*) FILTER (WHERE status = 'DIVERGENTE') = 0
    THEN 'APROVADO'
    ELSE 'REPROVADO'
  END AS rls_policy_audit_verdict
FROM statuses;

-- 4. Verificar privilégios de tabela para anon, authenticated, service_role e PUBLIC
SELECT
  table_name,
  grantee,
  string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privileges
FROM information_schema.table_privileges
WHERE table_schema = 'public'
  AND table_name IN (
    'projects',
    'parts',
    'sheets',
    'bom_items',
    'bend_radius_presets',
    'material_catalog',
    'part_templates',
    'app_settings'
  )
  AND grantee IN ('PUBLIC', 'anon', 'authenticated', 'service_role')
GROUP BY table_name, grantee
ORDER BY table_name, grantee;

-- 5. Verificar privilégios de sequences para anon, authenticated e service_role
SELECT
  c.relname AS sequence_name,
  r.rolname AS role_name,
  has_sequence_privilege(r.oid, c.oid, 'USAGE') AS can_usage,
  has_sequence_privilege(r.oid, c.oid, 'SELECT') AS can_select,
  has_sequence_privilege(r.oid, c.oid, 'UPDATE') AS can_update
FROM pg_class c
CROSS JOIN pg_roles r
WHERE c.relnamespace = 'public'::regnamespace
  AND c.relkind = 'S'
  AND r.rolname IN ('anon', 'authenticated', 'service_role')
ORDER BY c.relname, r.rolname;

-- 6. Verificar índices criados nas 8 tabelas
SELECT
  tablename,
  indexname,
  indexdef
FROM pg_indexes
WHERE schemaname = 'public'
ORDER BY tablename, indexname;

-- 7. Verificar modo de segurança das funções em `public`
SELECT
  p.proname AS function_name,
  CASE WHEN p.prosecdef THEN 'SECURITY DEFINER' ELSE 'SECURITY INVOKER' END AS security_mode,
  p.proconfig AS function_config
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace
ORDER BY p.proname;

-- 8. Verificar preservação integral dos 25 registros e ausência de proprietários indevidos
SELECT 'projects' AS table_name, COUNT(*) AS total_rows, COUNT(*) FILTER (WHERE user_id IS NULL) AS null_user_rows FROM public.projects
UNION ALL
SELECT 'parts', COUNT(*), NULL::BIGINT FROM public.parts
UNION ALL
SELECT 'sheets', COUNT(*), NULL::BIGINT FROM public.sheets
UNION ALL
SELECT 'bom_items', COUNT(*), NULL::BIGINT FROM public.bom_items
UNION ALL
SELECT 'bend_radius_presets', COUNT(*), COUNT(*) FILTER (WHERE user_id IS NULL) FROM public.bend_radius_presets
UNION ALL
SELECT 'material_catalog', COUNT(*), COUNT(*) FILTER (WHERE user_id IS NULL) FROM public.material_catalog
UNION ALL
SELECT 'part_templates', COUNT(*), COUNT(*) FILTER (WHERE user_id IS NULL) FROM public.part_templates
UNION ALL
SELECT 'app_settings', COUNT(*), COUNT(*) FILTER (WHERE user_id IS NULL) FROM public.app_settings
ORDER BY table_name;

-- 9. Teste transacional reversível (ROLLBACK): bloqueio de privilégios SQL para `anon`
-- Distingue explicitamente erro de privilégio SQL (42501 + "permission denied") de erro RLS.
BEGIN;
  DO $$
  DECLARE
    v_tbl TEXT;
    v_cnt BIGINT;
    v_blocked BOOLEAN;
    v_sqlstate TEXT;
    v_errm TEXT;
  BEGIN
    IF has_schema_privilege('anon', 'public', 'USAGE') THEN
      RAISE EXCEPTION 'FALHA: anon ainda possui USAGE no schema public.';
    END IF;

    EXECUTE 'SET LOCAL ROLE anon';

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
      IF has_table_privilege('anon', format('public.%I', v_tbl), 'SELECT')
         OR has_table_privilege('anon', format('public.%I', v_tbl), 'INSERT')
         OR has_table_privilege('anon', format('public.%I', v_tbl), 'UPDATE')
         OR has_table_privilege('anon', format('public.%I', v_tbl), 'DELETE') THEN
        RAISE EXCEPTION 'FALHA: anon possui privilégio SQL indevido em public.%.', v_tbl;
      END IF;

      v_blocked := FALSE;
      BEGIN
        EXECUTE format('SELECT COUNT(*) FROM public.%I', v_tbl) INTO v_cnt;
      EXCEPTION
        WHEN insufficient_privilege THEN
          GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
          IF v_errm NOT ILIKE '%permission denied%' THEN
            RAISE EXCEPTION 'FALHA: 42501 inesperado para anon em public.% (MSG=%). Esperado permission denied.', v_tbl, v_errm;
          END IF;
          v_blocked := TRUE;
        WHEN OTHERS THEN
          GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
          RAISE EXCEPTION 'FALHA: erro inesperado para anon em public.% (SQLSTATE=%, MSG=%). Esperado 42501 permission denied.', v_tbl, v_sqlstate, v_errm;
      END;

      IF NOT v_blocked THEN
        RAISE EXCEPTION 'FALHA: SELECT como anon em public.% deveria ser bloqueado.', v_tbl;
      END IF;
    END LOOP;

    RESET ROLE;
    RAISE NOTICE 'APROVADO [Seção 9]: anon bloqueado por privilégio SQL (42501 permission denied) nas 8 tabelas.';
  END
  $$;
ROLLBACK;

-- 10. Bateria transacional reversível (ROLLBACK): isolamento multiusuário, biblioteca,
--     app_settings, integridade referencial e triggers de `sheets` / `parts`.
--     Usa exclusivamente usuários sintéticos e registros temporários criados dentro da transação.
BEGIN;
  DO $$
  DECLARE
    v_user_a UUID := gen_random_uuid();
    v_user_b UUID := gen_random_uuid();
    v_proj_a1 BIGINT;
    v_proj_a2 BIGINT;
    v_proj_b BIGINT;
    v_part_a1_1 BIGINT;
    v_part_a1_2 BIGINT;
    v_part_a2_1 BIGINT;
    v_part_b_1 BIGINT;
    v_sheet_a1_id BIGINT;
    v_preset_b BIGINT;
    v_preset_a BIGINT;
    v_material_b BIGINT;
    v_material_a BIGINT;
    v_template_b BIGINT;
    v_template_a BIGINT;
    v_count BIGINT;
    v_row_count INTEGER;
    v_part_ids JSONB;
    v_blocked BOOLEAN;
    v_sqlstate TEXT;
    v_errm TEXT;
    v_constraint TEXT;
  BEGIN
    -- 10.0. Criar duas contas sintéticas temporárias em auth.users dentro da transação
    BEGIN
      INSERT INTO auth.users (id, aud, role, email)
      VALUES
        (v_user_a, 'authenticated', 'authenticated', 'f62-verify-a-' || v_user_a || '@example.invalid'),
        (v_user_b, 'authenticated', 'authenticated', 'f62-verify-b-' || v_user_b || '@example.invalid');
    EXCEPTION
      WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        RAISE EXCEPTION 'PENDENTE [Seção 10]: não foi possível criar usuários sintéticos em auth.users nesta sessão SQL (%: %). Execute os testes multiusuário com duas contas reais após o cadastro.', v_sqlstate, v_errm;
    END;

    -- 10.1. Criar fixtures temporárias (sem tocar em nenhum dos 25 registros reais)
    INSERT INTO public.projects (user_id, code, name)
    VALUES (v_user_a, 'F62-TMP-A1', 'Projeto Temporário A1')
    RETURNING id INTO v_proj_a1;

    INSERT INTO public.projects (user_id, code, name)
    VALUES (v_user_a, 'F62-TMP-A2', 'Projeto Temporário A2')
    RETURNING id INTO v_proj_a2;

    INSERT INTO public.projects (user_id, code, name)
    VALUES (v_user_b, 'F62-TMP-B1', 'Projeto Temporário B1')
    RETURNING id INTO v_proj_b;

    INSERT INTO public.parts (project_id, part_number, name, category, parameters_json)
    VALUES (v_proj_a1, 'TMP-A1-1', 'Tubo A1-1', 'straight', '{"category":"straight","lengthMm":500}'::jsonb)
    RETURNING id INTO v_part_a1_1;

    INSERT INTO public.parts (project_id, part_number, name, category, parameters_json)
    VALUES (v_proj_a1, 'TMP-A1-2', 'Tubo A1-2', 'straight', '{"category":"straight","lengthMm":600}'::jsonb)
    RETURNING id INTO v_part_a1_2;

    INSERT INTO public.parts (project_id, part_number, name, category, parameters_json)
    VALUES (v_proj_a2, 'TMP-A2-1', 'Tubo A2-1', 'straight', '{"category":"straight","lengthMm":700}'::jsonb)
    RETURNING id INTO v_part_a2_1;

    INSERT INTO public.parts (project_id, part_number, name, category, parameters_json)
    VALUES (v_proj_b, 'TMP-B1-1', 'Tubo B1-1', 'straight', '{"category":"straight","lengthMm":800}'::jsonb)
    RETURNING id INTO v_part_b_1;

    INSERT INTO public.bend_radius_presets (user_id, name, radius_mm)
    VALUES (v_user_b, 'F62 Preset Privado B', 111)
    RETURNING id INTO v_preset_b;

    INSERT INTO public.material_catalog (user_id, code, description)
    VALUES (v_user_b, 'F62-MAT-B', 'Material Privado B')
    RETURNING id INTO v_material_b;

    INSERT INTO public.part_templates (user_id, name, category, parameters_json)
    VALUES (v_user_b, 'F62 Template Privado B', 'straight', '{"category":"straight","lengthMm":400}'::jsonb)
    RETURNING id INTO v_template_b;

    INSERT INTO public.app_settings (user_id, key, value_json)
    VALUES (v_user_b, 'app', '{"companyName":"Empresa B Temporária"}'::jsonb);

    -- Assumir sessão autenticada como Usuário A
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM set_config(
      'request.jwt.claims',
      json_build_object('sub', v_user_a::text, 'role', 'authenticated')::text,
      true
    );

    -- ------------------------------------------------------------------------
    -- TESTE A: Usuário A não vê projeto ID 1 / `user_id IS NULL` nem projetos de B
    -- ------------------------------------------------------------------------
    SELECT COUNT(*) INTO v_count FROM public.projects WHERE id = 1 OR user_id IS NULL;
    IF v_count <> 0 THEN
      RAISE EXCEPTION 'FALHA [A1]: Usuário A enxergou % projeto(s) com user_id IS NULL.', v_count;
    END IF;

    SELECT COUNT(*) INTO v_count FROM public.projects WHERE id = v_proj_b;
    IF v_count <> 0 THEN
      RAISE EXCEPTION 'FALHA [A2]: Usuário A enxergou projeto de B (id=%).', v_proj_b;
    END IF;

    UPDATE public.projects SET name = 'MUTACAO_B' WHERE id = v_proj_b;
    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    IF v_row_count <> 0 THEN
      RAISE EXCEPTION 'FALHA [A3]: Usuário A alterou projeto de B (ROW_COUNT=%).', v_row_count;
    END IF;

    DELETE FROM public.projects WHERE id = v_proj_b;
    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    IF v_row_count <> 0 THEN
      RAISE EXCEPTION 'FALHA [A4]: Usuário A excluiu projeto de B (ROW_COUNT=%).', v_row_count;
    END IF;

    -- ------------------------------------------------------------------------
    -- TESTE B: Usuário A não consegue inserir projeto com `user_id` de B ou `NULL`
    -- (Rejeição esperada: RLS 42501 "row-level security policy")
    -- ------------------------------------------------------------------------
    v_blocked := FALSE;
    BEGIN
      INSERT INTO public.projects (user_id, code, name)
      VALUES (v_user_b, 'F62-FORGED-B', 'Forjado para B');
    EXCEPTION
      WHEN insufficient_privilege THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        IF v_errm NOT ILIKE '%row-level security policy%' THEN
          RAISE EXCEPTION 'FALHA [B1]: 42501 sem menção a RLS (MSG=%).', v_errm;
        END IF;
        v_blocked := TRUE;
      WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        RAISE EXCEPTION 'FALHA [B1]: rejeição incorreta ao inserir projeto para B (SQLSTATE=%, MSG=%). Esperado 42501 RLS.', v_sqlstate, v_errm;
    END;
    IF NOT v_blocked THEN
      RAISE EXCEPTION 'FALHA [B1]: Usuário A conseguiu inserir projeto com user_id de B.';
    END IF;

    v_blocked := FALSE;
    BEGIN
      INSERT INTO public.projects (user_id, code, name)
      VALUES (NULL, 'F62-FORGED-NULL', 'Forjado NULL');
    EXCEPTION
      WHEN insufficient_privilege THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        IF v_errm NOT ILIKE '%row-level security policy%' THEN
          RAISE EXCEPTION 'FALHA [B2]: 42501 sem menção a RLS (MSG=%).', v_errm;
        END IF;
        v_blocked := TRUE;
      WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        RAISE EXCEPTION 'FALHA [B2]: rejeição incorreta ao inserir projeto NULL (SQLSTATE=%, MSG=%). Esperado 42501 RLS.', v_sqlstate, v_errm;
    END;
    IF NOT v_blocked THEN
      RAISE EXCEPTION 'FALHA [B2]: Usuário A conseguiu inserir projeto com user_id IS NULL.';
    END IF;

    -- Usuário A também não transfere projeto próprio para B nem para NULL via UPDATE
    v_blocked := FALSE;
    BEGIN
      UPDATE public.projects SET user_id = v_user_b WHERE id = v_proj_a1;
    EXCEPTION
      WHEN insufficient_privilege THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        IF v_errm NOT ILIKE '%row-level security policy%' THEN
          RAISE EXCEPTION 'FALHA [B3]: 42501 sem menção a RLS (MSG=%).', v_errm;
        END IF;
        v_blocked := TRUE;
      WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        RAISE EXCEPTION 'FALHA [B3]: rejeição incorreta ao transferir projeto (SQLSTATE=%, MSG=%). Esperado 42501 RLS.', v_sqlstate, v_errm;
    END;
    IF NOT v_blocked THEN
      RAISE EXCEPTION 'FALHA [B3]: Usuário A transferiu projeto para B.';
    END IF;

    v_blocked := FALSE;
    BEGIN
      UPDATE public.projects SET user_id = NULL WHERE id = v_proj_a1;
    EXCEPTION
      WHEN insufficient_privilege THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        IF v_errm NOT ILIKE '%row-level security policy%' THEN
          RAISE EXCEPTION 'FALHA [B4]: 42501 sem menção a RLS (MSG=%).', v_errm;
        END IF;
        v_blocked := TRUE;
      WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        RAISE EXCEPTION 'FALHA [B4]: rejeição incorreta ao limpar user_id do projeto (SQLSTATE=%, MSG=%). Esperado 42501 RLS.', v_sqlstate, v_errm;
    END;
    IF NOT v_blocked THEN
      RAISE EXCEPTION 'FALHA [B4]: Usuário A definiu user_id = NULL no projeto.';
    END IF;

    -- ------------------------------------------------------------------------
    -- TESTE C: Biblioteca híbrida (leitura global, bloqueio de escrita global, isolamento)
    -- ------------------------------------------------------------------------
    SELECT COUNT(*) INTO v_count FROM public.bend_radius_presets WHERE user_id IS NULL;
    IF v_count < 3 THEN
      RAISE EXCEPTION 'FALHA [C1]: Usuário A não visualizou os 3 presets globais (encontrou %).', v_count;
    END IF;

    -- Alteração/exclusão de globais deve afetar 0 linhas (filtradas por RLS USING)
    UPDATE public.bend_radius_presets SET notes = 'MUTACAO_INDEVIDA' WHERE user_id IS NULL;
    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    IF v_row_count <> 0 THEN
      RAISE EXCEPTION 'FALHA [C2a]: Usuário A alterou % preset(s) global(is).', v_row_count;
    END IF;

    DELETE FROM public.bend_radius_presets WHERE user_id IS NULL;
    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    IF v_row_count <> 0 THEN
      RAISE EXCEPTION 'FALHA [C2b]: Usuário A excluiu % preset(s) global(is).', v_row_count;
    END IF;

    UPDATE public.material_catalog SET default_notes = 'MUTACAO_INDEVIDA' WHERE user_id IS NULL;
    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    IF v_row_count <> 0 THEN
      RAISE EXCEPTION 'FALHA [C2c]: Usuário A alterou % material(is) global(is).', v_row_count;
    END IF;

    DELETE FROM public.material_catalog WHERE user_id IS NULL;
    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    IF v_row_count <> 0 THEN
      RAISE EXCEPTION 'FALHA [C2d]: Usuário A excluiu % material(is) global(is).', v_row_count;
    END IF;

    UPDATE public.part_templates SET description = 'MUTACAO_INDEVIDA' WHERE user_id IS NULL;
    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    IF v_row_count <> 0 THEN
      RAISE EXCEPTION 'FALHA [C2e]: Usuário A alterou % template(s) global(is).', v_row_count;
    END IF;

    DELETE FROM public.part_templates WHERE user_id IS NULL;
    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    IF v_row_count <> 0 THEN
      RAISE EXCEPTION 'FALHA [C2f]: Usuário A excluiu % template(s) global(is).', v_row_count;
    END IF;

    -- Inserção na biblioteca sem proprietário (`user_id = NULL`) deve falhar por RLS 42501
    v_blocked := FALSE;
    BEGIN
      INSERT INTO public.bend_radius_presets (user_id, name, radius_mm)
      VALUES (NULL, 'F62 Preset Global Forjado', 120);
    EXCEPTION
      WHEN insufficient_privilege THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        IF v_errm NOT ILIKE '%row-level security policy%' THEN
          RAISE EXCEPTION 'FALHA [C3a]: 42501 sem menção a RLS (MSG=%).', v_errm;
        END IF;
        v_blocked := TRUE;
      WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        RAISE EXCEPTION 'FALHA [C3a]: erro incorreto em preset NULL (SQLSTATE=%, MSG=%). Esperado 42501 RLS.', v_sqlstate, v_errm;
    END;
    IF NOT v_blocked THEN
      RAISE EXCEPTION 'FALHA [C3a]: Usuário A inseriu preset global.';
    END IF;

    v_blocked := FALSE;
    BEGIN
      INSERT INTO public.material_catalog (user_id, code, description)
      VALUES (NULL, 'F62-MAT-GLOBAL-FORGED', 'Material Global Forjado');
    EXCEPTION
      WHEN insufficient_privilege THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        IF v_errm NOT ILIKE '%row-level security policy%' THEN
          RAISE EXCEPTION 'FALHA [C3b]: 42501 sem menção a RLS (MSG=%).', v_errm;
        END IF;
        v_blocked := TRUE;
      WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        RAISE EXCEPTION 'FALHA [C3b]: erro incorreto em material NULL (SQLSTATE=%, MSG=%). Esperado 42501 RLS.', v_sqlstate, v_errm;
    END;
    IF NOT v_blocked THEN
      RAISE EXCEPTION 'FALHA [C3b]: Usuário A inseriu material global.';
    END IF;

    v_blocked := FALSE;
    BEGIN
      INSERT INTO public.part_templates (user_id, name, category, parameters_json)
      VALUES (NULL, 'F62 Template Global Forjado', 'straight', '{"category":"straight","lengthMm":500}'::jsonb);
    EXCEPTION
      WHEN insufficient_privilege THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        IF v_errm NOT ILIKE '%row-level security policy%' THEN
          RAISE EXCEPTION 'FALHA [C3c]: 42501 sem menção a RLS (MSG=%).', v_errm;
        END IF;
        v_blocked := TRUE;
      WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        RAISE EXCEPTION 'FALHA [C3c]: erro incorreto em template NULL (SQLSTATE=%, MSG=%). Esperado 42501 RLS.', v_sqlstate, v_errm;
    END;
    IF NOT v_blocked THEN
      RAISE EXCEPTION 'FALHA [C3c]: Usuário A inseriu template global.';
    END IF;

    -- Usuário A não acessa nem altera biblioteca particular de B, mas gerencia a sua (inclusive nome homônimo)
    SELECT COUNT(*) INTO v_count FROM public.bend_radius_presets WHERE id = v_preset_b;
    IF v_count <> 0 THEN
      RAISE EXCEPTION 'FALHA [C4a]: Usuário A enxergou preset particular de B.';
    END IF;

    SELECT COUNT(*) INTO v_count FROM public.material_catalog WHERE id = v_material_b;
    IF v_count <> 0 THEN
      RAISE EXCEPTION 'FALHA [C4b]: Usuário A enxergou material particular de B.';
    END IF;

    SELECT COUNT(*) INTO v_count FROM public.part_templates WHERE id = v_template_b;
    IF v_count <> 0 THEN
      RAISE EXCEPTION 'FALHA [C4c]: Usuário A enxergou template particular de B.';
    END IF;

    INSERT INTO public.bend_radius_presets (user_id, name, radius_mm)
    VALUES (v_user_a, 'F62 Preset Privado B', 125)
    RETURNING id INTO v_preset_a;

    INSERT INTO public.material_catalog (user_id, code, description)
    VALUES (v_user_a, 'F62-MAT-B', 'Material Privado de A homônimo')
    RETURNING id INTO v_material_a;

    INSERT INTO public.part_templates (user_id, name, category, parameters_json)
    VALUES (v_user_a, 'F62 Template Privado B', 'straight', '{"category":"straight","lengthMm":450}'::jsonb)
    RETURNING id INTO v_template_a;

    DELETE FROM public.bend_radius_presets WHERE id = v_preset_a;
    DELETE FROM public.material_catalog WHERE id = v_material_a;
    DELETE FROM public.part_templates WHERE id = v_template_a;

    -- ------------------------------------------------------------------------
    -- TESTE D: `app_settings` pessoal (não lê/edita legado nem de B; suporta múltiplos `key='app'`)
    -- ------------------------------------------------------------------------
    SELECT COUNT(*) INTO v_count FROM public.app_settings;
    IF v_count <> 0 THEN
      RAISE EXCEPTION 'FALHA [D1]: Usuário A enxergou % registro(s) de app_settings sem possuir configuração própria.', v_count;
    END IF;

    UPDATE public.app_settings SET value_json = '{"companyName":"Hacked"}'::jsonb WHERE key = 'app';
    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    IF v_row_count <> 0 THEN
      RAISE EXCEPTION 'FALHA [D2a]: Usuário A alterou % registro(s) alheio/legado em app_settings.', v_row_count;
    END IF;

    DELETE FROM public.app_settings WHERE user_id = v_user_b OR user_id IS NULL;
    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    IF v_row_count <> 0 THEN
      RAISE EXCEPTION 'FALHA [D2b]: Usuário A excluiu % registro(s) alheio/legado em app_settings.', v_row_count;
    END IF;

    v_blocked := FALSE;
    BEGIN
      INSERT INTO public.app_settings (user_id, key, value_json)
      VALUES (v_user_b, 'app', '{"companyName":"Forjado B"}'::jsonb);
    EXCEPTION
      WHEN insufficient_privilege THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        IF v_errm NOT ILIKE '%row-level security policy%' THEN
          RAISE EXCEPTION 'FALHA [D3]: 42501 sem menção a RLS (MSG=%).', v_errm;
        END IF;
        v_blocked := TRUE;
      WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        RAISE EXCEPTION 'FALHA [D3]: erro incorreto ao inserir app_settings para B (SQLSTATE=%, MSG=%). Esperado 42501 RLS.', v_sqlstate, v_errm;
    END;
    IF NOT v_blocked THEN
      RAISE EXCEPTION 'FALHA [D3]: Usuário A inseriu app_settings para B.';
    END IF;

    INSERT INTO public.app_settings (user_id, key, value_json)
    VALUES (v_user_a, 'app', '{"companyName":"Empresa A"}'::jsonb)
    ON CONFLICT (user_id, key) DO UPDATE SET value_json = EXCLUDED.value_json;

    SELECT COUNT(*) INTO v_count FROM public.app_settings WHERE key = 'app';
    IF v_count <> 1 THEN
      RAISE EXCEPTION 'FALHA [D4]: Usuário A deveria enxergar exatamente 1 configuração própria, encontrou %.', v_count;
    END IF;

    -- ------------------------------------------------------------------------
    -- TESTE E: Integridade referencial em `bom_items` (mesmo projeto vs outro projeto)
    -- ------------------------------------------------------------------------
    -- E1. Usuário A tentando vincular peça de B ao projeto A1 -> bloqueado por RLS WITH CHECK (42501)
    v_blocked := FALSE;
    BEGIN
      INSERT INTO public.bom_items (project_id, part_id, code, description, quantity, unit)
      VALUES (v_proj_a1, v_part_b_1, 'F62-BOM-ERR1', 'Vínculo indevido B', 1, 'UN');
    EXCEPTION
      WHEN insufficient_privilege THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        IF v_errm NOT ILIKE '%row-level security policy%' THEN
          RAISE EXCEPTION 'FALHA [E1]: 42501 sem menção a RLS (MSG=%).', v_errm;
        END IF;
        v_blocked := TRUE;
      WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        RAISE EXCEPTION 'FALHA [E1]: erro incorreto em bom_items com peça de B (SQLSTATE=%, MSG=%). Esperado 42501 RLS.', v_sqlstate, v_errm;
    END;
    IF NOT v_blocked THEN
      RAISE EXCEPTION 'FALHA [E1]: Usuário A associou peça de B em bom_items.';
    END IF;

    -- E2. Usuário A tentando vincular peça de A2 ao projeto A1 -> bloqueado por RLS WITH CHECK (42501)
    v_blocked := FALSE;
    BEGIN
      INSERT INTO public.bom_items (project_id, part_id, code, description, quantity, unit)
      VALUES (v_proj_a1, v_part_a2_1, 'F62-BOM-ERR2', 'Vínculo outro projeto', 1, 'UN');
    EXCEPTION
      WHEN insufficient_privilege THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        IF v_errm NOT ILIKE '%row-level security policy%' THEN
          RAISE EXCEPTION 'FALHA [E2]: 42501 sem menção a RLS (MSG=%).', v_errm;
        END IF;
        v_blocked := TRUE;
      WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        RAISE EXCEPTION 'FALHA [E2]: erro incorreto em bom_items com peça de A2 (SQLSTATE=%, MSG=%). Esperado 42501 RLS.', v_sqlstate, v_errm;
    END;
    IF NOT v_blocked THEN
      RAISE EXCEPTION 'FALHA [E2]: Usuário A associou peça de A2 em bom_items de A1.';
    END IF;

    -- E3. Sob `service_role` (BYPASSRLS), a FK composta `fk_bom_items_same_project_part` ainda bloqueia (23503)
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);
    EXECUTE 'SET LOCAL ROLE service_role';
    v_blocked := FALSE;
    BEGIN
      INSERT INTO public.bom_items (project_id, part_id, code, description, quantity, unit)
      VALUES (v_proj_a1, v_part_b_1, 'F62-BOM-ERR-FK', 'Vínculo cross-project service_role', 1, 'UN');
    EXCEPTION
      WHEN foreign_key_violation THEN
        GET STACKED DIAGNOSTICS
          v_sqlstate = RETURNED_SQLSTATE,
          v_errm = MESSAGE_TEXT,
          v_constraint = CONSTRAINT_NAME;
        IF v_constraint <> 'fk_bom_items_same_project_part' THEN
          RAISE EXCEPTION 'FALHA [E3]: 23503 em constraint inesperada (CONSTRAINT=% MSG=%). Esperado fk_bom_items_same_project_part.', v_constraint, v_errm;
        END IF;
        v_blocked := TRUE;
      WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        RAISE EXCEPTION 'FALHA [E3]: esperado 23503 fk_bom_items_same_project_part, obtido SQLSTATE=% MSG=%.', v_sqlstate, v_errm;
    END;
    IF NOT v_blocked THEN
      RAISE EXCEPTION 'FALHA [E3]: service_role conseguiu violar fk_bom_items_same_project_part.';
    END IF;

    -- Voltar para Usuário A (`authenticated`) e inserir BOM válido no projeto A1
    RESET ROLE;
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM set_config(
      'request.jwt.claims',
      json_build_object('sub', v_user_a::text, 'role', 'authenticated')::text,
      true
    );

    INSERT INTO public.bom_items (project_id, part_id, code, description, quantity, unit)
    VALUES (v_proj_a1, v_part_a1_1, 'F62-BOM-OK', 'Vínculo válido A1', 2, 'UN');

    -- ------------------------------------------------------------------------
    -- TESTE F: Triggers de integridade em `sheets` e `parts`
    -- ------------------------------------------------------------------------
    -- F1. Inserir prancha com peças pertencentes ao mesmo projeto A1 -> sucesso
    INSERT INTO public.sheets (project_id, name, part_ids_json, title_block_json)
    VALUES (
      v_proj_a1,
      'Prancha Temporária A1',
      jsonb_build_array(v_part_a1_1, v_part_a1_2),
      '{"project":"F62-TMP-A1"}'::jsonb
    )
    RETURNING id INTO v_sheet_a1_id;

    -- F2a. Tentar inserir prancha em A1 com peça de outro projeto do mesmo usuário (A2)
    -- Rejeição esperada do trigger `validate_sheet_part_ids()`: SQLSTATE 23503
    v_blocked := FALSE;
    BEGIN
      INSERT INTO public.sheets (project_id, name, part_ids_json, title_block_json)
      VALUES (
        v_proj_a1,
        'Prancha Inválida A2',
        jsonb_build_array(v_part_a2_1),
        '{"project":"F62-TMP-A1"}'::jsonb
      );
    EXCEPTION
      WHEN foreign_key_violation THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        IF v_errm NOT LIKE 'Prancha referencia peça inexistente ou pertencente a outro projeto%' THEN
          RAISE EXCEPTION 'FALHA [F2a]: 23503 de origem inesperada (MSG=%). Esperado trigger validate_sheet_part_ids.', v_errm;
        END IF;
        v_blocked := TRUE;
      WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        RAISE EXCEPTION 'FALHA [F2a]: erro incorreto em trigger de prancha (SQLSTATE=%, MSG=%). Esperado 23503 do trigger.', v_sqlstate, v_errm;
    END;
    IF NOT v_blocked THEN
      RAISE EXCEPTION 'FALHA [F2a]: inseriu prancha em A1 com peça de A2.';
    END IF;

    -- F2b. Tentar inserir prancha em A1 com peça de outro usuário (B) -> SQLSTATE 23503 do trigger
    v_blocked := FALSE;
    BEGIN
      INSERT INTO public.sheets (project_id, name, part_ids_json, title_block_json)
      VALUES (
        v_proj_a1,
        'Prancha Inválida B',
        jsonb_build_array(v_part_b_1),
        '{"project":"F62-TMP-A1"}'::jsonb
      );
    EXCEPTION
      WHEN foreign_key_violation THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        IF v_errm NOT LIKE 'Prancha referencia peça inexistente ou pertencente a outro projeto%' THEN
          RAISE EXCEPTION 'FALHA [F2b]: 23503 de origem inesperada (MSG=%). Esperado trigger validate_sheet_part_ids.', v_errm;
        END IF;
        v_blocked := TRUE;
      WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        RAISE EXCEPTION 'FALHA [F2b]: erro incorreto em trigger de prancha (SQLSTATE=%, MSG=%). Esperado 23503 do trigger.', v_sqlstate, v_errm;
    END;
    IF NOT v_blocked THEN
      RAISE EXCEPTION 'FALHA [F2b]: inseriu prancha em A1 com peça de B.';
    END IF;

    -- F2c. Tentar inserir prancha em A1 com peça de B sob `service_role` (BYPASSRLS):
    -- comprova que o trigger ainda bloqueia mesmo sem RLS ativo.
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);
    EXECUTE 'SET LOCAL ROLE service_role';
    v_blocked := FALSE;
    BEGIN
      INSERT INTO public.sheets (project_id, name, part_ids_json, title_block_json)
      VALUES (
        v_proj_a1,
        'Prancha Inválida service_role',
        jsonb_build_array(v_part_b_1),
        '{"project":"F62-TMP-A1"}'::jsonb
      );
    EXCEPTION
      WHEN foreign_key_violation THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        IF v_errm NOT LIKE 'Prancha referencia peça inexistente ou pertencente a outro projeto%' THEN
          RAISE EXCEPTION 'FALHA [F2c]: 23503 inesperado sob service_role (MSG=%). Esperado trigger validate_sheet_part_ids.', v_errm;
        END IF;
        v_blocked := TRUE;
      WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        RAISE EXCEPTION 'FALHA [F2c]: erro incorreto sob service_role (SQLSTATE=%, MSG=%). Esperado 23503 do trigger.', v_sqlstate, v_errm;
    END;
    IF NOT v_blocked THEN
      RAISE EXCEPTION 'FALHA [F2c]: service_role inseriu prancha com peça de outro projeto.';
    END IF;

    -- Voltar para Usuário A (`authenticated`)
    RESET ROLE;
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM set_config(
      'request.jwt.claims',
      json_build_object('sub', v_user_a::text, 'role', 'authenticated')::text,
      true
    );

    -- F2d. Tentar inserir prancha vazia no projeto de B -> bloqueado por RLS WITH CHECK (42501)
    v_blocked := FALSE;
    BEGIN
      INSERT INTO public.sheets (project_id, name, part_ids_json, title_block_json)
      VALUES (v_proj_b, 'Prancha Forjada em B', '[]'::jsonb, '{"project":"F62-TMP-B1"}'::jsonb);
    EXCEPTION
      WHEN insufficient_privilege THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        IF v_errm NOT ILIKE '%row-level security policy%' THEN
          RAISE EXCEPTION 'FALHA [F2d]: 42501 sem menção a RLS (MSG=%).', v_errm;
        END IF;
        v_blocked := TRUE;
      WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_errm = MESSAGE_TEXT;
        RAISE EXCEPTION 'FALHA [F2d]: erro incorreto ao inserir prancha em B (SQLSTATE=%, MSG=%). Esperado 42501 RLS.', v_sqlstate, v_errm;
    END;
    IF NOT v_blocked THEN
      RAISE EXCEPTION 'FALHA [F2d]: Usuário A inseriu prancha em projeto de B.';
    END IF;

    -- F3. Excluir peça individual `v_part_a1_2` e verificar limpeza em `sheets.part_ids_json`
    DELETE FROM public.parts WHERE id = v_part_a1_2;
    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    IF v_row_count <> 1 THEN
      RAISE EXCEPTION 'FALHA [F3a]: exclusão da peça temporária retornou ROW_COUNT=%.', v_row_count;
    END IF;

    SELECT part_ids_json INTO v_part_ids FROM public.sheets WHERE id = v_sheet_a1_id;
    IF v_part_ids IS DISTINCT FROM jsonb_build_array(v_part_a1_1) THEN
      RAISE EXCEPTION 'FALHA [F3b]: trigger cleanup_deleted_part_from_sheets não limpou part_ids_json (atual=%, esperado=%).', v_part_ids, jsonb_build_array(v_part_a1_1);
    END IF;

    -- Confirmar que edição posterior da prancha continua passando pelo RLS WITH CHECK
    UPDATE public.sheets SET name = 'Prancha Editada Pós-Limpeza' WHERE id = v_sheet_a1_id;
    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    IF v_row_count <> 1 THEN
      RAISE EXCEPTION 'FALHA [F3c]: edição da prancha após exclusão de peça falhou (ROW_COUNT=%).', v_row_count;
    END IF;

    -- F4. Simular exclusão do projeto temporário A1 (`v_proj_a1`) com peças, prancha e BOM (ON DELETE CASCADE)
    -- Comprova que `cleanup_deleted_part_from_sheets()` não interfere na exclusão em cascata.
    DELETE FROM public.projects WHERE id = v_proj_a1;
    GET DIAGNOSTICS v_row_count = ROW_COUNT;
    IF v_row_count <> 1 THEN
      RAISE EXCEPTION 'FALHA [F4a]: exclusão em cascata do projeto A1 falhou (ROW_COUNT=%).', v_row_count;
    END IF;

    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);

    SELECT COUNT(*) INTO v_count FROM public.parts WHERE project_id = v_proj_a1;
    IF v_count <> 0 THEN
      RAISE EXCEPTION 'FALHA [F4b]: restaram % peça(s) após DELETE CASCADE do projeto A1.', v_count;
    END IF;

    SELECT COUNT(*) INTO v_count FROM public.sheets WHERE project_id = v_proj_a1;
    IF v_count <> 0 THEN
      RAISE EXCEPTION 'FALHA [F4c]: restaram % prancha(s) após DELETE CASCADE do projeto A1.', v_count;
    END IF;

    SELECT COUNT(*) INTO v_count FROM public.bom_items WHERE project_id = v_proj_a1;
    IF v_count <> 0 THEN
      RAISE EXCEPTION 'FALHA [F4d]: restaram % item(ns) de BOM após DELETE CASCADE do projeto A1.', v_count;
    END IF;

    RAISE NOTICE 'APROVADO [Seção 10]: Todos os testes de isolamento multiusuário, biblioteca, app_settings, integridade referencial e triggers passaram e serão revertidos via ROLLBACK.';
  END
  $$;
ROLLBACK;
