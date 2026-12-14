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
} from './database/errors.ts';
import { checkSupabaseHealth } from './database/supabase.ts';
import { createServices, type ServicesBundle } from './services/index.ts';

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

export function createApiRouter(
  services: ServicesBundle = createServices(),
  healthCheck: () => Promise<{
    configured: boolean;
    connected: boolean;
    restStatus?: number;
    restContentType?: string;
    keyKind?: string;
    urlShape?: {
      isHttps: boolean;
      isSupabaseCoHost: boolean;
      hasRootPathOnly: boolean;
    };
    errorCode?: string;
    technicalCode?: string;
  }> = checkSupabaseHealth,
): express.Router {
  const router = Router();

  router.get(
    '/health',
    asyncHandler(async (_req, res) => {
      const dbHealth = await healthCheck();
      res.json({
        status: 'ok',
        database: {
          provider: 'supabase',
          configured: dbHealth.configured,
          connected: dbHealth.connected,
          ...(dbHealth.restStatus !== undefined ? { restStatus: dbHealth.restStatus } : {}),
          ...(dbHealth.restContentType ? { restContentType: dbHealth.restContentType } : {}),
          ...(dbHealth.keyKind ? { keyKind: dbHealth.keyKind } : {}),
          ...(dbHealth.urlShape ? { urlShape: dbHealth.urlShape } : {}),
          ...(dbHealth.errorCode ? { code: dbHealth.errorCode } : {}),
          ...(dbHealth.technicalCode ? { technicalCode: dbHealth.technicalCode } : {}),
        },
      });
    }),
  );

  router.get(
    '/dashboard',
    asyncHandler(async (_req, res) => {
      const summary = await services.dashboard.getDashboard();
      res.json(summary);
    }),
  );

  // ==================== PROJETOS ====================
  router.get(
    '/projects',
    asyncHandler(async (req, res) => {
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const list = await services.projects.listProjects(search);
      res.json(list);
    }),
  );

  router.post(
    '/projects',
    asyncHandler(async (req, res) => {
      const created = await services.projects.createProject(req.body ?? {});
      res.status(201).json(created);
    }),
  );

  router.put(
    '/projects/:id',
    asyncHandler(async (req, res) => {
      const id = parsePositiveId(req.params.id, 'projeto');
      const updated = await services.projects.updateProject(id, req.body ?? {});
      res.json(updated);
    }),
  );

  router.post(
    '/projects/:id/duplicate',
    asyncHandler(async (req, res) => {
      const id = parsePositiveId(req.params.id, 'projeto');
      const clone = await services.projects.duplicateProject(id);
      res.status(201).json(clone);
    }),
  );

  router.delete(
    '/projects/:id',
    asyncHandler(async (req, res) => {
      const id = parsePositiveId(req.params.id, 'projeto');
      await services.projects.deleteProject(id);
      res.status(204).end();
    }),
  );

  // ==================== PEÇAS ====================
  router.get(
    '/projects/:projectId/parts',
    asyncHandler(async (req, res) => {
      const projectId = parsePositiveId(req.params.projectId, 'projeto');
      const list = await services.parts.listParts(projectId);
      res.json(list);
    }),
  );

  router.post(
    '/projects/:projectId/parts',
    asyncHandler(async (req, res) => {
      const projectId = parsePositiveId(req.params.projectId, 'projeto');
      const created = await services.parts.createPart(projectId, req.body ?? {});
      res.status(201).json(created);
    }),
  );

  router.put(
    '/parts/:id',
    asyncHandler(async (req, res) => {
      const id = parsePositiveId(req.params.id, 'peça');
      const updated = await services.parts.updatePart(id, req.body ?? {});
      res.json(updated);
    }),
  );

  router.delete(
    '/parts/:id',
    asyncHandler(async (req, res) => {
      const id = parsePositiveId(req.params.id, 'peça');
      await services.parts.deletePart(id);
      res.status(204).end();
    }),
  );

  // ==================== MOTOR GEOMÉTRICO ====================
  router.post(
    '/geometry/calculate',
    asyncHandler(async (req, res) => {
      const { parameters, manualDimensionOffsets = {} } = req.body ?? {};
      const result = await services.parts.calculateGeometry(parameters, manualDimensionOffsets);
      res.json(result);
    }),
  );

  // ==================== PRANCHAS ====================
  router.get(
    '/projects/:projectId/sheets',
    asyncHandler(async (req, res) => {
      const projectId = parsePositiveId(req.params.projectId, 'projeto');
      const list = await services.sheets.listSheets(projectId);
      res.json(list);
    }),
  );

  router.post(
    '/projects/:projectId/sheets',
    asyncHandler(async (req, res) => {
      const projectId = parsePositiveId(req.params.projectId, 'projeto');
      const created = await services.sheets.createSheet(projectId, req.body ?? {});
      res.status(201).json(created);
    }),
  );

  router.put(
    '/sheets/:id',
    asyncHandler(async (req, res) => {
      const id = parsePositiveId(req.params.id, 'prancha');
      const updated = await services.sheets.updateSheet(id, req.body ?? {});
      res.json(updated);
    }),
  );

  router.delete(
    '/sheets/:id',
    asyncHandler(async (req, res) => {
      const id = parsePositiveId(req.params.id, 'prancha');
      await services.sheets.deleteSheet(id);
      res.status(204).end();
    }),
  );

  // ==================== LISTA DE MATERIAIS (BOM) ====================
  router.get(
    '/projects/:projectId/bom',
    asyncHandler(async (req, res) => {
      const projectId = parsePositiveId(req.params.projectId, 'projeto');
      const list = await services.bom.listBom(projectId);
      res.json(list);
    }),
  );

  router.post(
    '/projects/:projectId/bom',
    asyncHandler(async (req, res) => {
      const projectId = parsePositiveId(req.params.projectId, 'projeto');
      const created = await services.bom.createBomItem(projectId, req.body ?? {});
      res.status(201).json(created);
    }),
  );

  router.delete(
    '/bom/:id',
    asyncHandler(async (req, res) => {
      const id = parsePositiveId(req.params.id, 'material');
      await services.bom.deleteBomItem(id);
      res.status(204).end();
    }),
  );

  // ==================== BIBLIOTECA ====================
  router.get(
    '/library/bend-radii',
    asyncHandler(async (_req, res) => {
      const list = await services.library.listBendPresets();
      res.json(list);
    }),
  );

  router.post(
    '/library/bend-radii',
    asyncHandler(async (req, res) => {
      const created = await services.library.createBendPreset(req.body ?? {});
      res.status(201).json(created);
    }),
  );

  router.delete(
    '/library/bend-radii/:id',
    asyncHandler(async (req, res) => {
      const id = parsePositiveId(req.params.id, 'preset de raio');
      await services.library.deleteBendPreset(id);
      res.status(204).end();
    }),
  );

  router.get(
    '/library/materials',
    asyncHandler(async (_req, res) => {
      const list = await services.library.listMaterials();
      res.json(list);
    }),
  );

  router.post(
    '/library/materials',
    asyncHandler(async (req, res) => {
      const created = await services.library.createMaterial(req.body ?? {});
      res.status(201).json(created);
    }),
  );

  router.delete(
    '/library/materials/:id',
    asyncHandler(async (req, res) => {
      const id = parsePositiveId(req.params.id, 'material');
      await services.library.deleteMaterial(id);
      res.status(204).end();
    }),
  );

  router.get(
    '/library/templates',
    asyncHandler(async (_req, res) => {
      const list = await services.library.listTemplates();
      res.json(list);
    }),
  );

  router.post(
    '/library/templates',
    asyncHandler(async (req, res) => {
      const created = await services.library.createTemplate(req.body ?? {});
      res.status(201).json(created);
    }),
  );

  router.delete(
    '/library/templates/:id',
    asyncHandler(async (req, res) => {
      const id = parsePositiveId(req.params.id, 'modelo');
      await services.library.deleteTemplate(id);
      res.status(204).end();
    }),
  );

  // ==================== CONFIGURAÇÕES ====================
  router.get(
    '/settings',
    asyncHandler(async (_req, res) => {
      const settings = await services.settings.getSettings();
      res.json(settings);
    }),
  );

  router.put(
    '/settings',
    asyncHandler(async (req, res) => {
      const saved = await services.settings.updateSettings(req.body);
      res.json(saved);
    }),
  );

  // ==================== EXPORTAÇÕES CAD / PDF / XLSX / DWG ====================
  router.post(
    '/export/dxf',
    asyncHandler(async (req, res) => {
      const { content, filename } = await services.exports.exportDxf(req.body ?? {});
      res.setHeader('Content-Type', 'application/dxf; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(content);
    }),
  );

  router.post(
    '/export/pdf',
    asyncHandler(async (req, res) => {
      const { buffer, filename } = await services.exports.exportPdf(req.body ?? {});
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buffer);
    }),
  );

  router.post(
    '/export/dwg',
    asyncHandler(async (req, res) => {
      const result = await services.exports.exportDwg(req.body ?? {});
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
      const { buffer, filename } = await services.exports.exportXlsx(req.body ?? {});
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

export const apiRouter: express.Router = createApiRouter();
