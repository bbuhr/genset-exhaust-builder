import { round4 } from './math3d.ts';
import type { CADLayerName, Entity2D, LayerStyleConfig } from './types.ts';

function fmt(n: number): string {
  return round4(n).toFixed(4);
}

function approximateEllipsePoints(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rotDeg: number,
  segments = 32,
): [number, number][] {
  const rot = (rotDeg * Math.PI) / 180;
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);
  const pts: [number, number][] = [];
  for (let i = 0; i < segments; i++) {
    const t = (2 * Math.PI * i) / segments;
    const lx = rx * Math.cos(t);
    const ly = ry * Math.sin(t);
    pts.push([cx + lx * cosR - ly * sinR, cy + lx * sinR + ly * cosR]);
  }
  return pts;
}

/**
 * Gera um arquivo DXF ASCII válido padrão AutoCAD R12 (AC1009) em milímetros,
 * compatível com AutoCAD, LibreCAD, QCAD, BricsCAD e ezdxf, preservando todos
 * os layers CAD, tipos de linha, cores ACI e entidades vetoriais editáveis.
 */
export function exportEntitiesToDxf(
  entities: Entity2D[],
  layers: Record<CADLayerName, LayerStyleConfig>,
  boundsWidthMm: number,
  boundsHeightMm: number,
): string {
  const lines: string[] = [];
  const push = (code: number | string, value: string | number) => {
    lines.push(String(code), String(value));
  };

  // HEADER
  push(0, 'SECTION');
  push(2, 'HEADER');
  push(9, '$ACADVER');
  push(1, 'AC1009');
  push(9, '$INSUNITS');
  push(70, 4); // Milímetros
  push(9, '$MEASUREMENT');
  push(70, 1); // Métrico
  push(9, '$LIMMIN');
  push(10, '0.0');
  push(20, '0.0');
  push(9, '$LIMMAX');
  push(10, fmt(boundsWidthMm));
  push(20, fmt(boundsHeightMm));
  push(0, 'ENDSEC');

  // TABLES (LTYPE + LAYER)
  push(0, 'SECTION');
  push(2, 'TABLES');

  // LTYPE Table
  push(0, 'TABLE');
  push(2, 'LTYPE');
  push(70, 3);

  const ltypes: { name: string; desc: string; pattern: number[] }[] = [
    { name: 'CONTINUOUS', desc: 'Solid line', pattern: [] },
    { name: 'DASHED', desc: 'Dashed __ __ __', pattern: [6.0, -3.0] },
    { name: 'DASHDOT', desc: 'Dash dot __ . __ .', pattern: [8.0, -2.0, 1.0, -2.0] },
  ];

  for (const lt of ltypes) {
    push(0, 'LTYPE');
    push(2, lt.name);
    push(70, 0);
    push(3, lt.desc);
    push(72, 65);
    push(73, lt.pattern.length);
    const totalLen = lt.pattern.reduce((a, b) => a + Math.abs(b), 0);
    push(40, totalLen.toFixed(2));
    for (const seg of lt.pattern) {
      push(49, seg.toFixed(2));
    }
  }
  push(0, 'ENDTAB');

  // LAYER Table
  const layerList = Object.values(layers);
  push(0, 'TABLE');
  push(2, 'LAYER');
  push(70, layerList.length);
  for (const l of layerList) {
    push(0, 'LAYER');
    push(2, l.layer);
    push(70, l.visible ? 0 : 1);
    push(62, l.aciColor);
    push(6, l.lineType);
  }
  push(0, 'ENDTAB');
  push(0, 'ENDSEC');

  // BLOCKS
  push(0, 'SECTION');
  push(2, 'BLOCKS');
  push(0, 'ENDSEC');

  // ENTITIES
  push(0, 'SECTION');
  push(2, 'ENTITIES');

  for (const ent of entities) {
    const lCfg = layers[ent.layer];
    const ltype = ent.entityType !== 'text' && ent.visibility === 'hidden' ? 'DASHED' : (lCfg?.lineType ?? 'CONTINUOUS');

    if (ent.entityType === 'line') {
      push(0, 'LINE');
      push(8, ent.layer);
      push(6, ltype);
      push(62, 256); // BYLAYER
      push(10, fmt(ent.x1));
      push(20, fmt(ent.y1));
      push(30, '0.0');
      push(11, fmt(ent.x2));
      push(21, fmt(ent.y2));
      push(31, '0.0');
    } else if (ent.entityType === 'circle') {
      push(0, 'CIRCLE');
      push(8, ent.layer);
      push(6, ltype);
      push(62, 256);
      push(10, fmt(ent.cx));
      push(20, fmt(ent.cy));
      push(30, '0.0');
      push(40, fmt(ent.radius));
    } else if (ent.entityType === 'arc') {
      const startDeg = ent.ccw ? ent.startAngleDeg : ent.endAngleDeg;
      const endDeg = ent.ccw ? ent.endAngleDeg : ent.startAngleDeg;
      const norm = (a: number) => ((a % 360) + 360) % 360;
      push(0, 'ARC');
      push(8, ent.layer);
      push(6, ltype);
      push(62, 256);
      push(10, fmt(ent.cx));
      push(20, fmt(ent.cy));
      push(30, '0.0');
      push(40, fmt(ent.radius));
      push(50, fmt(norm(startDeg)));
      push(51, fmt(norm(endDeg)));
    } else if (ent.entityType === 'polyline' || ent.entityType === 'ellipse') {
      const pts =
        ent.entityType === 'ellipse'
          ? approximateEllipsePoints(ent.cx, ent.cy, ent.rx, ent.ry, ent.rotationDeg)
          : ent.points;
      const closed = ent.entityType === 'ellipse' ? true : ent.closed;
      if (pts.length >= 2) {
        push(0, 'POLYLINE');
        push(8, ent.layer);
        push(6, ltype);
        push(62, 256);
        push(66, 1);
        push(70, closed ? 1 : 0);
        for (const [px, py] of pts) {
          push(0, 'VERTEX');
          push(8, ent.layer);
          push(10, fmt(px));
          push(20, fmt(py));
          push(30, '0.0');
        }
        push(0, 'SEQEND');
        push(8, ent.layer);
      }
    } else if (ent.entityType === 'text') {
      push(0, 'TEXT');
      push(8, ent.layer);
      push(62, 256);
      push(10, fmt(ent.x));
      push(20, fmt(ent.y));
      push(30, '0.0');
      push(40, fmt(Math.max(1.5, ent.height)));
      push(1, ent.text);
      push(50, fmt(ent.rotationDeg ?? 0));
      if (ent.align === 'center') {
        push(72, 1);
        push(11, fmt(ent.x));
        push(21, fmt(ent.y));
        push(31, '0.0');
      } else if (ent.align === 'right') {
        push(72, 2);
        push(11, fmt(ent.x));
        push(21, fmt(ent.y));
        push(31, '0.0');
      }
    }
  }

  push(0, 'ENDSEC');
  push(0, 'EOF');
  return lines.join('\n') + '\n';
}
