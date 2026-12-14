import { round4 } from './math3d.ts';
import { computeBBox2D } from './projections.ts';
import type {
  AutoDimension2D,
  BoundingBox2D,
  DimensioningSettings,
  Entity2D,
  ProjectedAnchor,
  Projection2D,
  ViewType,
} from './types.ts';

function formatDimValue(value: number, unit: 'mm' | 'deg', decimalPlaces: number): string {
  const fixed = Number.isInteger(value) ? String(value) : value.toFixed(Math.max(1, decimalPlaces));
  return unit === 'deg' ? `${fixed}°` : fixed;
}

function makeTickLines(px: number, py: number, tickSize: number): Entity2D[] {
  const h = tickSize * 0.5;
  return [
    {
      entityType: 'line',
      layer: 'COTAS',
      x1: round4(px - h),
      y1: round4(py - h),
      x2: round4(px + h),
      y2: round4(py + h),
      visibility: 'visible',
    },
  ];
}

export function generateAutoDimensionsForView(
  view: ViewType,
  proj: Projection2D,
  cfg: DimensioningSettings,
  manualOffsets: Record<string, number> = {},
): Projection2D {
  // Isométrica mantém visualização limpa (ou apenas âncoras sem poluir o sólido)
  if (view === 'ISOMETRIC') {
    return proj;
  }

  const bbox = proj.boundingBox;
  const bboxMidX = (bbox.minX + bbox.maxX) / 2;
  const bboxMidY = (bbox.minY + bbox.maxY) / 2;
  const span = Math.max(bbox.width, bbox.height, 200);
  // Escala legível proporcional ao tamanho da peça para que ticks e textos nunca desapareçam nem fiquem gigantes
  const scaleFactor = Math.max(1, Math.min(4.5, span / 900));
  const textH = round4(cfg.textHeightMm * scaleFactor);
  const tickSz = round4(cfg.tickSizeMm * scaleFactor);
  const overshoot = round4(cfg.extensionOvershootMm * scaleFactor);
  const baseStep = round4(Math.max(cfg.offsetStepMm * scaleFactor, bbox.height * 0.12 + 45));
  const minClearance = round4(Math.max(baseStep * 1.15, textH * 2.25 + 40));
  const laneGap = round4(Math.max(baseStep * 0.95, textH * 1.9 + 25));

  const dimensions: AutoDimension2D[] = [];
  const seenKeys = new Set<string>();
  let topLane = 0;
  let bottomLane = 0;
  let rightLane = 0;
  let leftLane = 0;
  let radiusIdx = 0;

  for (const anc of proj.projectedAnchors) {
    if (anc.dimType === 'linear' && anc.p1_2d && anc.p2_2d) {
      const [x1, y1] = anc.p1_2d;
      const [x2, y2] = anc.p2_2d;
      const dx = x2 - x1;
      const dy = y2 - y1;
      const dist2d = Math.hypot(dx, dy);
      // Não gera cota linear se o segmento estiver perpendicular ao plano da vista (comprimento projetado nulo)
      if (dist2d < 1.0) continue;

      const isHoriz = Math.abs(dy) < 1e-2;
      const isVert = Math.abs(dx) < 1e-2;
      const dedupKey = `${Math.round(Math.min(x1, x2))}_${Math.round(Math.min(y1, y2))}_${Math.round(Math.max(x1, x2))}_${Math.round(Math.max(y1, y2))}`;
      if (seenKeys.has(dedupKey)) continue;
      seenKeys.add(dedupKey);

      const overrideOffset = manualOffsets[`${view}:${anc.code}`] ?? manualOffsets[anc.code];
      const textStr = formatDimValue(anc.value, 'mm', cfg.decimalPlaces);
      const localTickSz = round4(Math.max(3, Math.min(tickSz, dist2d * 0.42)));
      const localOvershoot = round4(Math.max(4, Math.min(overshoot, Math.max(localTickSz * 1.15, overshoot * 0.7))));
      const isNarrow = dist2d < textH * (textStr.length * 0.85 + 0.6);
      const ents: Entity2D[] = [];

      if (isHoriz) {
        const yMid = (y1 + y2) / 2;
        const preferTop = anc.code.includes('OVERALL')
          ? true
          : yMid > bboxMidY + 1e-3
            ? true
            : yMid < bboxMidY - 1e-3
              ? false
              : topLane <= bottomLane;
        const laneIdx = preferTop ? topLane++ : bottomLane++;
        const defaultOffset = preferTop
          ? bbox.maxY - Math.max(y1, y2) + minClearance + laneIdx * laneGap
          : -(Math.min(y1, y2) - bbox.minY + minClearance + laneIdx * laneGap);
        const signedOffset = overrideOffset !== undefined ? overrideOffset : defaultOffset;
        const yDim = round4((signedOffset >= 0 ? Math.max(y1, y2) : Math.min(y1, y2)) + signedOffset);
        const dir = yDim >= y1 ? 1 : -1;

        // Linhas de chamada (extensão)
        ents.push({
          entityType: 'line',
          layer: 'COTAS',
          x1,
          y1,
          x2: x1,
          y2: round4(yDim + dir * localOvershoot),
          visibility: 'visible',
        });
        ents.push({
          entityType: 'line',
          layer: 'COTAS',
          x1: x2,
          y1: y2,
          x2,
          y2: round4(yDim + dir * localOvershoot),
          visibility: 'visible',
        });
        // Linha de cota
        const minX = Math.min(x1, x2);
        const maxX = Math.max(x1, x2);
        const shoulderEnd = isNarrow ? round4(minX - textH * 1.65) : minX;
        ents.push({
          entityType: 'line',
          layer: 'COTAS',
          x1: isNarrow ? shoulderEnd : x1,
          y1: yDim,
          x2: isNarrow ? maxX : x2,
          y2: yDim,
          visibility: 'visible',
        });
        ents.push(...makeTickLines(x1, yDim, localTickSz));
        ents.push(...makeTickLines(x2, yDim, localTickSz));

        const tx = isNarrow ? round4(minX - textH * 0.95) : round4((x1 + x2) / 2);
        const ty = round4(yDim + textH * 0.48);
        ents.push({
          entityType: 'text',
          layer: 'COTAS',
          x: tx,
          y: ty,
          text: textStr,
          height: isNarrow ? round4(textH * 0.85) : textH,
          rotationDeg: 0,
          align: 'center',
        });

        dimensions.push({
          id: `${view}:${anc.code}`,
          code: anc.code,
          label: anc.label,
          dimType: 'linear',
          orientation: 'horizontal',
          value: anc.value,
          text: textStr,
          p1: [x1, y1],
          p2: [x2, y2],
          dimLineP1: [x1, yDim],
          dimLineP2: [x2, yDim],
          textPos: [tx, ty],
          textRotationDeg: 0,
          offsetPx: signedOffset,
          entities: ents,
        });
      } else if (isVert) {
        const xMid = (x1 + x2) / 2;
        const preferRight =
          xMid > bboxMidX + 1e-3
            ? true
            : xMid < bboxMidX - 1e-3
              ? false
              : rightLane <= leftLane;
        const laneIdx = preferRight ? rightLane++ : leftLane++;
        const defaultOffset = preferRight
          ? bbox.maxX - Math.max(x1, x2) + minClearance + laneIdx * laneGap
          : -(Math.min(x1, x2) - bbox.minX + minClearance + laneIdx * laneGap);
        const signedOffset = overrideOffset !== undefined ? overrideOffset : defaultOffset;
        const xDim = round4((signedOffset >= 0 ? Math.max(x1, x2) : Math.min(x1, x2)) + signedOffset);
        const dir = xDim >= x1 ? 1 : -1;

        ents.push({
          entityType: 'line',
          layer: 'COTAS',
          x1,
          y1,
          x2: round4(xDim + dir * localOvershoot),
          y2: y1,
          visibility: 'visible',
        });
        ents.push({
          entityType: 'line',
          layer: 'COTAS',
          x1: x2,
          y1: y2,
          x2: round4(xDim + dir * localOvershoot),
          y2,
          visibility: 'visible',
        });
        const minY = Math.min(y1, y2);
        const maxY = Math.max(y1, y2);
        const shoulderTop = isNarrow ? round4(maxY + textH * 1.65) : maxY;
        ents.push({
          entityType: 'line',
          layer: 'COTAS',
          x1: xDim,
          y1: minY,
          x2: xDim,
          y2: shoulderTop,
          visibility: 'visible',
        });
        ents.push(...makeTickLines(xDim, y1, localTickSz));
        ents.push(...makeTickLines(xDim, y2, localTickSz));

        const tx = round4(xDim - textH * 0.42);
        const ty = isNarrow ? round4(maxY + textH * 0.95) : round4((y1 + y2) / 2);
        ents.push({
          entityType: 'text',
          layer: 'COTAS',
          x: tx,
          y: ty,
          text: textStr,
          height: isNarrow ? round4(textH * 0.85) : textH,
          rotationDeg: 90,
          align: 'center',
        });

        dimensions.push({
          id: `${view}:${anc.code}`,
          code: anc.code,
          label: anc.label,
          dimType: 'linear',
          orientation: 'vertical',
          value: anc.value,
          text: textStr,
          p1: [x1, y1],
          p2: [x2, y2],
          dimLineP1: [xDim, y1],
          dimLineP2: [xDim, y2],
          textPos: [tx, ty],
          textRotationDeg: 90,
          offsetPx: signedOffset,
          entities: ents,
        });
      } else {
        // Cota alinhada para trechos inclinados (ex: desvios)
        const nx = -dy / dist2d;
        const ny = dx / dist2d;
        const defaultOffset = baseStep * (0.9 + topLane++ * 0.8);
        const signedOffset = overrideOffset !== undefined ? overrideOffset : defaultOffset;
        const dx1 = round4(x1 + nx * signedOffset);
        const dy1 = round4(y1 + ny * signedOffset);
        const dx2 = round4(x2 + nx * signedOffset);
        const dy2 = round4(y2 + ny * signedOffset);
        const signDir = signedOffset >= 0 ? 1 : -1;

        ents.push({
          entityType: 'line',
          layer: 'COTAS',
          x1,
          y1,
          x2: round4(dx1 + nx * signDir * overshoot),
          y2: round4(dy1 + ny * signDir * overshoot),
          visibility: 'visible',
        });
        ents.push({
          entityType: 'line',
          layer: 'COTAS',
          x1: x2,
          y1: y2,
          x2: round4(dx2 + nx * signDir * overshoot),
          y2: round4(dy2 + ny * signDir * overshoot),
          visibility: 'visible',
        });
        ents.push({
          entityType: 'line',
          layer: 'COTAS',
          x1: dx1,
          y1: dy1,
          x2: dx2,
          y2: dy2,
          visibility: 'visible',
        });
        ents.push(...makeTickLines(dx1, dy1, tickSz));
        ents.push(...makeTickLines(dx2, dy2, tickSz));

        let rotDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
        if (rotDeg > 90 || rotDeg < -90) rotDeg += 180;
        const tx = round4((dx1 + dx2) / 2 + nx * textH * 0.55);
        const ty = round4((dy1 + dy2) / 2 + ny * textH * 0.55);
        ents.push({
          entityType: 'text',
          layer: 'COTAS',
          x: tx,
          y: ty,
          text: textStr,
          height: textH,
          rotationDeg: round4(rotDeg),
          align: 'center',
        });

        dimensions.push({
          id: `${view}:${anc.code}`,
          code: anc.code,
          label: anc.label,
          dimType: 'linear',
          orientation: 'aligned',
          value: anc.value,
          text: textStr,
          p1: [x1, y1],
          p2: [x2, y2],
          dimLineP1: [dx1, dy1],
          dimLineP2: [dx2, dy2],
          textPos: [tx, ty],
          textRotationDeg: round4(rotDeg),
          offsetPx: signedOffset,
          entities: ents,
        });
      }
    } else if (anc.dimType === 'radius' && anc.p1_2d && anc.p2_2d) {
      const [cx, cy] = anc.p1_2d;
      const [px, py] = anc.p2_2d;
      if (Math.hypot(px - cx, py - cy) < 1.0) continue;
      const prefix = cfg.showRadiusPrefix ? 'R' : '';
      const textStr = `${prefix}${formatDimValue(anc.value, 'mm', cfg.decimalPlaces)}`;
      const angle = Math.PI / 4 + radiusIdx * 0.35;
      radiusIdx++;
      const overrideOffset = manualOffsets[`${view}:${anc.code}`] ?? manualOffsets[anc.code];
      const leaderLen = overrideOffset !== undefined ? Math.abs(overrideOffset) : baseStep * 1.1;
      const midX = round4((cx + px) / 2);
      const midY = round4((cy + py) / 2);
      const lx = round4(midX + Math.cos(angle) * leaderLen);
      const ly = round4(midY + Math.sin(angle) * leaderLen);
      const tailX = round4(lx + textH * 2.5);
      const ents: Entity2D[] = [
        { entityType: 'line', layer: 'COTAS', x1: cx, y1: cy, x2: px, y2: py, visibility: 'visible' },
        { entityType: 'line', layer: 'COTAS', x1: midX, y1: midY, x2: lx, y2: ly, visibility: 'visible' },
        { entityType: 'line', layer: 'COTAS', x1: lx, y1: ly, x2: tailX, y2: ly, visibility: 'visible' },
        {
          entityType: 'text',
          layer: 'COTAS',
          x: round4((lx + tailX) / 2),
          y: round4(ly + textH * 0.45),
          text: textStr,
          height: round4(textH * 0.9),
          rotationDeg: 0,
          align: 'center',
        },
      ];
      dimensions.push({
        id: `${view}:${anc.code}`,
        code: anc.code,
        label: anc.label,
        dimType: 'radius',
        value: anc.value,
        text: textStr,
        p1: [cx, cy],
        p2: [px, py],
        dimLineP1: [midX, midY],
        dimLineP2: [lx, ly],
        textPos: [round4((lx + tailX) / 2), round4(ly + textH * 0.45)],
        textRotationDeg: 0,
        offsetPx: leaderLen,
        entities: ents,
      });
    } else if (anc.dimType === 'angular' && anc.vertex_2d) {
      const [vx, vy] = anc.vertex_2d;
      const textStr = formatDimValue(anc.value, 'deg', cfg.decimalPlaces);
      const overrideOffset = manualOffsets[`${view}:${anc.code}`] ?? manualOffsets[anc.code];
      const off = overrideOffset !== undefined ? overrideOffset : baseStep * 0.65;
      const tx = round4(vx + off * 0.7);
      const ty = round4(vy + off * 0.7);
      const ents: Entity2D[] = [
        { entityType: 'line', layer: 'ANOTACOES', x1: vx, y1: vy, x2: tx, y2: ty, visibility: 'visible' },
        {
          entityType: 'text',
          layer: 'COTAS',
          x: tx,
          y: round4(ty + textH * 0.3),
          text: textStr,
          height: round4(textH * 0.9),
          rotationDeg: 0,
          align: 'left',
        },
      ];
      dimensions.push({
        id: `${view}:${anc.code}`,
        code: anc.code,
        label: anc.label,
        dimType: 'angular',
        value: anc.value,
        text: textStr,
        p1: [vx, vy],
        p2: [tx, ty],
        dimLineP1: [vx, vy],
        dimLineP2: [tx, ty],
        textPos: [tx, round4(ty + textH * 0.3)],
        textRotationDeg: 0,
        offsetPx: off,
        entities: ents,
      });
    }
  }

  const allDimEntities = dimensions.flatMap((d) => d.entities);
  const fullBbox: BoundingBox2D = computeBBox2D([...proj.entities, ...allDimEntities]);

  return {
    ...proj,
    dimensions,
    boundingBox: fullBbox,
  };
}
