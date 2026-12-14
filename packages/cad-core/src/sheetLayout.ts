import { calculatePartGeometry } from './engine.ts';
import { round4 } from './math3d.ts';
import type {
  AppSettings,
  BomItem,
  Entity2D,
  PartRecord,
  Projection2D,
  SheetFormat,
  TitleBlockData,
} from './types.ts';

export const SHEET_DIMENSIONS_MM: Record<SheetFormat, { width: number; height: number }> = {
  A4: { width: 297, height: 210 },
  A3: { width: 420, height: 297 },
  A2: { width: 594, height: 420 },
  A1: { width: 841, height: 594 },
  A0: { width: 1189, height: 841 },
};

export interface BuiltSheetDrawing {
  widthMm: number;
  heightMm: number;
  scaleLabel: string;
  entities: Entity2D[];
  validPartsCount: number;
  partTitles: string[];
}

function transformEntity(
  ent: Entity2D,
  scale: number,
  dx: number,
  dy: number,
): Entity2D {
  const tx = (x: number) => round4(x * scale + dx);
  const ty = (y: number) => round4(y * scale + dy);

  if (ent.entityType === 'line') {
    return {
      ...ent,
      x1: tx(ent.x1),
      y1: ty(ent.y1),
      x2: tx(ent.x2),
      y2: ty(ent.y2),
    };
  }
  if (ent.entityType === 'circle') {
    return {
      ...ent,
      cx: tx(ent.cx),
      cy: ty(ent.cy),
      radius: round4(ent.radius * scale),
    };
  }
  if (ent.entityType === 'arc') {
    return {
      ...ent,
      cx: tx(ent.cx),
      cy: ty(ent.cy),
      radius: round4(ent.radius * scale),
    };
  }
  if (ent.entityType === 'ellipse') {
    return {
      ...ent,
      cx: tx(ent.cx),
      cy: ty(ent.cy),
      rx: round4(ent.rx * scale),
      ry: round4(ent.ry * scale),
    };
  }
  if (ent.entityType === 'polyline') {
    return {
      ...ent,
      points: ent.points.map(([px, py]) => [tx(px), ty(py)]),
    };
  }
  return {
    ...ent,
    x: tx(ent.x),
    y: ty(ent.y),
    height: round4(Math.max(2.2, ent.height * scale)),
  };
}

function addRect(
  entities: Entity2D[],
  layer: Entity2D['layer'],
  x: number,
  y: number,
  w: number,
  h: number,
) {
  entities.push({
    entityType: 'polyline',
    layer,
    points: [
      [round4(x), round4(y)],
      [round4(x + w), round4(y)],
      [round4(x + w), round4(y + h)],
      [round4(x), round4(y + h)],
    ],
    closed: true,
    visibility: 'visible',
  });
}

function addLine(
  entities: Entity2D[],
  layer: Entity2D['layer'],
  x1: number,
  y1: number,
  x2: number,
  y2: number,
) {
  entities.push({
    entityType: 'line',
    layer,
    x1: round4(x1),
    y1: round4(y1),
    x2: round4(x2),
    y2: round4(y2),
    visibility: 'visible',
  });
}

function addText(
  entities: Entity2D[],
  layer: Entity2D['layer'],
  x: number,
  y: number,
  text: string,
  height: number,
  align: 'left' | 'center' | 'right' = 'left',
) {
  if (!text) return;
  entities.push({
    entityType: 'text',
    layer,
    x: round4(x),
    y: round4(y),
    text,
    height: round4(height),
    rotationDeg: 0,
    align,
  });
}

