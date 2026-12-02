import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';

import { exportEntitiesToDxf } from '../cad/dxfExporter.ts';
import type { BomItem, CADLayerName, Entity2D, LayerStyleConfig } from '../cad/types.ts';

const execFileAsync = promisify(execFile);

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [15, 23, 42];
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

export function generatePdfBuffer(
  entities: Entity2D[],
  layers: Record<CADLayerName, LayerStyleConfig>,
  widthMm: number,
  heightMm: number,
): Buffer {
  const orientation = widthMm >= heightMm ? 'landscape' : 'portrait';
  const doc = new jsPDF({
    orientation,
    unit: 'mm',
    format: [widthMm, heightMm],
  });

  // Fundo branco técnico
  doc.setFillColor(255, 255, 255);
  doc.rect(0, 0, widthMm, heightMm, 'F');

  // Converte Y CAD (baixo -> cima) para Y PDF (cima -> baixo)
  const py = (y: number) => heightMm - y;

  for (const ent of entities) {
    const lCfg = layers[ent.layer];
    if (lCfg && !lCfg.visible) continue;
    const [r, g, b] = hexToRgb(lCfg?.colorHex ?? '#1D4ED8');
    doc.setDrawColor(r, g, b);
    doc.setTextColor(r, g, b);
    doc.setLineWidth(Math.max(0.15, lCfg?.lineWidthMm ?? 0.25));

    if (ent.entityType !== 'text') {
      const ltype = ent.visibility === 'hidden' ? 'DASHED' : (lCfg?.lineType ?? 'CONTINUOUS');
      if (ltype === 'DASHED') {
        doc.setLineDashPattern([3, 1.5], 0);
      } else if (ltype === 'DASHDOT') {
        doc.setLineDashPattern([4, 1.2, 0.8, 1.2], 0);
      } else {
        doc.setLineDashPattern([], 0);
      }
    }

    if (ent.entityType === 'line') {
      doc.line(ent.x1, py(ent.y1), ent.x2, py(ent.y2));
    } else if (ent.entityType === 'circle') {
      doc.circle(ent.cx, py(ent.cy), ent.radius, 'S');
    } else if (ent.entityType === 'arc') {
      const startRad = (ent.startAngleDeg * Math.PI) / 180;
      let endRad = (ent.endAngleDeg * Math.PI) / 180;
      if (ent.ccw) {
        while (endRad <= startRad) endRad += 2 * Math.PI;
      } else {
        while (endRad >= startRad) endRad -= 2 * Math.PI;
      }
      const steps = 28;
      let prevX = ent.cx + ent.radius * Math.cos(startRad);
      let prevY = py(ent.cy + ent.radius * Math.sin(startRad));
      for (let i = 1; i <= steps; i++) {
        const t = startRad + ((endRad - startRad) * i) / steps;
        const nx = ent.cx + ent.radius * Math.cos(t);
        const ny = py(ent.cy + ent.radius * Math.sin(t));
        doc.line(prevX, prevY, nx, ny);
        prevX = nx;
        prevY = ny;
      }
    } else if (ent.entityType === 'ellipse') {
      const rot = (ent.rotationDeg * Math.PI) / 180;
      const cosR = Math.cos(rot);
      const sinR = Math.sin(rot);
      const steps = 28;
      let prevX = ent.cx + ent.rx * cosR;
      let prevY = py(ent.cy + ent.rx * sinR);
      for (let i = 1; i <= steps; i++) {
        const t = (2 * Math.PI * i) / steps;
        const lx = ent.rx * Math.cos(t);
        const ly = ent.ry * Math.sin(t);
        const nx = ent.cx + lx * cosR - ly * sinR;
        const ny = py(ent.cy + lx * sinR + ly * cosR);
        doc.line(prevX, prevY, nx, ny);
        prevX = nx;
        prevY = ny;
      }
    } else if (ent.entityType === 'polyline' && ent.points.length >= 2) {
      for (let i = 0; i < ent.points.length - 1; i++) {
        doc.line(ent.points[i][0], py(ent.points[i][1]), ent.points[i + 1][0], py(ent.points[i + 1][1]));
      }
      if (ent.closed && ent.points.length > 2) {
        const last = ent.points[ent.points.length - 1];
        const first = ent.points[0];
        doc.line(last[0], py(last[1]), first[0], py(first[1]));
      }
    } else if (ent.entityType === 'text') {
      doc.setLineDashPattern([], 0);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(Math.max(5.5, ent.height * 2.83));
      const align = ent.align === 'center' ? 'center' : ent.align === 'right' ? 'right' : 'left';
      doc.text(ent.text, ent.x, py(ent.y), {
        align,
        angle: ent.rotationDeg ?? 0,
      });
    }
  }

  const ab = doc.output('arraybuffer');
  return Buffer.from(ab);
}

