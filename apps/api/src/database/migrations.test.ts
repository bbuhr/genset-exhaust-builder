import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const MIGRATIONS_DIR = path.resolve(import.meta.dirname, '../../supabase/migrations');
const VERIFICATION_DIR = path.resolve(import.meta.dirname, '../../supabase/verification');

function readSqlRaw(dir: string, filename: string): string {
  return fs.readFileSync(path.join(dir, filename), 'utf8');
}

function readSqlWithoutComments(dir: string, filename: string): string {
  return readSqlRaw(dir, filename).replace(/--.*$/gm, '');
}

const EXPECTED_POLICY_NAMES = [
  'projects_select_own',
  'projects_insert_own',
  'projects_update_own',
  'projects_delete_own',
  'parts_select_own',
  'parts_insert_own',
  'parts_update_own',
  'parts_delete_own',
  'sheets_select_own',
  'sheets_insert_own',
  'sheets_update_own',
  'sheets_delete_own',
  'bom_items_select_own',
  'bom_items_insert_own',
  'bom_items_update_own',
  'bom_items_delete_own',
  'bend_radius_presets_select_global_or_own',
  'bend_radius_presets_insert_own',
  'bend_radius_presets_update_own',
  'bend_radius_presets_delete_own',
  'material_catalog_select_global_or_own',
  'material_catalog_insert_own',
  'material_catalog_update_own',
  'material_catalog_delete_own',
  'part_templates_select_global_or_own',
  'part_templates_insert_own',
  'part_templates_update_own',
  'part_templates_delete_own',
  'app_settings_select_own',
  'app_settings_insert_own',
  'app_settings_update_own',
  'app_settings_delete_own',
] as const;

interface PolicyDef {
  tablename: string;
  policyname: string;
  permissive: string;
  roles: string[];
  cmd: string;
  qual: string | null;
  withCheck: string | null;
}

/**
 * Espelha exatamente a normalização baseada em tokens SQL das Seções 3b e 3c de
 * `005_verify_rls_and_structure.sql`:
 * - Tokeniza literais string (`'...'`, com sufixo opcional de cast literal comprovado),
 *   identificadores entre aspas duplas (`"..."`) e trechos SQL não cotados.
 * - Preserva integralmente conteúdo e capitalização de literais string (ex.: `'ADMIN'` != `'admin'`,
 *   `'public.projects'` permanece `'public.projects'`) e identificadores cotados (`"..."`).
 * - Preserva integralmente todos os parênteses, agrupamentos, operadores, ordem lógica e casts de expressão.
 * - Preserva `NULL` distinto de string vazia (`''`).
 * - Normaliza somente em tokens não cotados: caixa (`toLowerCase`), espaçamento irrelevante,
 *   qualificação do schema padrão `public.` e aliases implícitos do `pg_get_expr()`.
 */
function normalizePolicyExpression(expr: string | null): string | null {
  if (expr === null) {
    return null;
  }
  if (expr === '') {
    return '';
  }

  const tokenRegex =
    /'(?:[^']|'')*'(?:\s*::\s*(?:text\[\]|text|bigint|numeric)(?![a-z0-9_\[]))?|"(?:[^"]|"")*"|[^'"]+|'|"/gi;
  const tokens = expr.match(tokenRegex);
  if (!tokens) {
    return '';
  }

  const expr1 = tokens
    .map((tok) => {
      if (/^'\{\}'\s*::\s*text\[\]$/i.test(tok)) {
        return "'{}'";
      }
      const textLitMatch = tok.match(/^'((?:[^']|'')*)'\s*::\s*text$/i);
      if (textLitMatch) {
        return `'${textLitMatch[1]}'`;
      }
      const numLitMatch = tok.match(/^'([0-9]+)'\s*::\s*(?:bigint|numeric)$/i);
      if (numLitMatch) {
        return numLitMatch[1];
      }
      if (tok.startsWith("'") || tok.startsWith('"')) {
        return tok;
      }

      let unquoted = tok.toLowerCase();
      unquoted = unquoted.replace(/\s+/g, ' ');
      unquoted = unquoted.replace(/\(\s+/g, '(');
      unquoted = unquoted.replace(/\s+\)/g, ')');
      unquoted = unquoted.replace(/\s*,\s*/g, ', ');
      unquoted = unquoted.replace(/(^|[^a-z0-9_])public\./g, '$1');
      unquoted = unquoted.replace(/\bselect\s+auth\.uid\(\)\s+as\s+uid\b/g, 'select auth.uid()');
      unquoted = unquoted.replace(
        /\bjsonb_array_elements\(([^)]+)\)\s+as\s+(elem\(val\))/g,
        'jsonb_array_elements($1) $2',
      );
      return unquoted;
    })
    .join('');

  const pass2Regex = /'(?:[^']|'')*'|"(?:[^"]|"")*"|[^'"]+|'|"/g;
  const pass2Tokens = expr1.match(pass2Regex);
  if (!pass2Tokens) {
    return '';
  }

  const normalized = pass2Tokens
    .map((tok) => {
      if (tok.startsWith("'") || tok.startsWith('"')) {
        return tok;
      }
      return tok.replace(
        /(^|[^a-z0-9_)])\(([0-9]+)\)\s*::\s*(?:bigint|numeric)(?![a-z0-9_\[.])/g,
        '$1$2',
      );
    })
    .join('');

  return normalized.trim();
}

function arePolicyExpressionsEquivalent(
  actual: string | null,
  expected: string | null,
): boolean {
  if ((actual === null) !== (expected === null)) {
    return false;
  }
  return normalizePolicyExpression(actual) === normalizePolicyExpression(expected);
}

type AuditStatus =
  | 'OK'
  | 'AUSENTE'
  | 'INESPERADA_PREEXISTENTE'
  | 'INESPERADA_ACESSO_ANON_OU_PUBLIC'
  | 'DEFINICAO_DIVERGENTE';

interface PolicyAuditRow {
  tablename: string;
  policyname: string;
  auditStatus: AuditStatus;
  divergentFields: string | null;
}

function auditRlsPolicies(
  expected: PolicyDef[],
  actual: PolicyDef[],
): {
  rows: PolicyAuditRow[];
  okCount: number;
  missingCount: number;
  unexpectedCount: number;
  divergentCount: number;
  verdict: 'APROVADO' | 'REPROVADO';
} {
  const mapKey = (p: Pick<PolicyDef, 'tablename' | 'policyname'>) =>
    `${p.tablename}.${p.policyname}`;
  const expectedMap = new Map(expected.map((p) => [mapKey(p), p]));
  const actualMap = new Map(actual.map((p) => [mapKey(p), p]));
  const allKeys = new Set([...expectedMap.keys(), ...actualMap.keys()]);

  const rows: PolicyAuditRow[] = [];
  for (const key of allKeys) {
    const ep = expectedMap.get(key);
    const ap = actualMap.get(key);

    if (!ep && ap) {
      const grantsAnonOrPublic = ap.roles.some((r) => r === 'public' || r === 'anon');
      rows.push({
        tablename: ap.tablename,
        policyname: ap.policyname,
        auditStatus: grantsAnonOrPublic
          ? 'INESPERADA_ACESSO_ANON_OU_PUBLIC'
          : 'INESPERADA_PREEXISTENTE',
        divergentFields: null,
      });
      continue;
    }

    if (ep && !ap) {
      rows.push({
        tablename: ep.tablename,
        policyname: ep.policyname,
        auditStatus: 'AUSENTE',
        divergentFields: null,
      });
      continue;
    }

    if (ep && ap) {
      const diffs: string[] = [];
      if (ap.permissive !== ep.permissive) diffs.push('permissive');
      if (
        ap.roles.length !== ep.roles.length ||
        ap.roles.some((role, idx) => role !== ep.roles[idx])
      ) {
        diffs.push('roles');
      }
      if (ap.cmd !== ep.cmd) diffs.push('cmd');
      if (!arePolicyExpressionsEquivalent(ap.qual, ep.qual)) diffs.push('qual');
      if (!arePolicyExpressionsEquivalent(ap.withCheck, ep.withCheck)) diffs.push('with_check');

      rows.push({
        tablename: ep.tablename,
        policyname: ep.policyname,
        auditStatus: diffs.length > 0 ? 'DEFINICAO_DIVERGENTE' : 'OK',
        divergentFields: diffs.length > 0 ? diffs.join(', ') : null,
      });
    }
  }

  const okCount = rows.filter((r) => r.auditStatus === 'OK').length;
  const missingCount = rows.filter((r) => r.auditStatus === 'AUSENTE').length;
  const unexpectedCount = rows.filter(
    (r) =>
      r.auditStatus === 'INESPERADA_PREEXISTENTE' ||
      r.auditStatus === 'INESPERADA_ACESSO_ANON_OU_PUBLIC',
  ).length;
  const divergentCount = rows.filter((r) => r.auditStatus === 'DEFINICAO_DIVERGENTE').length;

  return {
    rows,
    okCount,
    missingCount,
    unexpectedCount,
    divergentCount,
    verdict:
      okCount === 32 && missingCount === 0 && unexpectedCount === 0 && divergentCount === 0
        ? 'APROVADO'
        : 'REPROVADO',
  };
}