export function buildTechnicalSheet(params: {
  format: SheetFormat;
  orientation: 'landscape' | 'portrait';
  parts: PartRecord[];
  bomItems: BomItem[];
  includeBom: boolean;
  titleBlock: TitleBlockData;
  appSettings: AppSettings;
  presetRadiusMap: Record<number, number>;
}): BuiltSheetDrawing {
  const base = SHEET_DIMENSIONS_MM[params.format];
  const widthMm = params.orientation === 'landscape' ? base.width : base.height;
  const heightMm = params.orientation === 'landscape' ? base.height : base.width;
  const entities: Entity2D[] = [];

  // 1. Moldura dupla verde + marcas de zona (fiel à prancha de referência)
  const outerMargin = 8;
  const innerMargin = 14;
  addRect(entities, 'MOLDURA', outerMargin, outerMargin, widthMm - outerMargin * 2, heightMm - outerMargin * 2);
  addRect(entities, 'MOLDURA', innerMargin, innerMargin, widthMm - innerMargin * 2, heightMm - innerMargin * 2);

  const cols = 6;
  const rows = 4;
  const workW = widthMm - innerMargin * 2;
  const workH = heightMm - innerMargin * 2;
  for (let c = 1; c < cols; c++) {
    const x = innerMargin + (workW * c) / cols;
    addLine(entities, 'MOLDURA', x, outerMargin, x, innerMargin);
    addLine(entities, 'MOLDURA', x, heightMm - innerMargin, x, heightMm - outerMargin);
  }
  for (let c = 0; c < cols; c++) {
    const cx = innerMargin + (workW * (c + 0.5)) / cols;
    addText(entities, 'MOLDURA', cx, outerMargin + 1.8, String(c + 1), 2.8, 'center');
    addText(entities, 'MOLDURA', cx, heightMm - innerMargin + 1.8, String(c + 1), 2.8, 'center');
  }
  const rowLetters = ['D', 'C', 'B', 'A'];
  for (let r = 1; r < rows; r++) {
    const y = innerMargin + (workH * r) / rows;
    addLine(entities, 'MOLDURA', outerMargin, y, innerMargin, y);
    addLine(entities, 'MOLDURA', widthMm - innerMargin, y, widthMm - outerMargin, y);
  }
  for (let r = 0; r < rows; r++) {
    const cy = innerMargin + (workH * (r + 0.5)) / rows;
    addText(entities, 'MOLDURA', outerMargin + 3, cy - 1.2, rowLetters[r], 2.8, 'center');
    addText(entities, 'MOLDURA', widthMm - innerMargin + 3, cy - 1.2, rowLetters[r], 2.8, 'center');
  }

  // 2. Carimbo técnico (canto inferior direito da área útil)
  const tbW = Math.min(180, workW * 0.48);
  const tbH = 44;
  const tbX = widthMm - innerMargin - tbW;
  const tbY = innerMargin;
  addRect(entities, 'MOLDURA', tbX, tbY, tbW, tbH);

  // Divisórias internas do carimbo
  const logoW = 36;
  addLine(entities, 'MOLDURA', tbX + logoW, tbY, tbX + logoW, tbY + tbH);
  addLine(entities, 'MOLDURA', tbX + logoW, tbY + 33, tbX + tbW, tbY + 33);
  addLine(entities, 'MOLDURA', tbX + logoW, tbY + 22, tbX + tbW, tbY + 22);
  addLine(entities, 'MOLDURA', tbX + logoW, tbY + 11, tbX + tbW, tbY + 11);
  addLine(entities, 'MOLDURA', tbX + tbW - 44, tbY, tbX + tbW - 44, tbY + 22);
  addLine(entities, 'MOLDURA', tbX + tbW - 22, tbY, tbX + tbW - 22, tbY + 11);

  if (!params.titleBlock.logoDataUrl) {
    addText(entities, 'ANOTACOES', tbX + logoW / 2, tbY + tbH / 2 - 1, 'LOGOTIPO', 2.6, 'center');
  }

  const tb = params.titleBlock;
  addText(entities, 'IDENTIFICACAO', tbX + logoW + 3, tbY + 38.5, 'EMPRESA:', 2.0, 'left');
  addText(entities, 'IDENTIFICACAO', tbX + logoW + 3, tbY + 34.5, tb.company || 'Não informada', 2.8, 'left');

  addText(entities, 'IDENTIFICACAO', tbX + logoW + 3, tbY + 28, 'PROJETO / DESCRIÇÃO:', 2.0, 'left');
  addText(
    entities,
    'IDENTIFICACAO',
    tbX + logoW + 3,
    tbY + 23.8,
    `${tb.project || ''} ${tb.description ? `— ${tb.description}` : ''}`.trim(),
    2.6,
    'left',
  );

  addText(entities, 'IDENTIFICACAO', tbX + logoW + 3, tbY + 17.2, 'CLIENTE:', 2.0, 'left');
  addText(entities, 'IDENTIFICACAO', tbX + logoW + 3, tbY + 13.0, tb.client || '-', 2.5, 'left');

  addText(entities, 'IDENTIFICACAO', tbX + logoW + 3, tbY + 6.5, `DES: ${tb.author || '-'}`, 2.2, 'left');
  addText(entities, 'IDENTIFICACAO', tbX + logoW + 3, tbY + 2.2, `CONF: ${tb.reviewer || '-'} | DATA: ${tb.date || '-'}`, 2.0, 'left');

  addText(entities, 'IDENTIFICACAO', tbX + tbW - 41, tbY + 17.2, 'ESCALA:', 2.0, 'left');
  addText(entities, 'IDENTIFICACAO', tbX + tbW - 41, tbY + 13.0, tb.scale || 'AUTO', 2.6, 'left');

  addText(entities, 'IDENTIFICACAO', tbX + tbW - 41, tbY + 6.5, 'PRANCHA:', 2.0, 'left');
  addText(entities, 'IDENTIFICACAO', tbX + tbW - 41, tbY + 2.2, tb.sheetNumber || '01', 2.8, 'left');

  addText(entities, 'IDENTIFICACAO', tbX + tbW - 19, tbY + 6.5, 'REV:', 2.0, 'left');
  addText(entities, 'IDENTIFICACAO', tbX + tbW - 19, tbY + 2.2, tb.revision || '00', 2.8, 'left');

  // 3. Lista de Materiais (BOM) acima do carimbo quando habilitada e houver itens
  let bomReservedHeight = tbH + 6;
  if (params.includeBom && params.bomItems.length > 0) {
    const rowH = 6.5;
    const headerH = 8;
    const bomW = tbW;
    const bomH = headerH + params.bomItems.length * rowH;
    const bomX = tbX;
    const bomY = tbY + tbH + 3;
    addRect(entities, 'MOLDURA', bomX, bomY, bomW, bomH);
    addText(entities, 'IDENTIFICACAO', bomX + bomW / 2, bomY + bomH - 5.2, 'LISTA DE MATERIAIS', 2.6, 'center');
    addLine(entities, 'MOLDURA', bomX, bomY + bomH - headerH, bomX + bomW, bomY + bomH - headerH);

    // Colunas: Código (26) | Descrição | Qtd (16) | Un (16)
    const c1 = bomX + 26;
    const c2 = bomX + bomW - 32;
    const c3 = bomX + bomW - 16;
    addLine(entities, 'MOLDURA', c1, bomY, c1, bomY + bomH - headerH);
    addLine(entities, 'MOLDURA', c2, bomY, c2, bomY + bomH - headerH);
    addLine(entities, 'MOLDURA', c3, bomY, c3, bomY + bomH - headerH);

    params.bomItems.forEach((item, idx) => {
      const yRow = bomY + bomH - headerH - (idx + 1) * rowH;
      if (idx < params.bomItems.length - 1) {
        addLine(entities, 'MOLDURA', bomX, yRow, bomX + bomW, yRow);
      }
      addText(entities, 'ANOTACOES', bomX + 2, yRow + 2, item.code, 2.1, 'left');
      addText(entities, 'ANOTACOES', c1 + 2, yRow + 2, item.description.slice(0, 38), 2.1, 'left');
      addText(entities, 'ANOTACOES', c2 + 8, yRow + 2, String(item.quantity), 2.1, 'center');
      addText(entities, 'ANOTACOES', c3 + 8, yRow + 2, item.unit, 2.1, 'center');
    });
    bomReservedHeight = tbH + bomH + 10;
  }

  // 4. Distribuição automática das peças selecionadas na área de desenho
  const drawLeft = innerMargin + 8;
  const drawBottom = innerMargin + bomReservedHeight;
  const drawTop = heightMm - innerMargin - 8;
  const drawRight = widthMm - innerMargin - 8;
  const drawW = Math.max(80, drawRight - drawLeft);
  const drawH = Math.max(60, drawTop - drawBottom);

  const validEntries: {
    part: PartRecord;
    views: Projection2D[];
  }[] = [];

  for (const part of params.parts) {
    const calc = calculatePartGeometry(part.parameters, {
      representation: params.appSettings.representation,
      dimensioning: params.appSettings.dimensioning,
      presetRadiusMap: params.presetRadiusMap,
      manualDimensionOffsets: part.dimensionOffsets,
    });
    if (!calc.valid || !calc.geometry) continue;
    const orthoViews = calc.geometry.recommendedViews
      .filter((v) => v !== 'ISOMETRIC')
      .slice(0, 2)
      .map((v) => calc.geometry!.projections[v]);
    validEntries.push({ part, views: orthoViews });
  }

  const partTitles = validEntries.map((e) => `${e.part.partNumber} - ${e.part.name}`);

  if (validEntries.length === 0) {
    addText(
      entities,
      'ANOTACOES',
      drawLeft + drawW / 2,
      drawBottom + drawH / 2,
      'Selecione ao menos uma peça válida para compor a prancha.',
      3.5,
      'center',
    );
    return { widthMm, heightMm, scaleLabel: '-', entities, validPartsCount: 0, partTitles };
  }

  const gridCols = validEntries.length === 1 ? 1 : 2;
  const gridRows = Math.ceil(validEntries.length / gridCols);
  const cellW = drawW / gridCols;
  const cellH = drawH / gridRows;

  let usedScale = 1;

  validEntries.forEach(({ part, views }, idx) => {
    const col = idx % gridCols;
    const row = Math.floor(idx / gridCols);
    const cellX = drawLeft + col * cellW;
    const cellTop = drawTop - row * cellH;
    const cellPad = 8;
    const availW = cellW - cellPad * 2;
    const availH = cellH - cellPad * 2 - 14;

    // Cabeçalho da peça na célula (ex: "01 PÇ" em vermelho conforme referência)
    const qtyLabel = `${String(part.quantity).padStart(2, '0')} PÇ`;
    addText(entities, 'IDENTIFICACAO', cellX + cellPad, cellTop - 6, `${part.partNumber} · ${part.name}`, 2.9, 'left');
    addText(entities, 'IDENTIFICACAO', cellX + cellW - cellPad, cellTop - 6, qtyLabel, 3.1, 'right');

    // Calcula bounding box empilhando vistas verticalmente (FRONT em cima, TOP embaixo — 1º Diedro)
    const gapViewMm = 80;
    const combinedW = Math.max(...views.map((v) => v.boundingBox.width), 10);
    const combinedH = views.reduce((acc, v, i) => acc + v.boundingBox.height + (i > 0 ? gapViewMm : 0), 0);
    const scale = Math.min(availW / combinedW, availH / Math.max(combinedH, 10), 0.25);
    usedScale = scale;

    let cursorY = cellTop - 16;
    views.forEach((proj) => {
      const projH = proj.boundingBox.height * scale;
      const projW = proj.boundingBox.width * scale;
      const offsetX = cellX + cellPad + (availW - projW) / 2 - proj.boundingBox.minX * scale;
      const offsetY = cursorY - projH - proj.boundingBox.minY * scale;

      if (views.length > 1) {
        addText(entities, 'IDENTIFICACAO', cellX + cellPad, cursorY + 2.2, proj.title, 2.3, 'left');
      }

      for (const ent of proj.entities) {
        entities.push(transformEntity(ent, scale, offsetX, offsetY));
      }
      for (const dim of proj.dimensions) {
        for (const dent of dim.entities) {
          entities.push(transformEntity(dent, scale, offsetX, offsetY));
        }
      }

      cursorY -= projH + gapViewMm * scale + 8;
    });
  });

  const approxDenom = Math.max(1, Math.round(1 / Math.max(usedScale, 0.001)));
  return {
    widthMm,
    heightMm,
    scaleLabel: params.titleBlock.scale || `1:${approxDenom}`,
    entities,
    validPartsCount: validEntries.length,
    partTitles,
  };
}
