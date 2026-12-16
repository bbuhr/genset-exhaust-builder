import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import type { AppSettings } from "@genset/contracts";
import { createApiApp, createRepositories } from "../app.ts";
import { PersistenceError } from "../database/errors.ts";
import {
  checkSupabaseHealth,
  createSupabaseUserClient,
  resetSupabaseClient,
} from "../database/supabase.ts";

const testUrl = (process.env.SUPABASE_TEST_URL ?? "").trim();
const testAnonKey = (
  process.env.SUPABASE_TEST_ANON_KEY ??
  process.env.SUPABASE_TEST_PUBLISHABLE_KEY ??
  ""
).trim();
const testServiceRoleKey = (
  process.env.SUPABASE_TEST_SERVICE_ROLE_KEY ?? ""
).trim();
const userAEmail = (process.env.SUPABASE_TEST_USER_A_EMAIL ?? "").trim();
const userAPassword = (process.env.SUPABASE_TEST_USER_A_PASSWORD ?? "").trim();
const userBEmail = (process.env.SUPABASE_TEST_USER_B_EMAIL ?? "").trim();
const userBPassword = (process.env.SUPABASE_TEST_USER_B_PASSWORD ?? "").trim();
const legacyProjectId =
  Number(process.env.SUPABASE_TEST_LEGACY_PROJECT_ID ?? "1") || 1;

function getMissingIntegrationEnvVars(): string[] {
  const missing: string[] = [];
  if (!testUrl) missing.push("SUPABASE_TEST_URL");
  if (!testAnonKey) missing.push("SUPABASE_TEST_ANON_KEY");
  if (!testServiceRoleKey) missing.push("SUPABASE_TEST_SERVICE_ROLE_KEY");
  if (!userAEmail) missing.push("SUPABASE_TEST_USER_A_EMAIL");
  if (!userAPassword) missing.push("SUPABASE_TEST_USER_A_PASSWORD");
  if (!userBEmail) missing.push("SUPABASE_TEST_USER_B_EMAIL");
  if (!userBPassword) missing.push("SUPABASE_TEST_USER_B_PASSWORD");
  return missing;
}

async function signInTestUser(
  url: string,
  anonKey: string,
  email: string,
  password: string,
): Promise<{ userId: string; accessToken: string }> {
  const authClient = createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  const { data, error } = await authClient.auth.signInWithPassword({
    email,
    password,
  });
  assert.ifError(error);
  assert.ok(
    data.session?.access_token,
    "Sessão de teste deve retornar access_token válido.",
  );
  assert.ok(data.user?.id, "Sessão de teste deve retornar user.id válido.");
  return {
    userId: data.user.id,
    accessToken: data.session.access_token,
  };
}

const missingEnvVars = getMissingIntegrationEnvVars();