export function generateBomXlsxBuffer(projectName: string, bomItems: BomItem[]): Buffer {
  const rows = bomItems.map((item, idx) => ({
    Item: idx + 1,
    Código: item.code,
    Descrição: item.description,
    Quantidade: item.quantity,
    Unidade: item.unit,
    Observações: item.notes,
  }));

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(
    rows.length > 0
      ? rows
      : [{ Item: '-', Código: '-', Descrição: 'Nenhum material cadastrado', Quantidade: 0, Unidade: '-', Observações: '' }],
  );
  ws['!cols'] = [{ wch: 8 }, { wch: 16 }, { wch: 42 }, { wch: 14 }, { wch: 10 }, { wch: 32 }];
  XLSX.utils.book_append_sheet(wb, ws, 'Lista de Materiais');
  const out = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  return out;
}

export interface DwgConversionResult {
  available: boolean;
  dwgBuffer?: Buffer;
  converterUsed?: string;
  message?: string;
}

async function commandExists(cmd: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('which', [cmd]);
    const p = stdout.trim();
    return p || null;
  } catch {
    return null;
  }
}

export async function tryConvertDxfToDwg(
  entities: Entity2D[],
  layers: Record<CADLayerName, LayerStyleConfig>,
  widthMm: number,
  heightMm: number,
): Promise<DwgConversionResult> {
  const odaPath = await commandExists('ODAFileConverter');
  const dwg2dxfPath = await commandExists('dwg2dxf');
  const libreDwgConverter = await commandExists('dxf2dwg');

  if (!odaPath && !libreDwgConverter) {
    return {
      available: false,
      message:
        'Nenhum conversor real DXF→DWG (ODA File Converter ou LibreDWG dxf2dwg) está instalado neste ambiente de execução. Por confiabilidade técnica, arquivos DXF nunca são renomeados para .dwg. Baixe o arquivo DXF vetorial válido.',
    };
  }

  const dxfContent = exportEntitiesToDxf(entities, layers, widthMm, heightMm);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-dwg-'));
  const inDir = path.join(tmpDir, 'in');
  const outDir = path.join(tmpDir, 'out');
  fs.mkdirSync(inDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });
  const inFile = path.join(inDir, 'drawing.dxf');
  const outFile = path.join(outDir, 'drawing.dwg');
  fs.writeFileSync(inFile, dxfContent, 'utf-8');

  try {
    if (odaPath) {
      await execFileAsync(odaPath, [inDir, outDir, 'ACAD2018', 'DWG', '0', '1']);
      if (fs.existsSync(outFile)) {
        return {
          available: true,
          dwgBuffer: fs.readFileSync(outFile),
          converterUsed: 'ODAFileConverter',
        };
      }
    } else if (libreDwgConverter) {
      await execFileAsync(libreDwgConverter, ['-o', outFile, inFile]);
      if (fs.existsSync(outFile)) {
        return {
          available: true,
          dwgBuffer: fs.readFileSync(outFile),
          converterUsed: 'LibreDWG dxf2dwg',
        };
      }
    }
    return {
      available: false,
      message: `Conversor encontrado (${odaPath || dwg2dxfPath}), mas não produziu arquivo DWG válido. Utilize a exportação DXF.`,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