function unquoteSqlLiteral(token: string): string | null {
  const trimmed = token.trim();
  if (/^NULL::TEXT$/i.test(trimmed) || /^NULL$/i.test(trimmed)) {
    return null;
  }
  assert.match(trimmed, /^'[\s\S]*'$/, `Literal SQL inesperado: ${trimmed}`);
  return trimmed.slice(1, -1).replace(/''/g, "'");
}

function splitTopLevelSqlArgs(tupleText: string): string[] {
  const args: string[] = [];
  let current = '';
  let inString = false;
  let parenDepth = 0;
  let bracketDepth = 0;

  for (let i = 0; i < tupleText.length; i += 1) {
    const ch = tupleText[i];
    if (inString) {
      current += ch;
      if (ch === "'" && tupleText[i + 1] === "'") {
        current += "'";
        i += 1;
      } else if (ch === "'") {
        inString = false;
      }
      continue;
    }

    if (ch === "'") {
      inString = true;
      current += ch;
    } else if (ch === '(') {
      parenDepth += 1;
      current += ch;
    } else if (ch === ')') {
      parenDepth -= 1;
      current += ch;
    } else if (ch === '[') {
      bracketDepth += 1;
      current += ch;
    } else if (ch === ']') {
      bracketDepth -= 1;
      current += ch;
    } else if (ch === ',' && parenDepth === 0 && bracketDepth === 0) {
      args.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }

  if (current.trim().length > 0) {
    args.push(current.trim());
  }
  return args;
}

function extractExpectedPoliciesFromSection(sectionSql: string): PolicyDef[] {
  const valuesMatch = sectionSql.match(/VALUES([\s\S]*?)\),\s*actual_policies\s+AS/i);
  assert.ok(valuesMatch, 'Bloco VALUES de expected_policies não encontrado');
  const block = valuesMatch[1];

  const tuples: string[] = [];
  let inString = false;
  let depth = 0;
  let start = -1;

  for (let i = 0; i < block.length; i += 1) {
    const ch = block[i];
    if (inString) {
      if (ch === "'" && block[i + 1] === "'") {
        i += 1;
      } else if (ch === "'") {
        inString = false;
      }
      continue;
    }

    if (ch === "'") {
      inString = true;
    } else if (ch === '(') {
      if (depth === 0) start = i + 1;
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        tuples.push(block.slice(start, i));
        start = -1;
      }
    }
  }

  return tuples.map((tuple) => {
    const cols = splitTopLevelSqlArgs(tuple);
    assert.equal(cols.length, 7, `Tupla com número inesperado de colunas: ${tuple}`);
    const rolesMatch = cols[3].match(/ARRAY\[(.*?)\]::name\[\]/i);
    assert.ok(rolesMatch, `Formato de roles inesperado: ${cols[3]}`);
    const roles = splitTopLevelSqlArgs(rolesMatch[1]).map((r) => {
      const val = unquoteSqlLiteral(r);
      assert.ok(val !== null);
      return val;
    });

    return {
      tablename: unquoteSqlLiteral(cols[0])!,
      policyname: unquoteSqlLiteral(cols[1])!,
      permissive: unquoteSqlLiteral(cols[2])!,
      roles,
      cmd: unquoteSqlLiteral(cols[4])!,
      qual: unquoteSqlLiteral(cols[5]),
      withCheck: unquoteSqlLiteral(cols[6]),
    };
  });
}

function extractSectionBlock(rawSql: string, startMarker: string, endMarker: string): string {
  const startIdx = rawSql.indexOf(startMarker);
  assert.ok(startIdx >= 0, `Marcador inicial ausente: ${startMarker}`);
  const endIdx = rawSql.indexOf(endMarker, startIdx);
  assert.ok(endIdx > startIdx, `Marcador final ausente: ${endMarker}`);
  return rawSql.slice(startIdx, endIdx).replace(/--.*$/gm, '');
}

test('005_user_ownership_and_rls.sql define BEGIN/COMMIT e preserva dados existentes sem operações destrutivas', () => {
  const sql = readSqlWithoutComments(MIGRATIONS_DIR, '005_user_ownership_and_rls.sql');

  assert.match(sql, /^\s*\bBEGIN;/m);
  assert.match(sql, /\bCOMMIT;\s*$/m);

  assert.doesNotMatch(sql, /\bTRUNCATE\b/i);
  assert.doesNotMatch(sql, /\bDROP\s+TABLE\b/i);
  assert.doesNotMatch(sql, /\bDELETE\s+FROM\b/i);
  assert.doesNotMatch(sql, /\bFORCE\s+ROW\s+LEVEL\s+SECURITY\b/i);
  assert.doesNotMatch(sql, /CREATE\s+UNIQUE\s+INDEX[\s\S]*?COALESCE/i);
});

test('005_user_ownership_and_rls.sql documenta corretamente BYPASSRLS do service_role em validate_sheet_part_ids()', () => {
  const rawSql = readSqlRaw(MIGRATIONS_DIR, '005_user_ownership_and_rls.sql');

  assert.match(rawSql, /BYPASSRLS[\s\S]*?NÃO\s+filtra\s+a\s+consulta\s+em\s+`public\.parts`/i);
  assert.match(rawSql, /validate_sheet_part_ids\(\)[\s\S]*?SECURITY\s+INVOKER/i);
  assert.match(rawSql, /pt\.id\s*=\s*v_part_id[\s\S]*?pt\.project_id\s*=\s*NEW\.project_id/i);
});

test('005_user_ownership_and_rls.sql adiciona user_id referenciando auth.users(id) nas 5 tabelas previstas', () => {
  const sql = readSqlWithoutComments(MIGRATIONS_DIR, '005_user_ownership_and_rls.sql');
  const tablesWithUserId = [
    'projects',
    'bend_radius_presets',
    'material_catalog',
    'part_templates',
    'app_settings',
  ];

  for (const tbl of tablesWithUserId) {
    const pattern = new RegExp(
      `ALTER\\s+TABLE\\s+public\\.${tbl}[\\s\\S]*?ADD\\s+COLUMN\\s+IF\\s+NOT\\s+EXISTS\\s+user_id\\s+UUID\\s+REFERENCES\\s+auth\\.users\\(id\\)`,
      'i',
    );
    assert.match(sql, pattern, `Faltando user_id em public.${tbl}`);
  }
});

