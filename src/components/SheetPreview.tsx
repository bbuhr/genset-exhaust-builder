import React, { useMemo } from 'react';
import { buildTechnicalSheet } from '../cad/sheetLayout.ts';
import type {
  AppSettings,
  BomItem,
  Entity2D,
  PartRecord,
  SheetFormat,
  TitleBlockData,
} from '../cad/types.ts';

interface SheetPreviewProps {
  format: SheetFormat;
  orientation: 'landscape' | 'portrait';
  parts: PartRecord[];
  bomItems: BomItem[];
  includeBom: boolean;
  titleBlock: TitleBlockData;
  settings: AppSettings;
  presetRadiusMap: Record<number, number>;
}

function arcToPath(
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number,
  ccw: boolean,
  h: number,
): string {
  const sRad = (startDeg * Math.PI) / 180;
  const eRad = (endDeg * Math.PI) / 180;
  const x1 = cx + r * Math.cos(sRad);
  const y1 = h - (cy + r * Math.sin(sRad));
  const x2 = cx + r * Math.cos(eRad);
  const y2 = h - (cy + r * Math.sin(eRad));

  let sweep = ccw ? endDeg - startDeg : startDeg - endDeg;
  while (sweep <= 0) sweep += 360;
  while (sweep > 360) sweep -= 360;
  const largeArc = sweep > 180 ? 1 : 0;
  const sweepFlag = ccw ? 0 : 1;
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r.toFixed(2)} ${r.toFixed(2)} 0 ${largeArc} ${sweepFlag} ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

export const SheetPreview: React.FC<SheetPreviewProps> = ({
  format,
  orientation,
  parts,
  bomItems,
  includeBom,
  titleBlock,
  settings,
  presetRadiusMap,
}) => {
  const sheet = useMemo(
    () =>
      buildTechnicalSheet({
        format,
        orientation,
        parts,
        bomItems,
        includeBom,
        titleBlock,
        appSettings: settings,
        presetRadiusMap,
      }),
    [format, orientation, parts, bomItems, includeBom, titleBlock, settings, presetRadiusMap],
  );

  const H = sheet.heightMm;
  const py = (y: number) => H - y;

  // Coordenadas da área de logotipo no carimbo (espelhando sheetLayout.ts)
  const innerMargin = 14;
  const workW = sheet.widthMm - innerMargin * 2;
  const tbW = Math.min(180, workW * 0.48);
  const tbH = 44;
  const tbX = sheet.widthMm - innerMargin - tbW;
  const tbY = innerMargin;
  const logoW = 36;

  const renderEntity = (ent: Entity2D, idx: number) => {
    const lCfg = settings.layers[ent.layer];
    if (lCfg && !lCfg.visible) return null;
    const color = lCfg?.colorHex ?? '#1D4ED8';
    const sw = Math.max(0.22, (lCfg?.lineWidthMm ?? 0.25) * 0.9);
    const dash =
      ent.entityType !== 'text' && ent.visibility === 'hidden'
        ? '2.5 1.5'
        : lCfg?.lineType === 'DASHDOT'
          ? '4 1.2 0.8 1.2'
          : lCfg?.lineType === 'DASHED'
            ? '3 1.5'
            : undefined;

    if (ent.entityType === 'line') {
      return (
        <line
          key={idx}
          x1={ent.x1}
          y1={py(ent.y1)}
          x2={ent.x2}
          y2={py(ent.y2)}
          stroke={color}
          strokeWidth={sw}
          strokeDasharray={dash}
        />
      );
    }
    if (ent.entityType === 'circle') {
      return (
        <circle
          key={idx}
          cx={ent.cx}
          cy={py(ent.cy)}
          r={ent.radius}
          fill="none"
          stroke={color}
          strokeWidth={sw}
          strokeDasharray={dash}
        />
      );
    }
    if (ent.entityType === 'arc') {
      return (
        <path
          key={idx}
          d={arcToPath(ent.cx, ent.cy, ent.radius, ent.startAngleDeg, ent.endAngleDeg, ent.ccw, H)}
          fill="none"
          stroke={color}
          strokeWidth={sw}
          strokeDasharray={dash}
        />
      );
    }
    if (ent.entityType === 'ellipse') {
      return (
        <ellipse
          key={idx}
          cx={ent.cx}
          cy={py(ent.cy)}
          rx={ent.rx}
          ry={ent.ry}
          transform={`rotate(${-ent.rotationDeg} ${ent.cx} ${py(ent.cy)})`}
          fill="none"
          stroke={color}
          strokeWidth={sw}
        />
      );
    }
    if (ent.entityType === 'polyline') {
      const pts = ent.points.map(([x, y]) => `${x},${py(y)}`).join(' ');
      return ent.closed ? (
        <polygon key={idx} points={pts} fill="none" stroke={color} strokeWidth={sw} strokeDasharray={dash} />
      ) : (
        <polyline key={idx} points={pts} fill="none" stroke={color} strokeWidth={sw} strokeDasharray={dash} />
      );
    }
    if (ent.entityType === 'text') {
      const tx = ent.x;
      const ty = py(ent.y);
      const anchor = ent.align === 'center' ? 'middle' : ent.align === 'right' ? 'end' : 'start';
      return (
        <text
          key={idx}
          x={tx}
          y={ty}
          fill={color}
          fontSize={ent.height}
          fontFamily="'JetBrains Mono', monospace"
          fontWeight={600}
          textAnchor={anchor}
          transform={ent.rotationDeg ? `rotate(${-ent.rotationDeg} ${tx} ${ty})` : undefined}
        >
          {ent.text}
        </text>
      );
    }
    return null;
  };

  return (
    <div className="bg-slate-200/70 p-4 rounded-lg border border-slate-300 overflow-auto">
      <div className="bg-white shadow-sm mx-auto" style={{ maxWidth: '100%' }}>
        <svg
          data-testid="sheet-preview-svg"
          viewBox={`0 0 ${sheet.widthMm} ${sheet.heightMm}`}
          className="w-full h-auto block bg-white"
        >
          <rect x={0} y={0} width={sheet.widthMm} height={sheet.heightMm} fill="#FFFFFF" />
          {sheet.entities.map(renderEntity)}
          {titleBlock.logoDataUrl && (
            <image
              href={titleBlock.logoDataUrl}
              x={tbX + 2}
              y={py(tbY + tbH - 2)}
              width={logoW - 4}
              height={tbH - 4}
              preserveAspectRatio="xMidYMid meet"
            />
          )}
        </svg>
      </div>
    </div>
  );
};
