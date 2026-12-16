import express, {
  Router,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import {
  DomainError,
  PersistenceError,
  sanitizeTechnicalMessage,
  type PersistenceErrorCode,
} from './database/errors.ts';
import {
  checkSupabaseHealth,
  createSupabaseUserClient,
  type HealthCheckStage,
} from './database/supabase.ts';
import {
  createAuthMiddleware,
  getRequestAuth,
  type RequestAuthContext,
  type VerifyAccessTokenFn,
} from './middleware/auth.ts';
import { createRepositories } from './repositories/index.ts';
import { createServices, type ServicesBundle } from './services/index.ts';

export interface ApiRouterOptions {
  verifyAccessToken?: VerifyAccessTokenFn;
  createRequestServices?: (auth: RequestAuthContext) => ServicesBundle;
  healthCheck?: () => Promise<{
    configured: boolean;
    connected: boolean;
    errorCode?: string;
    failedCheck?: string;
  }>;
}

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>,
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function parsePositiveId(raw: string, label: string): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    throw new DomainError(400, `Identificador de ${label} inválido.`);
  }
  return id;
}

const CONTROLLED_HEALTH_ERROR_CODES: ReadonlySet<string> = new Set<PersistenceErrorCode>([
  'CONFIG_MISSING',
  'CONNECTION_ERROR',
  'AUTH_INVALID',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'TABLE_MISSING',
  'NOT_FOUND',
  'FOREIGN_KEY_VIOLATION',
  'UNIQUE_VIOLATION',
  'CHECK_VIOLATION',
  'TIMEOUT',
  'CONVERSION_ERROR',
  'QUERY_FAILED',
]);

function resolveControlledHealthErrorCode(dbHealth: {
  configured: boolean;
  connected: boolean;
  errorCode?: string;
}): PersistenceErrorCode | undefined {
  if (dbHealth.connected) {
    return undefined;
  }
  if (dbHealth.errorCode && CONTROLLED_HEALTH_ERROR_CODES.has(dbHealth.errorCode)) {
    return dbHealth.errorCode as PersistenceErrorCode;
  }
  return dbHealth.configured ? 'CONNECTION_ERROR' : 'CONFIG_MISSING';
}

function resolveControlledHealthFailedCheck(dbHealth: {
  connected: boolean;
  failedCheck?: string;
}): HealthCheckStage | undefined {
  if (dbHealth.connected) {
    return undefined;
  }
  if (dbHealth.failedCheck === 'public_key' || dbHealth.failedCheck === 'admin_key') {
    return dbHealth.failedCheck;
  }
  return undefined;
}

function createDefaultRequestServices(auth: RequestAuthContext): ServicesBundle {
  const userClient = createSupabaseUserClient(auth.accessToken);
  const repos = createRepositories(() => userClient, { userId: auth.user.id });
  return createServices(repos);
}