test('005_user_ownership_and_rls.sql implementa integridade referencial extra em bom_items e sheets', () => {
  const sql = readSqlWithoutComments(MIGRATIONS_DIR, '005_user_ownership_and_rls.sql');

  assert.match(sql, /ADD\s+CONSTRAINT\s+uq_parts_project_id_id\s+UNIQUE\s*\(project_id,\s*id\)/i);
  assert.match(
    sql,
    /ADD\s+CONSTRAINT\s+fk_bom_items_same_project_part[\s\S]*?FOREIGN\s+KEY\s*\(project_id,\s*part_id\)[\s\S]*?REFERENCES\s+public\.parts\s*\(project_id,\s*id\)[\s\S]*?ON\s+DELETE\s+SET\s+NULL\s*\(part_id\)/i,
  );

  assert.match(
    sql,
    /ADD\s+CONSTRAINT\s+chk_sheets_part_ids_array[\s\S]*?jsonb_typeof\(part_ids_json\)\s*=\s*'array'/i,
  );
  assert.match(
    sql,
    /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.validate_sheet_part_ids\(\)[\s\S]*?SECURITY\s+INVOKER/i,
  );
  assert.match(
    sql,
    /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.cleanup_deleted_part_from_sheets\(\)[\s\S]*?SECURITY\s+INVOKER/i,
  );
  assert.doesNotMatch(sql, /SECURITY\s+DEFINER/i);
});

test('005_user_ownership_and_rls.sql configura RLS completo e privilégios mínimos em todas as 8 tabelas', () => {
  const sql = readSqlWithoutComments(MIGRATIONS_DIR, '005_user_ownership_and_rls.sql');

  const expectedTables = [
    'projects',
    'parts',
    'sheets',
    'bom_items',
    'bend_radius_presets',
    'material_catalog',
    'part_templates',
    'app_settings',
  ];

  for (const tbl of expectedTables) {
    assert.match(
      sql,
      new RegExp(`ALTER\\s+TABLE\\s+public\\.${tbl}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`, 'i'),
      `RLS não habilitado em ${tbl}`,
    );
    for (const cmd of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
      assert.match(
        sql,
        new RegExp(`CREATE\\s+POLICY\\s+\\w+\\s+ON\\s+public\\.${tbl}\\s+FOR\\s+${cmd}\\s+TO\\s+authenticated`, 'i'),
        `Política ${cmd} ausente em ${tbl}`,
      );
    }
  }

  for (const policyName of EXPECTED_POLICY_NAMES) {
    assert.match(
      sql,
      new RegExp(`CREATE\\s+POLICY\\s+${policyName}\\b`, 'i'),
      `Política esperada ${policyName} ausente em 005`,
    );
  }

  // Revogação explícita de USAGE e CREATE no schema public para PUBLIC e anon
  assert.match(sql, /REVOKE\s+CREATE\s+ON\s+SCHEMA\s+public\s+FROM\s+PUBLIC,\s*anon,\s*authenticated/i);
  assert.match(sql, /REVOKE\s+USAGE\s+ON\s+SCHEMA\s+public\s+FROM\s+PUBLIC,\s*anon/i);
  assert.match(sql, /GRANT\s+USAGE\s+ON\s+SCHEMA\s+public\s+TO\s+authenticated,\s*service_role/i);
  assert.match(
    sql,
    /GRANT\s+SELECT,\s*INSERT,\s*UPDATE,\s*DELETE\s+ON\s+TABLE[\s\S]*?TO\s+authenticated,\s*service_role/i,
  );

  // Sequences: service_role mantém USAGE, SELECT; authenticated recebe apenas USAGE nas 8 sequences IDENTITY das tabelas
  assert.match(sql, /REVOKE\s+ALL\s+ON\s+ALL\s+SEQUENCES\s+IN\s+SCHEMA\s+public\s+FROM\s+PUBLIC,\s*anon,\s*authenticated/i);
  assert.match(sql, /GRANT\s+USAGE,\s*SELECT\s+ON\s+ALL\s+SEQUENCES\s+IN\s+SCHEMA\s+public\s+TO\s+service_role/i);
  assert.doesNotMatch(
    sql,
    /GRANT\s+USAGE,\s*SELECT\s+ON\s+ALL\s+SEQUENCES\s+IN\s+SCHEMA\s+public\s+TO\s+authenticated/i,
  );
  assert.match(
    sql,
    /pg_get_serial_sequence\(format\('public\.%I',\s*v_tbl\),\s*'id'\)[\s\S]*?GRANT\s+USAGE\s+ON\s+SEQUENCE\s+%s\s+TO\s+authenticated/i,
  );

  // Funções e privilégios padrão futuros: revoga de PUBLIC, anon e authenticated (incluindo ALTER DEFAULT PRIVILEGES ON FUNCTIONS)
  assert.match(sql, /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.sync_identity_sequences\(\)\s+FROM\s+PUBLIC,\s*anon,\s*authenticated/i);
  assert.match(sql, /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.validate_sheet_part_ids\(\)\s+FROM\s+PUBLIC,\s*anon,\s*authenticated/i);
  assert.match(sql, /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.cleanup_deleted_part_from_sheets\(\)\s+FROM\s+PUBLIC,\s*anon,\s*authenticated/i);
  assert.match(
    sql,
    /ALTER\s+DEFAULT\s+PRIVILEGES\s+IN\s+SCHEMA\s+public[\s\S]*?REVOKE\s+ALL\s+ON\s+FUNCTIONS\s+FROM\s+PUBLIC,\s*anon,\s*authenticated/i,
  );
  assert.match(
    sql,
    /ALTER\s+DEFAULT\s+PRIVILEGES\s+IN\s+SCHEMA\s+public[\s\S]*?GRANT\s+EXECUTE\s+ON\s+FUNCTIONS\s+TO\s+service_role/i,
  );
  assert.doesNotMatch(sql, /GRANT\s+(?:ALL|TRUNCATE|REFERENCES|TRIGGER)\b[\s\S]*?\bTO\s+authenticated\b/i);
});

test('005_verify_rls_and_structure.sql usa v_proj_a1 consistentemente e sem referências a v_proj_a1_id', () => {
  const verifyRaw = readSqlRaw(VERIFICATION_DIR, '005_verify_rls_and_structure.sql');
  const verifySql = readSqlWithoutComments(VERIFICATION_DIR, '005_verify_rls_and_structure.sql');

  assert.doesNotMatch(verifyRaw, /\bv_proj_a1_id\b/);
  assert.match(verifySql, /\bv_proj_a1\s+BIGINT;/);
  assert.match(verifySql, /DELETE\s+FROM\s+public\.projects\s+WHERE\s+id\s*=\s*v_proj_a1;/i);
  assert.match(verifySql, /FROM\s+public\.parts\s+WHERE\s+project_id\s*=\s*v_proj_a1;/i);
  assert.match(verifySql, /FROM\s+public\.sheets\s+WHERE\s+project_id\s*=\s*v_proj_a1;/i);
  assert.match(verifySql, /FROM\s+public\.bom_items\s+WHERE\s+project_id\s*=\s*v_proj_a1;/i);
});

