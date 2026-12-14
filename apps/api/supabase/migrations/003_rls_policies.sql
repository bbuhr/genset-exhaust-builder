-- 003_rls_policies.sql
-- Habilita Row Level Security (RLS) restritivo por padrão e define permissões SQL explícitas.
--
-- IMPORTANTE:
-- 1. Esta aplicação ainda não possui autenticação de usuários (adiada para fase posterior).
-- 2. Nenhuma política permissiva é concedida aos papéis `anon` ou `authenticated`, e todos os
--    privilégios de tabela/sequência desses papéis são revogados explicitamente.
-- 3. Quando a opção "Grant API access to new tables automatically" é desativada na criação do
--    projeto Supabase, o papel `service_role` também precisa de GRANT explícito no schema, nas
--    tabelas e nas sequências IDENTITY para executar SELECT, INSERT, UPDATE e DELETE via PostgREST.

ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.parts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sheets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bom_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bend_radius_presets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.material_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.part_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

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

REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;

GRANT USAGE ON SCHEMA public TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.projects,
  public.parts,
  public.sheets,
  public.bom_items,
  public.bend_radius_presets,
  public.material_catalog,
  public.part_templates,
  public.app_settings
TO service_role;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;