export function createApiRouter(options: ApiRouterOptions = {}): express.Router {
  const router = Router();
  const healthCheck = options.healthCheck ?? checkSupabaseHealth;
  const authMiddleware = createAuthMiddleware(options.verifyAccessToken);
  const createRequestServices = options.createRequestServices ?? createDefaultRequestServices;
  const requestServicesStore = new WeakMap<Request, ServicesBundle>();

  const getRequestServices = (req: Request): ServicesBundle => {
    const services = requestServicesStore.get(req);
    if (!services) {
      throw new PersistenceError(
        'UNAUTHORIZED',
        401,
        'Contexto de serviço autenticado ausente na requisição.',
        'UNAUTHORIZED',
      );
    }
    return services;
  };

  // ==================== ROTA PÚBLICA DE SAÚDE ====================
  router.get(
    '/health',
    asyncHandler(async (_req, res) => {
      const dbHealth = await healthCheck();
      const errorCode = resolveControlledHealthErrorCode(dbHealth);
      const failedCheck = resolveControlledHealthFailedCheck(dbHealth);
      res.json({
        status: 'ok',
        database: {
          provider: 'supabase',
          configured: dbHealth.configured,
          connected: dbHealth.connected,
          ...(errorCode ? { errorCode } : {}),
          ...(failedCheck ? { failedCheck } : {}),
        },
      });
    }),
  );

  // ==================== AUTENTICAÇÃO E ESCOPO POR REQUISIÇÃO ====================
  router.use(authMiddleware);

  router.use((req, _res, next) => {
    try {
      const auth = getRequestAuth(req);
      const services = createRequestServices(auth);
      requestServicesStore.set(req, services);
      next();
    } catch (err) {
      next(err);
    }
  });

  // ==================== DASHBOARD ====================
  router.get(
    '/dashboard',
    asyncHandler(async (req, res) => {
      const summary = await getRequestServices(req).dashboard.getDashboard();
      res.json(summary);
    }),
  );

  // ==================== PROJETOS ====================
  router.get(
    '/projects',
    asyncHandler(async (req, res) => {
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const list = await getRequestServices(req).projects.listProjects(search);
      res.json(list);
    }),
  );

  router.post(
    '/projects',
    asyncHandler(async (req, res) => {
      const created = await getRequestServices(req).projects.createProject(req.body ?? {});
      res.status(201).json(created);
    }),
  );

  router.put(
    '/projects/:id',
    asyncHandler(async (req, res) => {
      const id = parsePositiveId(req.params.id, 'projeto');
      const updated = await getRequestServices(req).projects.updateProject(id, req.body ?? {});
      res.json(updated);
    }),
  );

  router.post(
    '/projects/:id/duplicate',
    asyncHandler(async (req, res) => {
      const id = parsePositiveId(req.params.id, 'projeto');
      const clone = await getRequestServices(req).projects.duplicateProject(id);
      res.status(201).json(clone);
    }),
  );

  router.delete(
    '/projects/:id',
    asyncHandler(async (req, res) => {
      const id = parsePositiveId(req.params.id, 'projeto');
      await getRequestServices(req).projects.deleteProject(id);
      res.status(204).end();
    }),
  );

  // ==================== PEÇAS ====================
  router.get(
    '/projects/:projectId/parts',
    asyncHandler(async (req, res) => {
      const projectId = parsePositiveId(req.params.projectId, 'projeto');
      const list = await getRequestServices(req).parts.listParts(projectId);
      res.json(list);
    }),
  );

  router.post(
    '/projects/:projectId/parts',
    asyncHandler(async (req, res) => {
      const projectId = parsePositiveId(req.params.projectId, 'projeto');
      const created = await getRequestServices(req).parts.createPart(projectId, req.body ?? {});
      res.status(201).json(created);
    }),
  );

  router.put(
    '/parts/:id',
    asyncHandler(async (req, res) => {
      const id = parsePositiveId(req.params.id, 'peça');
      const updated = await getRequestServices(req).parts.updatePart(id, req.body ?? {});
      res.json(updated);
    }),
  );

  router.delete(
    '/parts/:id',
    asyncHandler(async (req, res) => {
      const id = parsePositiveId(req.params.id, 'peça');
      await getRequestServices(req).parts.deletePart(id);
      res.status(204).end();
    }),
  );

  // ==================== MOTOR GEOMÉTRICO ====================
  router.post(
    '/geometry/calculate',
    asyncHandler(async (req, res) => {
      const { parameters, manualDimensionOffsets = {} } = req.body ?? {};
      const result = await getRequestServices(req).parts.calculateGeometry(
        parameters,
        manualDimensionOffsets,
      );
      res.json(result);
    }),
  );

  // ==================== PRANCHAS ====================
  router.get(
    '/projects/:projectId/sheets',
    asyncHandler(async (req, res) => {
      const projectId = parsePositiveId(req.params.projectId, 'projeto');
      const list = await getRequestServices(req).sheets.listSheets(projectId);
      res.json(list);
    }),
  );

  router.post(
    '/projects/:projectId/sheets',
    asyncHandler(async (req, res) => {
      const projectId = parsePositiveId(req.params.projectId, 'projeto');
      const created = await getRequestServices(req).sheets.createSheet(projectId, req.body ?? {});
      res.status(201).json(created);
    }),
  );

  router.put(
    '/sheets/:id',
    asyncHandler(async (req, res) => {
      const id = parsePositiveId(req.params.id, 'prancha');
      const updated = await getRequestServices(req).sheets.updateSheet(id, req.body ?? {});
      res.json(updated);
    }),
  );

  router.delete(
    '/sheets/:id',
    asyncHandler(async (req, res) => {
      const id = parsePositiveId(req.params.id, 'prancha');
      await getRequestServices(req).sheets.deleteSheet(id);
      res.status(204).end();
    }),
  );

  // ==================== LISTA DE MATERIAIS (BOM) ====================
  router.get(
    '/projects/:projectId/bom',
    asyncHandler(async (req, res) => {
      const projectId = parsePositiveId(req.params.projectId, 'projeto');
      const list = await getRequestServices(req).bom.listBom(projectId);
      res.json(list);
    }),
  );

  router.post(
    '/projects/:projectId/bom',
    asyncHandler(async (req, res) => {
      const projectId = parsePositiveId(req.params.projectId, 'projeto');
      const created = await getRequestServices(req).bom.createBomItem(projectId, req.body ?? {});
      res.status(201).json(created);
    }),
  );

  router.delete(
    '/bom/:id',
    asyncHandler(async (req, res) => {
      const id = parsePositiveId(req.params.id, 'material');
      await getRequestServices(req).bom.deleteBomItem(id);
      res.status(204).end();
    }),
  );

  // ==================== BIBLIOTECA ====================
  router.get(
    '/library/bend-radii',
    asyncHandler(async (req, res) => {
      const list = await getRequestServices(req).library.listBendPresets();
      res.json(list);
    }),
  );

  router.post(
    '/library/bend-radii',
    asyncHandler(async (req, res) => {
      const created = await getRequestServices(req).library.createBendPreset(req.body ?? {});
      res.status(201).json(created);
    }),
  );

  router.delete(
    '/library/bend-radii/:id',
    asyncHandler(async (req, res) => {
      const id = parsePositiveId(req.params.id, 'preset de raio');
      await getRequestServices(req).library.deleteBendPreset(id);
      res.status(204).end();
    }),
  );

  router.get(
    '/library/materials',
    asyncHandler(async (req, res) => {
      const list = await getRequestServices(req).library.listMaterials();
      res.json(list);
    }),
  );

  router.post(
    '/library/materials',
    asyncHandler(async (req, res) => {
      const created = await getRequestServices(req).library.createMaterial(req.body ?? {});
      res.status(201).json(created);
    }),
  );

  router.delete(
    '/library/materials/:id',
    asyncHandler(async (req, res) => {
      const id = parsePositiveId(req.params.id, 'material');
      await getRequestServices(req).library.deleteMaterial(id);
      res.status(204).end();
    }),
  );

  router.get(
    '/library/templates',
    asyncHandler(async (req, res) => {
      const list = await getRequestServices(req).library.listTemplates();
      res.json(list);
    }),
  );

  router.post(
    '/library/templates',
    asyncHandler(async (req, res) => {
      const created = await getRequestServices(req).library.createTemplate(req.body ?? {});
      res.status(201).json(created);
    }),
  );

  router.delete(
    '/library/templates/:id',
    asyncHandler(async (req, res) => {
      const id = parsePositiveId(req.params.id, 'modelo');
      await getRequestServices(req).library.deleteTemplate(id);
      res.status(204).end();
    }),
  );

  // ==================== CONFIGURAÇÕES ====================
  router.get(
    '/settings',
    asyncHandler(async (req, res) => {
      const settings = await getRequestServices(req).settings.getSettings();
      res.json(settings);
    }),
  );

  router.put(
    '/settings',
    asyncHandler(async (req, res) => {
      const saved = await getRequestServices(req).settings.updateSettings(req.body);
      res.json(saved);
    }),
  );

  // ==================== EXPORTAÇÕES CAD / PDF / XLSX / DWG ====================
  router.post(
    '/export/dxf',
    asyncHandler(async (req, res) => {
      const { content, filename } = await getRequestServices(req).exports.exportDxf(req.body ?? {});
      res.setHeader('Content-Type', 'application/dxf; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(content);
    }),
  );

  router.post(
    '/export/pdf',
    asyncHandler(async (req, res) => {
      const { buffer, filename } = await getRequestServices(req).exports.exportPdf(req.body ?? {});
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buffer);
    }),
  );

  router.post(
    '/export/dwg',
    asyncHandler(async (req, res) => {
      const result = await getRequestServices(req).exports.exportDwg(req.body ?? {});
      if (!result.available || !result.dwgBuffer) {
        res.status(422).json({
          available: false,
          message: result.message,
          dxfFallbackAvailable: true,
        });
        return;
      }
      res.setHeader('Content-Type', 'application/acad');
      res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
      res.send(result.dwgBuffer);
    }),
  );

  router.post(
    '/export/xlsx',
    asyncHandler(async (req, res) => {
      const { buffer, filename } = await getRequestServices(req).exports.exportXlsx(req.body ?? {});
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buffer);
    }),
  );

  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof DomainError) {
      res.status(err.statusCode).json({
        message: err.message,
        ...(err.issues ? { issues: err.issues } : {}),
      });
      return;
    }

    if (err instanceof PersistenceError) {
      if (err.statusCode >= 500) {
        console.error(
          `[API PersistenceError] code=${err.code} technical=${err.technicalCode ?? 'n/a'}`,
        );
      }
      res.status(err.statusCode).json({
        code: err.code,
        message: err.message,
      });
      return;
    }

    const safeDetail = err instanceof Error ? sanitizeTechnicalMessage(err.message) : 'unknown';
    console.error(`[API UnhandledError] ${safeDetail}`);
    res.status(500).json({
      message: 'Erro interno inesperado ao processar a requisição.',
    });
  });

  return router;
}