test('005_verify_rls_and_structure.sql usa tokenização SQL (sem lower global em raw_expr, sem remover parênteses/casts) e normalização idêntica em 3b e 3c', () => {
  const verifyRaw = readSqlRaw(VERIFICATION_DIR, '005_verify_rls_and_structure.sql');
  const verifySql = readSqlWithoutComments(VERIFICATION_DIR, '005_verify_rls_and_structure.sql');
  const section3b = extractSectionBlock(verifyRaw, '-- 3b.', '-- 3c.');
  const section3c = extractSectionBlock(verifyRaw, '-- 3c.', '-- 4.');

  // Proibida remoção de parênteses, remoção indiscriminada de casts e lower(raw_expr) global
  assert.doesNotMatch(verifySql, /\[\(\)\\s\]\+/);
  assert.doesNotMatch(verifySql, /::\(\?:text\\\[\\\]\|text\|numeric\|bigint\)/);
  assert.doesNotMatch(verifySql, /'''\(\[0-9\]\+\)'''\s*,\s*'\\1'/);
  assert.doesNotMatch(verifySql, /lower\(\s*(?:inputs\.)?raw_expr\s*\)/i);

  // Tokenizador SQL obrigatório em 3b e 3c
  assert.match(section3b, /regexp_matches\(\s*inputs\.raw_expr[\s\S]*?WITH\s+ORDINALITY/i);
  assert.match(section3c, /regexp_matches\(\s*inputs\.raw_expr[\s\S]*?WITH\s+ORDINALITY/i);
  assert.match(section3b, /lower\(tok_wrap\.tok\)/i);

  // Ambas as seções devem preservar todos os 32 registros esperados e usar exatamente o mesmo bloco LATERAL de normalização
  const expected3b = extractExpectedPoliciesFromSection(section3b);
  const expected3c = extractExpectedPoliciesFromSection(section3c);
  assert.equal(expected3b.length, 32);
  assert.equal(expected3c.length, 32);
  assert.deepEqual(
    expected3b.map((p) => p.policyname),
    [...EXPECTED_POLICY_NAMES],
  );
  assert.deepEqual(expected3b, expected3c);

  const lateral3b = section3b.match(/CROSS\s+JOIN\s+LATERAL\s*\([\s\S]*?\)\s+AS\s+n\b/i);
  const lateral3c = section3c.match(/CROSS\s+JOIN\s+LATERAL\s*\([\s\S]*?\)\s+AS\s+n\b/i);
  assert.ok(lateral3b, 'Bloco LATERAL de normalização ausente na Seção 3b');
  assert.ok(lateral3c, 'Bloco LATERAL de normalização ausente na Seção 3c');
  assert.match(lateral3b[0], /AS\s+tok_wrap/i);
  assert.equal(
    lateral3b[0].replace(/\s+/g, ' '),
    lateral3c[0].replace(/\s+/g, ' '),
    'A normalização das Seções 3b e 3c deve ser idêntica',
  );

  assert.match(section3b, /'INESPERADA_ACESSO_ANON_OU_PUBLIC'/);
  assert.match(section3b, /'INESPERADA_PREEXISTENTE'/);
  assert.match(section3b, /'AUSENTE'/);
  assert.match(section3b, /'DEFINICAO_DIVERGENTE'/);
  assert.match(section3c, /rls_policy_audit_verdict/);
  assert.match(
    section3c,
    /COUNT\(\*\)\s+FILTER\s*\(WHERE\s+status\s*=\s*'OK'\)\s*=\s*32[\s\S]*?COUNT\(\*\)\s+FILTER\s*\(WHERE\s+status\s*=\s*'AUSENTE'\)\s*=\s*0[\s\S]*?COUNT\(\*\)\s+FILTER\s*\(WHERE\s+status\s*=\s*'INESPERADA'\)\s*=\s*0[\s\S]*?COUNT\(\*\)\s+FILTER\s*\(WHERE\s+status\s*=\s*'DIVERGENTE'\)\s*=\s*0/i,
  );
});

test('Auditoria RLS: diferenças irrelevantes de espaçamento, formatação, schema public. e literais do pg_get_expr() não geram divergência', () => {
  const verifyRaw = readSqlRaw(VERIFICATION_DIR, '005_verify_rls_and_structure.sql');
  const section3b = extractSectionBlock(verifyRaw, '-- 3b.', '-- 3c.');
  const expectedPolicies = extractExpectedPoliciesFromSection(section3b);

  // Simula saída real do pg_get_expr() com maiúsculas/minúsculas, espaços extras,
  // omissão de `public.`, `( SELECT auth.uid() AS uid)`, remoção de `AS` antes de `elem(val)`
  // e casts redundantes apenas em constantes literais.
  const simulatedPgGetExprPolicies: PolicyDef[] = expectedPolicies.map((p) => {
    const simulateExpr = (expr: string | null): string | null => {
      if (expr === null) return null;
      return expr
        .replace(/\bpublic\./g, '')
        .replace(/\(SELECT auth\.uid\(\)\)/g, '( SELECT auth.uid() AS uid)')
        .replace(/AS elem\(val\)/g, 'elem(val)')
        .replace(/'array'/g, "'array'::text")
        .replace(/'number'/g, "'number'::text")
        .replace(/'\{\}'/g, "'{}'::text[]")
        .replace(/>=\s*1\b/g, '>= (1)::numeric')
        .replace(/\b9223372036854775807\b/g, "('9223372036854775807'::bigint)::numeric")
        .replace(/\bAND\b/g, '\n  AND\t')
        .replace(/\(\s*/g, '(   ');
    };

    return {
      ...p,
      qual: simulateExpr(p.qual),
      withCheck: simulateExpr(p.withCheck),
    };
  });

  const audit = auditRlsPolicies(expectedPolicies, simulatedPgGetExprPolicies);
  assert.equal(audit.okCount, 32);
  assert.equal(audit.missingCount, 0);
  assert.equal(audit.unexpectedCount, 0);
  assert.equal(audit.divergentCount, 0);
  assert.equal(audit.verdict, 'APROVADO');
  assert.ok(audit.rows.every((row) => row.auditStatus === 'OK'));
});

test('Auditoria RLS: aprova exatamente a saída real de pg_policies para sheets_insert_own e sheets_update_own e rejeita divergências semânticas em WITH CHECK', () => {
  const verifyRaw = readSqlRaw(VERIFICATION_DIR, '005_verify_rls_and_structure.sql');
  const expectedPolicies = extractExpectedPoliciesFromSection(
    extractSectionBlock(verifyRaw, '-- 3b.', '-- 3c.'),
  );

  const realSupabaseSheetsWithCheck =
    "((EXISTS ( SELECT 1\n   FROM projects p\n  WHERE ((p.id = sheets.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = ( SELECT auth.uid() AS uid))))) AND (jsonb_typeof(part_ids_json) = 'array'::text) AND (NOT (EXISTS ( SELECT 1\n   FROM jsonb_array_elements(sheets.part_ids_json) elem(val)\n  WHERE\n        CASE\n            WHEN ((jsonb_typeof(elem.val) = 'number'::text) AND (((elem.val #>> '{}'::text[]))::numeric = trunc(((elem.val #>> '{}'::text[]))::numeric)) AND (((elem.val #>> '{}'::text[]))::numeric >= (1)::numeric) AND (((elem.val #>> '{}'::text[]))::numeric <= ('9223372036854775807'::bigint)::numeric)) THEN (NOT (EXISTS ( SELECT 1\n               FROM (parts pt\n                 JOIN projects p ON ((p.id = pt.project_id)))\n              WHERE ((pt.id = ((elem.val #>> '{}'::text[]))::bigint) AND (pt.project_id = sheets.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = ( SELECT auth.uid() AS uid))))))\n            ELSE true\n        END))))";

  // Positivo: a string exata retornada por pg_policies no Supabase deve ser aceita sem divergência
  const withRealSheets = expectedPolicies.map((p) => {
    if (p.policyname === 'sheets_insert_own') {
      return { ...p, withCheck: realSupabaseSheetsWithCheck };
    }
    if (p.policyname === 'sheets_update_own') {
      return {
        ...p,
        qual: '(EXISTS ( SELECT 1\n   FROM projects p\n  WHERE ((p.id = sheets.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = ( SELECT auth.uid() AS uid)))))',
        withCheck: realSupabaseSheetsWithCheck,
      };
    }
    return p;
  });

  const positiveAudit = auditRlsPolicies(expectedPolicies, withRealSheets);
  assert.equal(positiveAudit.verdict, 'APROVADO');
  assert.equal(positiveAudit.okCount, 32);
  assert.equal(positiveAudit.divergentCount, 0);

  // Negativos: mutações semânticas em sheets_insert_own / sheets_update_own continuam reprovando
  const semanticMutations: Array<[string, string]> = [
    ['alteração de constante numérica (>= 2)', realSupabaseSheetsWithCheck.replace('(1)::numeric', '(2)::numeric')],
    ['alteração de constante para string literal', realSupabaseSheetsWithCheck.replace('(1)::numeric', "'1'")],
    ['troca de ::bigint por ::numeric no id da peça', realSupabaseSheetsWithCheck.replace(')::bigint)', ')::numeric)')],
    ['remoção de p.user_id IS NOT NULL', realSupabaseSheetsWithCheck.replace('(p.user_id IS NOT NULL) AND ', '')],
    ['troca de AND por OR antes de jsonb_typeof', realSupabaseSheetsWithCheck.replace('AND (jsonb_typeof', 'OR (jsonb_typeof')],
    ['troca de ELSE true por ELSE false', realSupabaseSheetsWithCheck.replace('ELSE true', 'ELSE false')],
  ];

  for (const [label, mutatedWithCheck] of semanticMutations) {
    const negativePolicies = expectedPolicies.map((p) =>
      p.policyname === 'sheets_update_own' ? { ...p, withCheck: mutatedWithCheck } : p,
    );
    const negativeAudit = auditRlsPolicies(expectedPolicies, negativePolicies);
    assert.equal(
      negativeAudit.verdict,
      'REPROVADO',
      `Mutação semântica deveria reprovar: ${label}`,
    );
    assert.equal(
      negativeAudit.rows.find((r) => r.policyname === 'sheets_update_own')?.auditStatus,
      'DEFINICAO_DIVERGENTE',
      `sheets_update_own deveria ficar DEFINICAO_DIVERGENTE em: ${label}`,
    );
    assert.equal(
      negativeAudit.rows.find((r) => r.policyname === 'sheets_update_own')?.divergentFields,
      'with_check',
    );
  }

  // Proteção contra falsos positivos em chamadas de função e strings literais
  assert.equal(arePolicyExpressionsEquivalent('func(1)::numeric', 'func1'), false);
  assert.equal(arePolicyExpressionsEquivalent("note = '(1)::numeric'", 'note = 1'), false);
});

test('Auditoria RLS: detecta alterações de agrupamento com parênteses ((A AND B) OR C vs A AND (B OR C))', () => {
  assert.equal(
    arePolicyExpressionsEquivalent('(A AND B) OR C', 'A AND (B OR C)'),
    false,
  );
  assert.equal(
    arePolicyExpressionsEquivalent('((A AND B) OR C)', '(A AND (B OR C))'),
    false,
  );
  assert.equal(
    arePolicyExpressionsEquivalent(
      '(   A   AND   B  )   OR   C',
      '(A AND B) OR C',
    ),
    true,
  );

  const verifyRaw = readSqlRaw(VERIFICATION_DIR, '005_verify_rls_and_structure.sql');
  const expectedPolicies = extractExpectedPoliciesFromSection(
    extractSectionBlock(verifyRaw, '-- 3b.', '-- 3c.'),
  );
  const mutatedPolicies = expectedPolicies.map((p) => {
    if (p.policyname !== 'bom_items_insert_own') return p;
    // Altera o agrupamento entre `EXISTS(projects)` / `part_id IS NULL` / `EXISTS(parts)`
    return {
      ...p,
      withCheck:
        '(((EXISTS (SELECT 1 FROM public.projects p WHERE ((p.id = bom_items.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid()))))) AND (part_id IS NULL)) OR (EXISTS (SELECT 1 FROM (public.parts pt JOIN public.projects p ON ((p.id = pt.project_id))) WHERE ((pt.id = bom_items.part_id) AND (pt.project_id = bom_items.project_id) AND (p.user_id IS NOT NULL) AND (p.user_id = (SELECT auth.uid()))))))',
    };
  });

  const audit = auditRlsPolicies(expectedPolicies, mutatedPolicies);
  assert.equal(audit.verdict, 'REPROVADO');
  assert.equal(audit.divergentCount, 1);
  const row = audit.rows.find((r) => r.policyname === 'bom_items_insert_own');
  assert.equal(row?.auditStatus, 'DEFINICAO_DIVERGENTE');
  assert.equal(row?.divergentFields, 'with_check');
});

test('Auditoria RLS: detecta alterações de operadores AND/OR, condições de user_id, casts em expressões e WITH CHECK', () => {
  const verifyRaw = readSqlRaw(VERIFICATION_DIR, '005_verify_rls_and_structure.sql');
  const expectedPolicies = extractExpectedPoliciesFromSection(
    extractSectionBlock(verifyRaw, '-- 3b.', '-- 3c.'),
  );

  // 1. Troca de AND por OR em projects_select_own
  const mutatedOperator = expectedPolicies.map((p) =>
    p.policyname === 'projects_select_own'
      ? { ...p, qual: '((user_id IS NOT NULL) OR (user_id = (SELECT auth.uid())))' }
      : p,
  );
  const auditOperator = auditRlsPolicies(expectedPolicies, mutatedOperator);
  assert.equal(auditOperator.verdict, 'REPROVADO');
  assert.equal(
    auditOperator.rows.find((r) => r.policyname === 'projects_select_own')?.auditStatus,
    'DEFINICAO_DIVERGENTE',
  );
  assert.equal(
    auditOperator.rows.find((r) => r.policyname === 'projects_select_own')?.divergentFields,
    'qual',
  );

  // 2. Alteração de condição de propriedade user_id (ex.: remove `user_id IS NOT NULL`)
  const mutatedOwnership = expectedPolicies.map((p) =>
    p.policyname === 'bend_radius_presets_insert_own'
      ? { ...p, withCheck: '(user_id = (SELECT auth.uid()))' }
      : p,
  );
  const auditOwnership = auditRlsPolicies(expectedPolicies, mutatedOwnership);
  assert.equal(auditOwnership.verdict, 'REPROVADO');
  assert.equal(
    auditOwnership.rows.find((r) => r.policyname === 'bend_radius_presets_insert_own')?.auditStatus,
    'DEFINICAO_DIVERGENTE',
  );
  assert.equal(
    auditOwnership.rows.find((r) => r.policyname === 'bend_radius_presets_insert_own')?.divergentFields,
    'with_check',
  );

  // 3. Alteração em WITH CHECK mantendo USING intacto (projects_update_own)
  const mutatedWithCheck = expectedPolicies.map((p) =>
    p.policyname === 'projects_update_own'
      ? { ...p, withCheck: '(user_id IS NOT NULL)' }
      : p,
  );
  const auditWithCheck = auditRlsPolicies(expectedPolicies, mutatedWithCheck);
  assert.equal(auditWithCheck.verdict, 'REPROVADO');
  assert.equal(
    auditWithCheck.rows.find((r) => r.policyname === 'projects_update_own')?.auditStatus,
    'DEFINICAO_DIVERGENTE',
  );
  assert.equal(
    auditWithCheck.rows.find((r) => r.policyname === 'projects_update_own')?.divergentFields,
    'with_check',
  );

  // 4. Alteração de cast sobre expressão (não deve remover ::bigint nem ::numeric de expressões)
  const mutatedCast = expectedPolicies.map((p) =>
    p.policyname === 'sheets_insert_own'
      ? {
          ...p,
          withCheck: p.withCheck!.replace('::BIGINT', '::TEXT'),
        }
      : p,
  );
  const auditCast = auditRlsPolicies(expectedPolicies, mutatedCast);
  assert.equal(auditCast.verdict, 'REPROVADO');
  assert.equal(
    auditCast.rows.find((r) => r.policyname === 'sheets_insert_own')?.auditStatus,
    'DEFINICAO_DIVERGENTE',
  );

  // Literal texto '123' sem cast numérico não pode se confundir com inteiro 123
  assert.equal(arePolicyExpressionsEquivalent("col = '123'", 'col = 123'), false);
  // Schema diferente de public. e ausência de auth. são preservados
  assert.equal(
    arePolicyExpressionsEquivalent('other_schema.projects', 'public.projects'),
    false,
  );
  assert.equal(
    arePolicyExpressionsEquivalent('(SELECT uid())', '(SELECT auth.uid())'),
    false,
  );
  // Casts em colunas e expressões devem permanecer intactos
  assert.equal(
    arePolicyExpressionsEquivalent(
      "(elem.val #>> '{}')::numeric",
      "(elem.val #>> '{}')",
    ),
    false,
  );
  assert.equal(
    arePolicyExpressionsEquivalent(
      "(elem.val #>> '{}')::bigint",
      "(elem.val #>> '{}')::numeric",
    ),
    false,
  );
});

test('Auditoria RLS: preserva literais exatamente (' + "'ADMIN' != 'admin'" + ', ' + "'public.projects'" + ' intacto) enquanto normaliza identificadores public.projects', () => {
  // 1. Literais com caixa distinta jamais podem ser equalizados
  assert.equal(arePolicyExpressionsEquivalent("role = 'ADMIN'", "role = 'admin'"), false);
  assert.equal(arePolicyExpressionsEquivalent("'ADMIN'::TEXT", "'admin'"), false);
  assert.equal(arePolicyExpressionsEquivalent("'ADMIN'::TEXT", "'ADMIN'"), true);
  assert.equal(arePolicyExpressionsEquivalent("role = 'ADMIN'", "ROLE = 'ADMIN'"), true);

  // 2. 'public.projects' como literal string NÃO pode ser alterado
  assert.equal(normalizePolicyExpression("name = 'public.projects'"), "name = 'public.projects'");
  assert.equal(
    arePolicyExpressionsEquivalent("name = 'public.projects'", "name = 'projects'"),
    false,
  );
  assert.equal(
    arePolicyExpressionsEquivalent(
      "note = 'select auth.uid() as uid'",
      "note = 'select auth.uid()'",
    ),
    false,
  );
  assert.equal(
    arePolicyExpressionsEquivalent("note = '  A   B  '", "note = ' A B '"),
    false,
  );

  // 3. Identificadores public.projects e projects são normalizados quando equivalentes,
  //    mas identificadores cotados ("public.projects") e outros schemas não são alterados
  assert.equal(
    arePolicyExpressionsEquivalent(
      'EXISTS (SELECT 1 FROM public.projects p WHERE p.id = parts.project_id)',
      'EXISTS (SELECT 1 FROM projects p WHERE p.id = parts.project_id)',
    ),
    true,
  );
  assert.equal(
    arePolicyExpressionsEquivalent('"public.projects"', 'projects'),
    false,
  );
  assert.equal(
    arePolicyExpressionsEquivalent('"ADMIN"', '"admin"'),
    false,
  );
});

test('Auditoria RLS: detecta diferenças entre NULL e expressão não nula (e NULL vs string vazia), além de ausentes e inesperadas', () => {
  const verifyRaw = readSqlRaw(VERIFICATION_DIR, '005_verify_rls_and_structure.sql');
  const expectedPolicies = extractExpectedPoliciesFromSection(
    extractSectionBlock(verifyRaw, '-- 3b.', '-- 3c.'),
  );

  assert.equal(arePolicyExpressionsEquivalent(null, ''), false);
  assert.equal(arePolicyExpressionsEquivalent('', null), false);
  assert.equal(arePolicyExpressionsEquivalent(null, '   '), false);
  assert.equal(arePolicyExpressionsEquivalent(null, 'true'), false);
  assert.equal(arePolicyExpressionsEquivalent(null, null), true);
  assert.equal(normalizePolicyExpression(''), '');
  assert.equal(normalizePolicyExpression('   '), '');

  // NULL vs expressão não nula em qual / with_check
  const mutatedNull = expectedPolicies.map((p) => {
    if (p.policyname === 'projects_insert_own') {
      return { ...p, qual: 'true' };
    }
    if (p.policyname === 'projects_delete_own') {
      return { ...p, withCheck: 'true' };
    }
    return p;
  });

  const auditNull = auditRlsPolicies(expectedPolicies, mutatedNull);
  assert.equal(auditNull.verdict, 'REPROVADO');
  assert.equal(auditNull.divergentCount, 2);
  assert.equal(
    auditNull.rows.find((r) => r.policyname === 'projects_insert_own')?.divergentFields,
    'qual',
  );
  assert.equal(
    auditNull.rows.find((r) => r.policyname === 'projects_delete_own')?.divergentFields,
    'with_check',
  );

  // Política ausente + política inesperada para anon/public
  const withMissingAndUnexpected: PolicyDef[] = [
    ...expectedPolicies.filter((p) => p.policyname !== 'app_settings_delete_own'),
    {
      tablename: 'projects',
      policyname: 'legacy_public_read',
      permissive: 'PERMISSIVE',
      roles: ['anon'],
      cmd: 'SELECT',
      qual: 'true',
      withCheck: null,
    },
  ];
  const auditMissingUnexpected = auditRlsPolicies(expectedPolicies, withMissingAndUnexpected);
  assert.equal(auditMissingUnexpected.verdict, 'REPROVADO');
  assert.equal(auditMissingUnexpected.missingCount, 1);
  assert.equal(auditMissingUnexpected.unexpectedCount, 1);
  assert.equal(
    auditMissingUnexpected.rows.find((r) => r.policyname === 'app_settings_delete_own')?.auditStatus,
    'AUSENTE',
  );
  assert.equal(
    auditMissingUnexpected.rows.find((r) => r.policyname === 'legacy_public_read')?.auditStatus,
    'INESPERADA_ACESSO_ANON_OU_PUBLIC',
  );
});

test('005_verify_rls_and_structure.sql garante distinção de erros, isolamento de exceções via v_blocked e cobertura dos triggers', () => {
  const verifySql = readSqlWithoutComments(VERIFICATION_DIR, '005_verify_rls_and_structure.sql');

  assert.doesNotMatch(verifySql, /\bCOMMIT\b/i);
  assert.match(verifySql, /ROLLBACK;/i);

  assert.match(verifySql, /\bv_blocked\s+BOOLEAN;/);
  assert.match(verifySql, /IF\s+NOT\s+v_blocked\s+THEN/i);
  assert.match(verifySql, /WHEN\s+insufficient_privilege\s+THEN/i);
  assert.match(verifySql, /WHEN\s+foreign_key_violation\s+THEN/i);

  assert.match(verifySql, /permission denied/i);
  assert.match(verifySql, /row-level security policy/i);
  assert.match(verifySql, /fk_bom_items_same_project_part/);
  assert.match(verifySql, /Prancha referencia peça inexistente ou pertencente a outro projeto/);
  assert.match(verifySql, /cleanup_deleted_part_from_sheets/);
});

test('005_verify_rls_and_structure.sql executa has_schema_privilege e has_table_privilege de anon ANTES de SET LOCAL ROLE anon', () => {
  const verifyRaw = readSqlRaw(VERIFICATION_DIR, '005_verify_rls_and_structure.sql');
  const section9 = extractSectionBlock(verifyRaw, '-- 9.', '-- 10.');

  const schemaPrivIdx = section9.search(/has_schema_privilege\(\s*'anon'/i);
  const tablePrivIdx = section9.search(/has_table_privilege\(\s*'anon'/i);
  const setRoleAnonIdx = section9.search(/SET\s+LOCAL\s+ROLE\s+anon/i);

  assert.ok(schemaPrivIdx >= 0, 'has_schema_privilege(anon) ausente na Seção 9');
  assert.ok(tablePrivIdx >= 0, 'has_table_privilege(anon) ausente na Seção 9');
  assert.ok(setRoleAnonIdx >= 0, 'SET LOCAL ROLE anon ausente na Seção 9');

  assert.ok(
    schemaPrivIdx < setRoleAnonIdx,
    'has_schema_privilege(anon) deve ocorrer antes de SET LOCAL ROLE anon',
  );
  assert.ok(
    tablePrivIdx < setRoleAnonIdx,
    'has_table_privilege(anon) deve ocorrer antes de SET LOCAL ROLE anon',
  );

  // Nenhum has_table_privilege / has_schema_privilege pode aparecer enquanto ROLE anon estiver ativo
  const afterSetRoleAnon = section9.slice(setRoleAnonIdx);
  const resetAfterAnonIdx = afterSetRoleAnon.search(/RESET\s+ROLE;/i);
  assert.ok(resetAfterAnonIdx > 0, 'RESET ROLE obrigatório após SET LOCAL ROLE anon');
  const duringAnonRole = afterSetRoleAnon.slice(0, resetAfterAnonIdx);
  assert.doesNotMatch(duringAnonRole, /\bhas_table_privilege\b/i);
  assert.doesNotMatch(duringAnonRole, /\bhas_schema_privilege\b/i);

  // Garante captura 42501 permission denied e RESET ROLE no bloco principal e na exceção
  assert.match(afterSetRoleAnon, /WHEN\s+insufficient_privilege\s+THEN/i);
  assert.match(afterSetRoleAnon, /v_sqlstate\s*=\s*'42501'/);
  const resetMatches = afterSetRoleAnon.match(/RESET\s+ROLE;/gi) ?? [];
  assert.ok(resetMatches.length >= 2, 'RESET ROLE deve estar garantido no fluxo normal e em EXCEPTION');
});

test('005_verify_rls_and_structure.sql usa transação única com pg_temp.verify_results, único SELECT final consolidado e ROLLBACK garantido', () => {
  const verifySql = readSqlWithoutComments(VERIFICATION_DIR, '005_verify_rls_and_structure.sql');

  assert.match(verifySql, /^\s*BEGIN;/);
  assert.match(verifySql, /CREATE\s+TEMP\s+TABLE\s+pg_temp\.verify_results\s*\(/i);
  assert.match(verifySql, /ROLLBACK;\s*$/i);
  assert.doesNotMatch(verifySql, /\bCOMMIT\b/i);

  // Não deve depender de RAISE NOTICE / RAISE EXCEPTION para emitir resultados
  assert.doesNotMatch(verifySql, /\bRAISE\s+NOTICE\b/i);
  assert.doesNotMatch(verifySql, /\bRAISE\s+EXCEPTION\b/i);

  // Remove blocos DO $$ ... $$; para validar exatamente as 4 instruções de nível superior:
  // BEGIN; -> CREATE TEMP TABLE pg_temp.verify_results (...); -> único SELECT consolidado; -> ROLLBACK;
  const outsideDoBlocks = verifySql.replace(/DO\s+\$\$[\s\S]*?\$\$;/gi, '');
  const topLevelStatements = outsideDoBlocks
    .split(';')
    .map((stmt) => stmt.trim())
    .filter((stmt) => stmt.length > 0);

  assert.equal(
    topLevelStatements.length,
    4,
    `Esperadas exatamente 4 instruções top-level fora dos blocos DO, encontradas ${topLevelStatements.length}`,
  );
  assert.match(topLevelStatements[0], /^BEGIN$/i);
  assert.match(topLevelStatements[1], /^CREATE\s+TEMP\s+TABLE\s+pg_temp\.verify_results\b/i);
  assert.match(topLevelStatements[2], /^WITH\s+summary\s+AS\b[\s\S]*\bSELECT\b/i);
  assert.match(topLevelStatements[3], /^ROLLBACK$/i);

  const finalReport = topLevelStatements[2];

  for (const col of [
    'section',
    'test_name',
    'status',
    'details',
    'expected',
    'error_code',
    'total_checks',
    'approved_count',
    'failed_count',
    'pending_count',
    'overall_verdict',
  ]) {
    assert.match(finalReport, new RegExp(`\\b${col}\\b`), `Coluna obrigatória ausente no SELECT final: ${col}`);
  }

  assert.match(finalReport, /'APROVADO'/);
  assert.match(finalReport, /'REPROVADO'/);
  assert.match(finalReport, /'PENDENTE'/);
});

test('005_verify_rls_and_structure.sql trata auth.users indisponível como PENDENTE e limpa papel/JWT', () => {
  const verifyRaw = readSqlRaw(VERIFICATION_DIR, '005_verify_rls_and_structure.sql');
  const section10 = extractSectionBlock(verifyRaw, '-- 10.', '-- 11.');

  assert.match(section10, /INSERT\s+INTO\s+auth\.users/i);
  assert.match(section10, /v_users_ready\s*:=\s*FALSE/i);
  assert.match(section10, /IF\s+NOT\s+v_users_ready\s+THEN[\s\S]*?'PENDENTE'/i);
  assert.match(section10, /set_config\('request\.jwt\.claims',\s*'',\s*true\)/i);
  assert.match(section10, /RESET\s+ROLE;/i);
});

test('005_verify_rls_and_structure.sql valida contagens dos 25 registros, propriedade NULL e integridade referencial sem reivindicar snapshot pré-005', () => {
  const verifyRaw = readSqlRaw(VERIFICATION_DIR, '005_verify_rls_and_structure.sql');
  const verifySql = readSqlWithoutComments(VERIFICATION_DIR, '005_verify_rls_and_structure.sql');
  const section8 = extractSectionBlock(verifyRaw, '-- 8.', '-- 9.');

  assert.doesNotMatch(section8, /Preservação\s+integral/i);
  assert.match(section8, /sem\s+snapshot\s+pré-005/i);
  assert.match(section8, /não\s+valida\s+conteúdo\s+pré-005/i);

  assert.match(section8, /v_projects_total\s*=\s*1\s+AND\s+v_projects_null\s*=\s*1/);
  assert.match(section8, /v_parts_total\s*=\s*6/);
  assert.match(section8, /v_sheets_total\s*=\s*1/);
  assert.match(section8, /v_bom_total\s*=\s*5/);
  assert.match(section8, /v_presets_total\s*=\s*3\s+AND\s+v_presets_null\s*=\s*3/);
  assert.match(section8, /v_mat_total\s*=\s*5\s+AND\s+v_mat_null\s*=\s*5/);
  assert.match(section8, /v_tpl_total\s*=\s*3\s+AND\s+v_tpl_null\s*=\s*3/);
  assert.match(section8, /v_settings_total\s*=\s*1\s+AND\s+v_settings_null\s*=\s*1/);
  assert.match(section8, /v_grand_total\s*=\s*25/);

  assert.match(section8, /v_orphan_parts\s*=\s*0/);
  assert.match(section8, /v_orphan_sheets\s*=\s*0/);
  assert.match(section8, /v_invalid_sheet_refs\s*=\s*0/);
  assert.match(section8, /v_orphan_bom\s*=\s*0/);

  // Remove literais string SQL ('...') antes de validar ausência de comandos DDL/destrutivos
  const sqlWithoutStrings = verifySql.replace(/'(?:[^']|'')*'/g, "''");
  assert.doesNotMatch(sqlWithoutStrings, /\bTRUNCATE\b/i);
  assert.doesNotMatch(sqlWithoutStrings, /\bDROP\s+(?:TABLE|POLICY|FUNCTION|TRIGGER|INDEX|CONSTRAINT)\b/i);
  assert.doesNotMatch(sqlWithoutStrings, /\bALTER\s+(?:TABLE|DEFAULT\s+PRIVILEGES|FUNCTION)\b/i);
  assert.doesNotMatch(sqlWithoutStrings, /\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:POLICY|FUNCTION|TRIGGER|INDEX|TABLE\s+public\.)/i);
  assert.doesNotMatch(sqlWithoutStrings, /\b(?:GRANT|REVOKE)\b/i);
});

test('005_verify_rls_and_structure.sql evita avanço de sequências de produção via IDs explícitos e OVERRIDING SYSTEM VALUE sem setval()', () => {
  const verifyRaw = readSqlRaw(VERIFICATION_DIR, '005_verify_rls_and_structure.sql');
  const verifySql = readSqlWithoutComments(VERIFICATION_DIR, '005_verify_rls_and_structure.sql');
  const section10 = extractSectionBlock(verifyRaw, '-- 10.', '-- 11.');

  // Documentação explícita da estratégia e ausência total de setval()/nextval() no SQL executável
  assert.match(verifyRaw, /GENERATED BY DEFAULT AS IDENTITY/);
  assert.match(verifyRaw, /OVERRIDING SYSTEM VALUE/);
  assert.match(verifyRaw, /10\.G/);
  assert.doesNotMatch(verifySql, /\bsetval\s*\(/i);
  assert.doesNotMatch(verifySql, /\bnextval\s*\(/i);

  // Nenhuma seção fora da 10 pode inserir em tabelas public.*
  const beforeSection10 = verifySql.slice(0, verifySql.search(/v_seq_before\s+JSONB/));
  assert.doesNotMatch(beforeSection10, /INSERT\s+INTO\s+public\./i);

  // Todo INSERT INTO public.<tabela> na Seção 10 deve informar `id` explicitamente e usar OVERRIDING SYSTEM VALUE
  const publicInserts = [
    ...section10.matchAll(
      /INSERT\s+INTO\s+public\.([a-z_]+)\s*\(([^)]+)\)\s*(OVERRIDING\s+SYSTEM\s+VALUE)?/gi,
    ),
  ];

  assert.ok(
    publicInserts.length >= 20,
    `Esperados >= 20 INSERTs em public.* na Seção 10, encontrados ${publicInserts.length}`,
  );

  for (const match of publicInserts) {
    const [, tableName, rawColumns, overridingClause] = match;
    const columns = rawColumns.split(',').map((c) => c.trim().toLowerCase());
    assert.equal(
      columns[0],
      'id',
      `INSERT INTO public.${tableName} deve passar id explicitamente como primeira coluna`,
    );
    assert.ok(
      Boolean(overridingClause),
      `INSERT INTO public.${tableName} deve usar OVERRIDING SYSTEM VALUE`,
    );
  }

  // Auditoria 10.G compara last_value e is_called antes e depois da Seção 10
  assert.match(section10, /SELECT\s+last_value,\s*is_called\s+FROM\s+public\.%I/i);
  assert.match(section10, /v_seq_before\s*:=\s*v_seq_before\s*\|\|\s*jsonb_build_object/i);
  assert.match(section10, /v_seq_after\s*:=\s*v_seq_after\s*\|\|\s*jsonb_build_object/i);
  assert.match(section10, /10\.G Preservação das sequências de produção \(zero nextval consumido\)/);
  assert.match(section10, /v_seq_diffs\s+IS\s+NULL\s+AND\s+v_seq_before\s*=\s*v_seq_after/i);
});

test('005_verify_rls_and_structure.sql inspeciona as 5 FKs de user_id via pg_constraint/pg_attribute sem usar constraint_column_usage', () => {
  const verifyRaw = readSqlRaw(VERIFICATION_DIR, '005_verify_rls_and_structure.sql');
  const section1 = extractSectionBlock(verifyRaw, '-- 1. Colunas', '-- 2. Verificar');

  assert.doesNotMatch(section1, /information_schema\.constraint_column_usage/i);
  assert.match(section1, /FROM\s+pg_constraint\s+con/i);
  assert.match(section1, /JOIN\s+pg_attribute\s+a_src/i);
  assert.match(section1, /JOIN\s+pg_attribute\s+a_tgt/i);
  assert.match(section1, /a_src\.attname\s*=\s*'user_id'/i);
  assert.match(section1, /n_tgt\.nspname\s*=\s*'auth'/i);
  assert.match(section1, /c_tgt\.relname\s*=\s*'users'/i);
  assert.match(section1, /a_tgt\.attname\s*=\s*'id'/i);
  assert.match(section1, /WHEN\s+'c'\s+THEN\s+'CASCADE'/i);
  assert.match(section1, /con\.convalidated/i);
  assert.match(section1, /v_fk_validated\s+IS\s+TRUE/i);

  for (const tbl of [
    'projects',
    'bend_radius_presets',
    'material_catalog',
    'part_templates',
    'app_settings',
  ]) {
    assert.match(section1, new RegExp(`'${tbl}'`), `Tabela ausente na Seção 1: ${tbl}`);
  }
});

test('005_verify_rls_and_structure.sql valida rls_auto_enable() condicionalmente (7.3b) sem aceitar outras SECURITY DEFINER inesperadas (7.4)', () => {
  const verifyRaw = readSqlRaw(VERIFICATION_DIR, '005_verify_rls_and_structure.sql');
  const section7 = extractSectionBlock(verifyRaw, '-- 7.', '-- 8.');

  // Validação cumulativa obrigatória de public.rls_auto_enable() e ensure_rls
  assert.match(section7, /p\.proname\s*=\s*'rls_auto_enable'/i);
  assert.match(section7, /v_ret_type\s*=\s*'event_trigger'/i);
  assert.match(section7, /v_owner_name\s*=\s*'postgres'/i);
  assert.match(section7, /array_length\(v_config,\s*1\)\s*=\s*1/i);
  assert.match(section7, /'search_path=pg_catalog'/i);
  assert.match(section7, /FROM\s+pg_event_trigger\s+et/i);
  assert.match(section7, /et\.evtname\s*=\s*'ensure_rls'/i);
  assert.match(section7, /et\.evtevent\s*=\s*'ddl_command_end'/i);
  assert.match(section7, /et\.evtenabled\s+IN\s*\('O',\s*'A'\)/i);
  assert.match(section7, /pg_event_trigger_ddl_commands/i);
  assert.match(section7, /pg_catalog\\\.pg_class/i);
  assert.match(section7, /enable\\s\+row\\s\+level\\s\+security/i);

  // 7.4 só exclui rls_auto_enable se TODAS as condições cumulativas forem verdadeiras (v_rls_auto_enable_valid AND p.oid = v_rls_auto_enable_oid)
  assert.match(
    section7,
    /p\.proname\s*<>\s*'sync_identity_sequences'[\s\S]*?AND\s+NOT\s*\(\s*v_rls_auto_enable_valid\s+AND\s+p\.oid\s*=\s*v_rls_auto_enable_oid\s*\)/i,
  );

  // Não altera privilégios ou event triggers no banco (ignora strings literais de regex)
  const section7WithoutStrings = section7.replace(/'(?:[^']|'')*'/g, "''");
  assert.doesNotMatch(
    section7WithoutStrings,
    /\b(?:REVOKE|GRANT|ALTER\s+FUNCTION|DROP\s+EVENT\s+TRIGGER)\b/i,
  );
});



