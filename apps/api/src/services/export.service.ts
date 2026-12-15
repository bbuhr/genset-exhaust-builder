import {
  buildTechnicalSheet,
  calculatePartGeometry,
  exportEntitiesToDxf,
} from '@genset/cad-core';
import type {
  AppSettings,
  Entity2D,
  PartParameters,
  SheetFormat,
  TitleBlockData,
} from '@genset/contracts';
import { DomainError } from '../database/errors.ts';
import { generateBomXlsxBuffer, generatePdfBuffer, tryConvertDxfToDwg } from '../exporters.ts';
import type { RepositoriesBundle } from '../repositories/index.ts';

function nowIso(): string {
  return new Date().toISOString();
}

export class ExportService {
  constructor(private readonly repos: RepositoriesBundle) {}

  private async buildDrawingEntitiesFromPayload(body: Record<string, unknown>): Promise<{
    entities: Entity2D[];
    widthMm: number;
    heightMm: number;
    appSettings: AppSettings;
  }> {
    const [appSettings, presetMap] = await Promise.all([
      this.repos.settings.getAppSettings(),
      this.repos.presets.getRadiusMap(),
    ]);

    if (body.mode === 'part') {
      if (!body.parameters) {
        throw new DomainError(400, 'Parâmetros da peça não informados para exportação.');
      }
      const calc = calculatePartGeometry(body.parameters as PartParameters, {
        representation: appSettings.representation,
        dimensioning: appSettings.dimensioning,
        presetRadiusMap: presetMap,
        manualDimensionOffsets: (body.dimensionOffsets as Record<string, number>) ?? {},
      });
      if (!calc.valid || !calc.geometry) {
        throw new DomainError(422, 'Geometria inválida para exportação.', calc.issues);
      }
      const view = (
        typeof body.view === 'string' ? body.view : 'FRONT'
      ) as keyof typeof calc.geometry.projections;
      const proj = calc.geometry.projections[view] ?? calc.geometry.projections.FRONT;
      const entities = [...proj.entities, ...proj.dimensions.flatMap((d) => d.entities)];
      const w = Math.max(400, proj.boundingBox.width + 200);
      const h = Math.max(300, proj.boundingBox.height + 200);
      const dx = -proj.boundingBox.minX + 100;
      const dy = -proj.boundingBox.minY + 100;
      const shifted = entities.map((e) => {
        if (e.entityType === 'line') {
          return { ...e, x1: e.x1 + dx, y1: e.y1 + dy, x2: e.x2 + dx, y2: e.y2 + dy };
        }
        if (e.entityType === 'circle' || e.entityType === 'arc' || e.entityType === 'ellipse') {
          return { ...e, cx: e.cx + dx, cy: e.cy + dy };
        }
        if (e.entityType === 'polyline') {
          return {
            ...e,
            points: e.points.map(([px, py]) => [px + dx, py + dy] as [number, number]),
          };
        }
        return { ...e, x: e.x + dx, y: e.y + dy };
      });
      return { entities: shifted, widthMm: w, heightMm: h, appSettings };
    }

    const projectId = Number(body.projectId);
    if (!Number.isInteger(projectId) || projectId <= 0) {
      throw new DomainError(400, 'Identificador de projeto inválido.');
    }
    const project = await this.repos.projects.findById(projectId);
    if (!project) {
      throw new DomainError(404, 'Projeto não encontrado.');
    }

    const partIds = Array.isArray(body.partIds) ? body.partIds.map(Number) : [];
    const [allParts, bomItems] = await Promise.all([
      this.repos.parts.listByProject(projectId),
      this.repos.bom.listByProject(projectId),
    ]);
    const parts = allParts.filter((p) => (partIds.length > 0 ? partIds.includes(p.id) : true));

    const built = buildTechnicalSheet({
      format: (body.format as SheetFormat) || 'A3',
      orientation: body.orientation === 'portrait' ? 'portrait' : 'landscape',
      parts,
      bomItems,
      includeBom: body.includeBom !== false,
      titleBlock: (body.titleBlock as TitleBlockData) || {
        company: appSettings.companyName,
        client: '',
        project: '',
        description: '',
        author: appSettings.defaultAuthor,
        reviewer: appSettings.defaultReviewer,
        date: nowIso().slice(0, 10),
        scale: 'AUTO',
        sheetNumber: '01/01',
        revision: '00',
      },
      appSettings,
      presetRadiusMap: presetMap,
    });

    return {
      entities: built.entities,
      widthMm: built.widthMm,
      heightMm: built.heightMm,
      appSettings,
    };
  }

  async exportDxf(body: Record<string, unknown>): Promise<{ content: string; filename: string }> {
    const built = await this.buildDrawingEntitiesFromPayload(body);
    const content = exportEntitiesToDxf(
      built.entities,
      built.appSettings.layers,
      built.widthMm,
      built.heightMm,
    );
    const filename =
      typeof body.filename === 'string' ? body.filename : 'desenho_escapamento.dxf';
    return { content, filename };
  }

  async exportPdf(body: Record<string, unknown>): Promise<{ buffer: Buffer; filename: string }> {
    const built = await this.buildDrawingEntitiesFromPayload(body);
    const buffer = generatePdfBuffer(
      built.entities,
      built.appSettings.layers,
      built.widthMm,
      built.heightMm,
    );
    const filename =
      typeof body.filename === 'string' ? body.filename : 'prancha_escapamento.pdf';
    return { buffer, filename };
  }

  async exportDwg(body: Record<string, unknown>) {
    const built = await this.buildDrawingEntitiesFromPayload(body);
    const result = await tryConvertDxfToDwg(
      built.entities,
      built.appSettings.layers,
      built.widthMm,
      built.heightMm,
    );
    const filename =
      typeof body.filename === 'string' ? body.filename : 'desenho_escapamento.dwg';
    return { ...result, filename };
  }

  async exportXlsx(body: Record<string, unknown>): Promise<{ buffer: Buffer; filename: string }> {
    const projectId = Number(body.projectId);
    if (!Number.isInteger(projectId) || projectId <= 0) {
      throw new DomainError(400, 'Identificador de projeto inválido.');
    }
    const [proj, bomItems] = await Promise.all([
      this.repos.projects.findById(projectId),
      this.repos.bom.listByProject(projectId),
    ]);
    if (!proj) {
      throw new DomainError(404, 'Projeto não encontrado.');
    }
    const buffer = generateBomXlsxBuffer(proj.name, bomItems);
    const filename =
      typeof body.filename === 'string' ? body.filename : 'lista_materiais.xlsx';
    return { buffer, filename };
  }
}