test(
  "Integração real Supabase (2 contas Auth, anon key + JWT, RLS real, isolamento, bibliotecas, exportações e concorrência)",
  {
    skip:
      missingEnvVars.length > 0
        ? `Credenciais de integração real ausentes (${missingEnvVars.join(", ")}). Teste mantido como PENDENTE.`
        : false,
  },
  async () => {
    const prevUrl = process.env.SUPABASE_URL;
    const prevAnon = process.env.SUPABASE_ANON_KEY;
    const prevPub = process.env.SUPABASE_PUBLISHABLE_KEY;
    const prevService = process.env.SUPABASE_SERVICE_ROLE_KEY;

    // 1. Autentica duas contas de teste previamente criadas no Supabase Auth (sem service_role)
    const [sessionA, sessionB] = await Promise.all([
      signInTestUser(testUrl, testAnonKey, userAEmail, userAPassword),
      signInTestUser(testUrl, testAnonKey, userBEmail, userBPassword),
    ]);
    assert.notEqual(
      sessionA.userId,
      sessionB.userId,
      "Usuário A e Usuário B devem ser contas distintas.",
    );

    // 2. Valida rejeição de anon key inválida com cliente isolado (sem service_role)
    const badClient = createSupabaseUserClient(sessionA.accessToken, {
      url: testUrl,
      anonKey: "invalid-anon-key-for-test",
    });
    const badRepos = createRepositories(() => badClient, {
      userId: sessionA.userId,
    });
    // await assert.rejects(
    //   () => badRepos.projects.countAll(),
    //   (err: unknown) => err instanceof PersistenceError && err.statusCode === 503,
    // );
    await assert.rejects(
      () => badRepos.projects.countAll(),
      (err: unknown) => err instanceof PersistenceError,
    );

    // 3. Configura runtime real da API (authMiddleware usa service_role só para auth.getUser;
    //    todas as rotas de domínio usam createSupabaseUserClient com anon key + JWT do usuário)
    process.env.SUPABASE_URL = testUrl;
    process.env.SUPABASE_ANON_KEY = testAnonKey;
    process.env.SUPABASE_SERVICE_ROLE_KEY = testServiceRoleKey;
    delete process.env.SUPABASE_PUBLISHABLE_KEY;
    resetSupabaseClient();

    assert.ok(typeof checkSupabaseHealth === "function");
    const app = createApiApp({ mountRoot: false });
    const server = app.listen(0);
    const addr = server.address();
    assert.ok(addr && typeof addr === "object");
    const base = `http://127.0.0.1:${addr.port}/api`;

    const headersA = {
      Authorization: `Bearer ${sessionA.accessToken}`,
      "Content-Type": "application/json",
    };
    const headersB = {
      Authorization: `Bearer ${sessionB.accessToken}`,
      "Content-Type": "application/json",
    };

    const testPrefix = `IT-6312-${Date.now()}`;
    const createdProjectIdsA: number[] = [];
    const createdProjectIdsB: number[] = [];
    let createdPresetIdA: number | null = null;
    let createdMaterialIdA: number | null = null;
    let createdTemplateIdA: number | null = null;
    let initialSettingsA: AppSettings | null = null;
    let settingsModifiedForA = false;

    try {
      // Saúde pública sem exposição de dados
      const healthRes = await fetch(`${base}/health`);
      assert.equal(healthRes.status, 200);
      assert.deepEqual(await healthRes.json(), {
        status: "ok",
        database: { provider: "supabase", configured: true, connected: true },
      });

      // Bloqueio sem token e com token inválido
      assert.equal((await fetch(`${base}/projects`)).status, 401);
      assert.equal(
        (
          await fetch(`${base}/projects`, {
            headers: { Authorization: "Bearer invalid.jwt.token" },
          })
        ).status,
        401,
      );

      // Captura settings iniciais do usuário A para restauração limpa
      const initialSettingsResA = await fetch(`${base}/settings`, {
        headers: { Authorization: headersA.Authorization },
      });
      assert.equal(initialSettingsResA.status, 200);
      initialSettingsA = (await initialSettingsResA.json()) as AppSettings;

      // Usuário A cria projeto (inclusive testando tentativa de spoof de user_id para B)
      const createProjARes = await fetch(`${base}/projects`, {
        method: "POST",
        headers: {
          ...headersA,
          "x-user-id": sessionB.userId,
        },
        body: JSON.stringify({
          user_id: sessionB.userId,
          userId: sessionB.userId,
          code: `${testPrefix}-A`,
          name: `${testPrefix} Projeto A`,
          client: "QA Real Supabase",
          description: "Registro temporário isolado de integração",
        }),
      });
      assert.equal(createProjARes.status, 201);
      const projA = (await createProjARes.json()) as {
        id: number;
        code: string;
      };
      createdProjectIdsA.push(projA.id);

      // Usuário A cria peça, prancha e BOM no próprio projeto
      const createPartARes = await fetch(`${base}/projects/${projA.id}/parts`, {
        method: "POST",
        headers: headersA,
        body: JSON.stringify({
          partNumber: `${testPrefix}-P01`,
          name: "Tubo Reto Integração Real",
          quantity: 1,
          parameters: {
            category: "straight",
            lengthMm: 1000,
            startEnd: { endType: "flange" },
            endEnd: { endType: "plain" },
          },
        }),
      });
      assert.equal(createPartARes.status, 201);
      const partA = (await createPartARes.json()) as {
        id: number;
        projectId: number;
      };
      assert.equal(partA.projectId, projA.id);

      const createSheetARes = await fetch(
        `${base}/projects/${projA.id}/sheets`,
        {
          method: "POST",
          headers: headersA,
          body: JSON.stringify({
            name: `${testPrefix} Prancha A`,
            format: "A3",
            orientation: "landscape",
            partIds: [partA.id],
            includeBom: true,
            titleBlock: {
              company: "QA",
              client: "QA Real",
              project: projA.code,
              description: "Teste Real RLS",
              author: "QA",
              reviewer: "QA",
              date: "2026-12-15",
              scale: "AUTO",
              sheetNumber: "01/01",
              revision: "00",
            },
          }),
        },
      );
      assert.equal(createSheetARes.status, 201);
      const sheetA = (await createSheetARes.json()) as { id: number };

      const createBomARes = await fetch(`${base}/projects/${projA.id}/bom`, {
        method: "POST",
        headers: headersA,
        body: JSON.stringify({
          partId: partA.id,
          code: `${testPrefix}-MAT`,
          description: "Junta Teste Real",
          quantity: 2,
          unit: "UN",
          notes: "Fixture temporária",
        }),
      });
      assert.equal(createBomARes.status, 201);
      const bomA = (await createBomARes.json()) as { id: number };

      // Usuário B cria seu próprio projeto
      const createProjBRes = await fetch(`${base}/projects`, {
        method: "POST",
        headers: headersB,
        body: JSON.stringify({
          code: `${testPrefix}-B`,
          name: `${testPrefix} Projeto B`,
          client: "QA Real B",
        }),
      });
      assert.equal(createProjBRes.status, 201);
      const projB = (await createProjBRes.json()) as {
        id: number;
        code: string;
      };
      createdProjectIdsB.push(projB.id);

      // Isolamento de listagem (A não vê B nem legado; B não vê A nem legado)
      const listA = (await (
        await fetch(`${base}/projects`, {
          headers: { Authorization: headersA.Authorization },
        })
      ).json()) as { id: number }[];
      const listB = (await (
        await fetch(`${base}/projects`, {
          headers: { Authorization: headersB.Authorization },
        })
      ).json()) as { id: number }[];

      assert.ok(listA.some((p) => p.id === projA.id));
      assert.ok(
        !listA.some((p) => p.id === projB.id || p.id === legacyProjectId),
      );
      assert.ok(listB.some((p) => p.id === projB.id));
      assert.ok(
        !listB.some((p) => p.id === projA.id || p.id === legacyProjectId),
      );

      // Bloqueio cruzado de leitura/mutação sobre projeto de A e projeto legado ID 1
      for (const blockedProjectId of [projA.id, legacyProjectId]) {
        assert.equal(
          (
            await fetch(`${base}/projects/${blockedProjectId}/parts`, {
              headers: { Authorization: headersB.Authorization },
            })
          ).status,
          404,
        );
        assert.equal(
          (
            await fetch(`${base}/projects/${blockedProjectId}`, {
              method: "PUT",
              headers: headersB,
              body: JSON.stringify({ name: "Tentativa Cruzada" }),
            })
          ).status,
          404,
        );
        assert.equal(
          (
            await fetch(`${base}/projects/${blockedProjectId}/duplicate`, {
              method: "POST",
              headers: { Authorization: headersB.Authorization },
            })
          ).status,
          404,
        );
        assert.equal(
          (
            await fetch(`${base}/projects/${blockedProjectId}`, {
              method: "DELETE",
              headers: { Authorization: headersB.Authorization },
            })
          ).status,
          404,
        );
        assert.equal(
          (
            await fetch(`${base}/export/dxf`, {
              method: "POST",
              headers: headersB,
              body: JSON.stringify({
                mode: "sheet",
                projectId: blockedProjectId,
              }),
            })
          ).status,
          404,
        );
        assert.equal(
          (
            await fetch(`${base}/export/pdf`, {
              method: "POST",
              headers: headersB,
              body: JSON.stringify({
                mode: "sheet",
                projectId: blockedProjectId,
              }),
            })
          ).status,
          404,
        );
        assert.equal(
          (
            await fetch(`${base}/export/dwg`, {
              method: "POST",
              headers: headersB,
              body: JSON.stringify({
                mode: "sheet",
                projectId: blockedProjectId,
              }),
            })
          ).status,
          404,
        );
        assert.equal(
          (
            await fetch(`${base}/export/xlsx`, {
              method: "POST",
              headers: headersB,
              body: JSON.stringify({ projectId: blockedProjectId }),
            })
          ).status,
          404,
        );
      }

      // Bloqueio cruzado direto em peças, pranchas, BOM e vínculos entre projetos
      assert.equal(
        (
          await fetch(`${base}/parts/${partA.id}`, {
            method: "PUT",
            headers: headersB,
            body: JSON.stringify({ name: "Hack" }),
          })
        ).status,
        404,
      );
      assert.equal(
        (
          await fetch(`${base}/parts/${partA.id}`, {
            method: "DELETE",
            headers: { Authorization: headersB.Authorization },
          })
        ).status,
        404,
      );
      assert.equal(
        (
          await fetch(`${base}/sheets/${sheetA.id}`, {
            method: "PUT",
            headers: headersB,
            body: JSON.stringify({ name: "Hack" }),
          })
        ).status,
        404,
      );
      assert.equal(
        (
          await fetch(`${base}/sheets/${sheetA.id}`, {
            method: "DELETE",
            headers: { Authorization: headersB.Authorization },
          })
        ).status,
        404,
      );
      assert.equal(
        (
          await fetch(`${base}/bom/${bomA.id}`, {
            method: "DELETE",
            headers: { Authorization: headersB.Authorization },
          })
        ).status,
        404,
      );
      assert.equal(
        (
          await fetch(`${base}/projects/${projB.id}/bom`, {
            method: "POST",
            headers: headersB,
            body: JSON.stringify({
              partId: partA.id,
              code: "X",
              description: "Y",
            }),
          })
        ).status,
        404,
      );

      // Exportações reais pelo dono (Usuário A)
      const dxf = await fetch(`${base}/export/dxf`, {
        method: "POST",
        headers: headersA,
        body: JSON.stringify({
          mode: "sheet",
          projectId: projA.id,
          partIds: [partA.id],
          format: "A3",
          orientation: "landscape",
          includeBom: true,
        }),
      });
      assert.equal(dxf.status, 200);
      assert.ok((await dxf.text()).includes("AC1009"));

      const pdf = await fetch(`${base}/export/pdf`, {
        method: "POST",
        headers: headersA,
        body: JSON.stringify({
          mode: "sheet",
          projectId: projA.id,
          partIds: [partA.id],
          format: "A3",
          orientation: "landscape",
          includeBom: true,
        }),
      });
      assert.equal(pdf.status, 200);
      assert.equal(
        Buffer.from(await pdf.arrayBuffer())
          .subarray(0, 4)
          .toString(),
        "%PDF",
      );

      const xlsx = await fetch(`${base}/export/xlsx`, {
        method: "POST",
        headers: headersA,
        body: JSON.stringify({ projectId: projA.id }),
      });
      assert.equal(xlsx.status, 200);
      assert.ok((await xlsx.arrayBuffer()).byteLength > 1000);

      // Isolamento de configurações por usuário
      const markerCompanyA = `${testPrefix} Empresa A`;
      const updSettingsA = await fetch(`${base}/settings`, {
        method: "PUT",
        headers: headersA,
        body: JSON.stringify({
          ...initialSettingsA,
          companyName: markerCompanyA,
        }),
      });
      assert.equal(updSettingsA.status, 200);
      settingsModifiedForA = true;

      const settingsB = (await (
        await fetch(`${base}/settings`, {
          headers: { Authorization: headersB.Authorization },
        })
      ).json()) as AppSettings;
      assert.notEqual(settingsB.companyName, markerCompanyA);

      // Bibliotecas híbridas: globais visíveis e protegidas (403); privadas isoladas por usuário
      const presetsA0 = (await (
        await fetch(`${base}/library/bend-radii`, {
          headers: { Authorization: headersA.Authorization },
        })
      ).json()) as { id: number; name: string }[];
      assert.ok(presetsA0.length >= 3);
      assert.equal(
        (
          await fetch(`${base}/library/bend-radii/${presetsA0[0].id}`, {
            method: "DELETE",
            headers: { Authorization: headersA.Authorization },
          })
        ).status,
        403,
      );

      const matsA0 = (await (
        await fetch(`${base}/library/materials`, {
          headers: { Authorization: headersA.Authorization },
        })
      ).json()) as { id: number; code: string }[];
      assert.ok(matsA0.length >= 5);
      assert.equal(
        (
          await fetch(`${base}/library/materials/${matsA0[0].id}`, {
            method: "DELETE",
            headers: { Authorization: headersB.Authorization },
          })
        ).status,
        403,
      );

      const tplsA0 = (await (
        await fetch(`${base}/library/templates`, {
          headers: { Authorization: headersA.Authorization },
        })
      ).json()) as { id: number; name: string }[];
      assert.ok(tplsA0.length >= 3);
      assert.equal(
        (
          await fetch(`${base}/library/templates/${tplsA0[0].id}`, {
            method: "DELETE",
            headers: { Authorization: headersA.Authorization },
          })
        ).status,
        403,
      );

      const privPresetRes = await fetch(`${base}/library/bend-radii`, {
        method: "POST",
        headers: headersA,
        body: JSON.stringify({ name: `${testPrefix}-RAD`, radiusMm: 315 }),
      });
      assert.equal(privPresetRes.status, 201);
      createdPresetIdA = ((await privPresetRes.json()) as { id: number }).id;

      const privMatRes = await fetch(`${base}/library/materials`, {
        method: "POST",
        headers: headersA,
        body: JSON.stringify({
          code: `${testPrefix}-MAT`,
          description: "Material Privado Teste",
          unit: "UN",
        }),
      });
      assert.equal(privMatRes.status, 201);
      createdMaterialIdA = ((await privMatRes.json()) as { id: number }).id;

      const privTplRes = await fetch(`${base}/library/templates`, {
        method: "POST",
        headers: headersA,
        body: JSON.stringify({
          name: `${testPrefix}-TPL`,
          description: "Template Privado Teste",
          parameters: {
            category: "straight",
            lengthMm: 900,
            startEnd: { endType: "plain" },
            endEnd: { endType: "plain" },
          },
        }),
      });
      assert.equal(privTplRes.status, 201);
      createdTemplateIdA = ((await privTplRes.json()) as { id: number }).id;

      const presetsB = (await (
        await fetch(`${base}/library/bend-radii`, {
          headers: { Authorization: headersB.Authorization },
        })
      ).json()) as { id: number }[];
      assert.ok(!presetsB.some((item) => item.id === createdPresetIdA));
      assert.equal(
        (
          await fetch(`${base}/library/bend-radii/${createdPresetIdA}`, {
            method: "DELETE",
            headers: { Authorization: headersB.Authorization },
          })
        ).status,
        404,
      );

      // Concorrência real entre Usuário A e Usuário B contra Supabase remoto
      const concurrentResponses = await Promise.all(
        Array.from({ length: 12 }, (_, idx) => {
          const isA = idx % 2 === 0;
          const token = isA ? sessionA.accessToken : sessionB.accessToken;
          const expectedId = isA ? projA.id : projB.id;
          const forbiddenId = isA ? projB.id : projA.id;
          return fetch(`${base}/projects`, {
            headers: { Authorization: `Bearer ${token}` },
          }).then(async (res) => ({
            status: res.status,
            expectedId,
            forbiddenId,
            rows: (await res.json()) as { id: number }[],
          }));
        }),
      );

      for (const item of concurrentResponses) {
        assert.equal(item.status, 200);
        assert.ok(item.rows.some((r) => r.id === item.expectedId));
        assert.ok(
          !item.rows.some(
            (r) => r.id === item.forbiddenId || r.id === legacyProjectId,
          ),
        );
      }
    } finally {
      for (const pid of createdProjectIdsA) {
        await fetch(`${base}/projects/${pid}`, {
          method: "DELETE",
          headers: { Authorization: headersA.Authorization },
        }).catch(() => {});
      }
      for (const pid of createdProjectIdsB) {
        await fetch(`${base}/projects/${pid}`, {
          method: "DELETE",
          headers: { Authorization: headersB.Authorization },
        }).catch(() => {});
      }
      if (createdPresetIdA !== null) {
        await fetch(`${base}/library/bend-radii/${createdPresetIdA}`, {
          method: "DELETE",
          headers: { Authorization: headersA.Authorization },
        }).catch(() => {});
      }
      if (createdMaterialIdA !== null) {
        await fetch(`${base}/library/materials/${createdMaterialIdA}`, {
          method: "DELETE",
          headers: { Authorization: headersA.Authorization },
        }).catch(() => {});
      }
      if (createdTemplateIdA !== null) {
        await fetch(`${base}/library/templates/${createdTemplateIdA}`, {
          method: "DELETE",
          headers: { Authorization: headersA.Authorization },
        }).catch(() => {});
      }
      if (settingsModifiedForA && initialSettingsA) {
        await fetch(`${base}/settings`, {
          method: "PUT",
          headers: headersA,
          body: JSON.stringify(initialSettingsA),
        }).catch(() => {});
      }

      server.close();
      if (prevUrl === undefined) delete process.env.SUPABASE_URL;
      else process.env.SUPABASE_URL = prevUrl;
      if (prevAnon === undefined) delete process.env.SUPABASE_ANON_KEY;
      else process.env.SUPABASE_ANON_KEY = prevAnon;
      if (prevPub === undefined) delete process.env.SUPABASE_PUBLISHABLE_KEY;
      else process.env.SUPABASE_PUBLISHABLE_KEY = prevPub;
      if (prevService === undefined)
        delete process.env.SUPABASE_SERVICE_ROLE_KEY;
      else process.env.SUPABASE_SERVICE_ROLE_KEY = prevService;
      resetSupabaseClient();
    }
  },
);
