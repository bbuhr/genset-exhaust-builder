import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Eye,
  EyeOff,
  Grid,
  Maximize2,
  Move,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  AppSettings,
  AutoDimension2D,
  CADLayerName,
  ComputedGeometryModel,
  Entity2D,
  Projection2D,
  ViewType,
} from '@genset/contracts';

interface CadViewportProps {
  geometry: ComputedGeometryModel | null;
  settings: AppSettings;
  activeView: ViewType | 'ALL_ORTHO';
  onChangeView: (view: ViewType | 'ALL_ORTHO') => void;
  partLabel?: string;
  quantity?: number;
  dimensionOffsets: Record<string, number>;
  onChangeDimensionOffset: (dimKey: string, nextOffset: number) => void;
  onResetDimensionOffsets: () => void;
}

const VIEW_LABELS: Record<ViewType | 'ALL_ORTHO', string> = {
  ALL_ORTHO: '1º Diedro (Frontal + Superior)',
  FRONT: 'Vista Frontal',
  TOP: 'Vista Superior',
  LEFT_SIDE: 'Lateral Esquerda',
  ISOMETRIC: 'Isométrica',
};

function arcToSvgPath(
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number,
  ccw: boolean,
): string {
  const sRad = (startDeg * Math.PI) / 180;
  const eRad = (endDeg * Math.PI) / 180;
  const x1 = cx + r * Math.cos(sRad);
  const y1 = -(cy + r * Math.sin(sRad));
  const x2 = cx + r * Math.cos(eRad);
  const y2 = -(cy + r * Math.sin(eRad));

  let sweepAngle = ccw ? endDeg - startDeg : startDeg - endDeg;
  while (sweepAngle <= 0) sweepAngle += 360;
  while (sweepAngle > 360) sweepAngle -= 360;

  const largeArcFlag = sweepAngle > 180 ? 1 : 0;
  // Com Y invertido no SVG (-cy), CCW em CAD continua visualmente CCW => sweepFlag = 0
  const sweepFlag = ccw ? 0 : 1;
  return `M ${x1.toFixed(3)} ${y1.toFixed(3)} A ${r.toFixed(3)} ${r.toFixed(3)} 0 ${largeArcFlag} ${sweepFlag} ${x2.toFixed(3)} ${y2.toFixed(3)}`;
}

export const CadViewport: React.FC<CadViewportProps> = ({
  geometry,
  settings,
  activeView,
  onChangeView,
  partLabel,
  quantity = 1,
  dimensionOffsets,
  onChangeDimensionOffset,
  onResetDimensionOffsets,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [showGrid, setShowGrid] = useState(true);
  const [showDimensions, setShowDimensions] = useState(true);
  const [visibleLayers, setVisibleLayers] = useState<Record<CADLayerName, boolean>>(() => ({
    GEOMETRIA: settings.layers.GEOMETRIA.visible,
    COTAS: settings.layers.COTAS.visible,
    EIXOS: settings.layers.EIXOS.visible,
    FLANGES: settings.layers.FLANGES.visible,
    ANOTACOES: settings.layers.ANOTACOES.visible,
    IDENTIFICACAO: settings.layers.IDENTIFICACAO.visible,
    MOLDURA: settings.layers.MOLDURA.visible,
  }));

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
  const [selectedEntityInfo, setSelectedEntityInfo] = useState<string | null>(null);
  const [selectedDim, setSelectedDim] = useState<AutoDimension2D | null>(null);

  // Calcula lista de vistas renderizadas e suas posições no espaço combinado
  const composedScene = useMemo(() => {
    if (!geometry) return null;

    const viewsToRender: { proj: Projection2D; offsetX: number; offsetY: number }[] = [];
    if (activeView === 'ALL_ORTHO') {
      const front = geometry.projections.FRONT;
      const top = geometry.projections.TOP;
      const hasTop = geometry.recommendedViews.includes('TOP');
      viewsToRender.push({ proj: front, offsetX: 0, offsetY: 0 });
      if (hasTop && top) {
        const gap = Math.max(180, front.boundingBox.height * 0.35 + top.boundingBox.height * 0.35);
        const topShiftY = front.boundingBox.minY - gap - top.boundingBox.maxY;
        viewsToRender.push({ proj: top, offsetX: 0, offsetY: topShiftY });
      }
    } else {
      const proj = geometry.projections[activeView];
      if (proj) viewsToRender.push({ proj, offsetX: 0, offsetY: 0 });
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const item of viewsToRender) {
      const b = item.proj.boundingBox;
      minX = Math.min(minX, b.minX + item.offsetX);
      maxX = Math.max(maxX, b.maxX + item.offsetX);
      minY = Math.min(minY, b.minY + item.offsetY);
      maxY = Math.max(maxY, b.maxY + item.offsetY);
    }
    if (!Number.isFinite(minX)) {
      minX = -100;
      maxX = 100;
      minY = -100;
      maxY = 100;
    }
    const width = Math.max(120, maxX - minX);
    const height = Math.max(120, maxY - minY);
    return { viewsToRender, minX, minY, maxX, maxY, width, height };
  }, [geometry, activeView]);

  const resetFit = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  useEffect(() => {
    resetFit();
    setSelectedDim(null);
    setSelectedEntityInfo(null);
  }, [activeView, geometry?.geometry3d.category]);

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    setZoom((z) => Math.max(0.25, Math.min(8, z * factor)));
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    setIsPanning(true);
    panStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isPanning) return;
    const dx = e.clientX - panStartRef.current.x;
    const dy = e.clientY - panStartRef.current.y;
    setPan({ x: panStartRef.current.panX + dx, y: panStartRef.current.panY + dy });
  };

  const handleMouseUp = () => setIsPanning(false);

  const renderEntity = (
    ent: Entity2D,
    key: string,
    strokeScale: number,
    ox: number,
    oy: number,
  ) => {
    if (!visibleLayers[ent.layer]) return null;
    if (ent.layer === 'COTAS' && !showDimensions) return null;

    const lCfg = settings.layers[ent.layer];
    const color = lCfg?.colorHex ?? '#1D4ED8';
    const baseWidth = Math.max(1.1, (lCfg?.lineWidthMm ?? 0.25) * 4.2) * strokeScale;
    const dashArray =
      ent.entityType !== 'text' && ent.visibility === 'hidden'
        ? `${6 * strokeScale} ${4 * strokeScale}`
        : lCfg?.lineType === 'DASHDOT'
          ? `${12 * strokeScale} ${4 * strokeScale} ${2 * strokeScale} ${4 * strokeScale}`
          : lCfg?.lineType === 'DASHED'
            ? `${8 * strokeScale} ${4 * strokeScale}`
            : undefined;

    const describeEntity = () => {
      if (ent.entityType === 'line') {
        const len = Math.hypot(ent.x2 - ent.x1, ent.y2 - ent.y1).toFixed(1);
        setSelectedEntityInfo(`Layer ${ent.layer} · Linha · L=${len} mm`);
      } else if (ent.entityType === 'arc') {
        setSelectedEntityInfo(`Layer ${ent.layer} · Arco · R=${ent.radius.toFixed(1)} mm`);
      } else if (ent.entityType === 'circle') {
        setSelectedEntityInfo(`Layer ${ent.layer} · Círculo · Ø=${(ent.radius * 2).toFixed(1)} mm`);
      } else {
        setSelectedEntityInfo(`Layer ${ent.layer} · ${ent.entityType}`);
      }
    };

    if (ent.entityType === 'line') {
      return (
        <line
          key={key}
          x1={ent.x1 + ox}
          y1={-(ent.y1 + oy)}
          x2={ent.x2 + ox}
          y2={-(ent.y2 + oy)}
          stroke={color}
          strokeWidth={baseWidth}
          strokeDasharray={dashArray}
          strokeLinecap="round"
          className="cursor-pointer hover:opacity-75"
          onClick={(e) => {
            e.stopPropagation();
            describeEntity();
          }}
        />
      );
    }
    if (ent.entityType === 'circle') {
      return (
        <circle
          key={key}
          cx={ent.cx + ox}
          cy={-(ent.cy + oy)}
          r={ent.radius}
          fill="none"
          stroke={color}
          strokeWidth={baseWidth}
          strokeDasharray={dashArray}
          className="cursor-pointer hover:opacity-75"
          onClick={(e) => {
            e.stopPropagation();
            describeEntity();
          }}
        />
      );
    }
    if (ent.entityType === 'arc') {
      return (
        <path
          key={key}
          d={arcToSvgPath(ent.cx + ox, ent.cy + oy, ent.radius, ent.startAngleDeg, ent.endAngleDeg, ent.ccw)}
          fill="none"
          stroke={color}
          strokeWidth={baseWidth}
          strokeDasharray={dashArray}
          className="cursor-pointer hover:opacity-75"
          onClick={(e) => {
            e.stopPropagation();
            describeEntity();
          }}
        />
      );
    }
    if (ent.entityType === 'ellipse') {
      const cx = ent.cx + ox;
      const cy = -(ent.cy + oy);
      return (
        <ellipse
          key={key}
          cx={cx}
          cy={cy}
          rx={ent.rx}
          ry={ent.ry}
          transform={`rotate(${-ent.rotationDeg} ${cx} ${cy})`}
          fill="none"
          stroke={color}
          strokeWidth={baseWidth}
          strokeDasharray={dashArray}
        />
      );
    }
    if (ent.entityType === 'polyline') {
      const pts = ent.points.map(([px, py]) => `${px + ox},${-(py + oy)}`).join(' ');
      if (ent.closed) {
        return (
          <polygon
            key={key}
            points={pts}
            fill="none"
            stroke={color}
            strokeWidth={baseWidth}
            strokeDasharray={dashArray}
          />
        );
      }
      return (
        <polyline
          key={key}
          points={pts}
          fill="none"
          stroke={color}
          strokeWidth={baseWidth}
          strokeDasharray={dashArray}
        />
      );
    }
    if (ent.entityType === 'text') {
      const tx = ent.x + ox;
      const ty = -(ent.y + oy);
      const anchor = ent.align === 'center' ? 'middle' : ent.align === 'right' ? 'end' : 'start';
      return (
        <text
          key={key}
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

  const viewPadding = composedScene ? Math.max(composedScene.width, composedScene.height) * 0.22 : 100;
  const vbX = composedScene ? composedScene.minX - viewPadding : -200;
  const vbY = composedScene ? -(composedScene.maxY + viewPadding) : -200;
  const vbW = composedScene ? composedScene.width + viewPadding * 2 : 400;
  const vbH = composedScene ? composedScene.height + viewPadding * 2 : 400;
  const strokeScale = Math.max(0.8, Math.max(vbW, vbH) / 1100);

  return (
    <div className="flex flex-col h-full bg-white border border-slate-200 rounded-lg overflow-hidden">
      {/* Barra superior de ferramentas CAD */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-200 bg-slate-50">
        <div className="flex items-center gap-1 flex-wrap">
          {(['ALL_ORTHO', 'FRONT', 'TOP', 'LEFT_SIDE', 'ISOMETRIC'] as const).map((v) => {
            const available =
              v === 'ALL_ORTHO' ||
              v === 'FRONT' ||
              v === 'ISOMETRIC' ||
              geometry?.recommendedViews.includes(v);
            if (!available) return null;
            const active = activeView === v;
            return (
              <button
                key={v}
                type="button"
                onClick={() => onChangeView(v)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-200/70'
                }`}
              >
                {VIEW_LABELS[v]}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(8, z * 1.2))}
            aria-label="Aumentar zoom"
            title="Aumentar zoom"
            className="p-1.5 rounded-md text-slate-700 hover:bg-slate-200/70"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.25, z / 1.2))}
            aria-label="Diminuir zoom"
            title="Diminuir zoom"
            className="p-1.5 rounded-md text-slate-700 hover:bg-slate-200/70"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={resetFit}
            aria-label="Ajustar desenho à tela"
            title="Ajustar à tela"
            className="flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 rounded-md hover:bg-slate-200/70 whitespace-nowrap"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            Ajustar
          </button>
          <button
            type="button"
            onClick={() => setShowGrid((g) => !g)}
            aria-label="Alternar grade"
            className={`flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md whitespace-nowrap ${
              showGrid ? 'bg-slate-200 text-slate-900' : 'text-slate-600 hover:bg-slate-200/60'
            }`}
          >
            <Grid className="w-3.5 h-3.5" />
            Grade
          </button>
          <button
            type="button"
            onClick={() => setShowDimensions((d) => !d)}
            aria-label="Alternar visualização das cotas"
            className={`flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md whitespace-nowrap ${
              showDimensions ? 'bg-red-50 text-red-700 border border-red-200' : 'text-slate-600 hover:bg-slate-200/60'
            }`}
          >
            {showDimensions ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            Cotas
          </button>
        </div>
      </div>

      {/* Faixa discreta de identificação da peça fora da moldura CAD */}
      {partLabel && (
        <div className="px-3 py-1.5 bg-slate-50/70 border-b border-slate-200 flex items-center justify-between text-xs font-mono text-slate-700">
          <span className="truncate">{partLabel}</span>
          <span className="text-slate-500 shrink-0 ml-2">{VIEW_LABELS[activeView]}</span>
        </div>
      )}

      {/* Área central branca (padrão prancha CAD do documento de referência) */}
      <div
        ref={containerRef}
        data-testid="cad-viewport-canvas"
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        className={`relative flex-1 min-h-[420px] bg-white overflow-hidden select-none ${
          isPanning ? 'cursor-grabbing' : 'cursor-grab'
        }`}
      >
        {!geometry || !composedScene ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center text-slate-500">
            <Move className="w-8 h-8 mb-2 text-slate-400" />
            <p className="text-sm font-medium text-slate-700">Prévia geométrica indisponível</p>
            <p className="text-xs text-slate-500 mt-1 max-w-md">
              Corrija os parâmetros geométricos ao lado para visualizar o desenho técnico e as cotas automáticas.
            </p>
          </div>
        ) : (
          <svg
            className="w-full h-full block"
            viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`}
            preserveAspectRatio="xMidYMid meet"
          >
            {showGrid && (
              <defs>
                <pattern
                  id="cad-grid-pattern"
                  width={Math.max(50, Math.round(vbW / 18 / 50) * 50)}
                  height={Math.max(50, Math.round(vbW / 18 / 50) * 50)}
                  patternUnits="userSpaceOnUse"
                >
                  <path
                    d={`M ${Math.max(50, Math.round(vbW / 18 / 50) * 50)} 0 L 0 0 0 ${Math.max(50, Math.round(vbW / 18 / 50) * 50)}`}
                    fill="none"
                    stroke="#E2E8F0"
                    strokeWidth={strokeScale * 0.65}
                  />
                </pattern>
              </defs>
            )}

            <g
              transform={`translate(${pan.x * (vbW / 700)} ${pan.y * (vbH / 500)}) translate(${vbX + vbW / 2} ${vbY + vbH / 2}) scale(${zoom}) translate(${-(vbX + vbW / 2)} ${-(vbY + vbH / 2)})`}
            >
              {showGrid && (
                <rect x={vbX - vbW} y={vbY - vbH} width={vbW * 3} height={vbH * 3} fill="url(#cad-grid-pattern)" />
              )}

              {/* Moldura interna sutil verde no viewport */}
              <rect
                x={vbX + viewPadding * 0.25}
                y={vbY + viewPadding * 0.25}
                width={vbW - viewPadding * 0.5}
                height={vbH - viewPadding * 0.5}
                fill="none"
                stroke={settings.layers.MOLDURA.colorHex}
                strokeWidth={strokeScale * 1.3}
              />

              {/* Renderiza cada vista */}
              {composedScene.viewsToRender.map(({ proj, offsetX, offsetY }) => (
                <g key={proj.view}>
                  {composedScene.viewsToRender.length > 1 && visibleLayers.IDENTIFICACAO && (
                    <text
                      x={proj.boundingBox.minX + offsetX}
                      y={-(proj.boundingBox.maxY + offsetY + strokeScale * 24)}
                      fill={settings.layers.IDENTIFICACAO.colorHex}
                      fontSize={strokeScale * 20}
                      fontFamily="'JetBrains Mono', monospace"
                      fontWeight={700}
                    >
                      {proj.title}
                    </text>
                  )}

                  {proj.entities.map((ent, idx) =>
                    renderEntity(ent, `${proj.view}-e-${idx}`, strokeScale, offsetX, offsetY),
                  )}

                  {showDimensions &&
                    proj.dimensions.map((dim) => (
                      <g
                        key={dim.id}
                        className="cursor-pointer"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedDim(dim);
                          setSelectedEntityInfo(`Cota selecionada: ${dim.label} = ${dim.text}`);
                        }}
                      >
                        {dim.entities.map((dent, idx) =>
                          renderEntity(dent, `${dim.id}-${idx}`, strokeScale, offsetX, offsetY),
                        )}
                      </g>
                    ))}
                </g>
              ))}

              {/* Indicação de quantidade "01 PÇ" em vermelho no canto inferior direito conforme referência */}
              {visibleLayers.IDENTIFICACAO && (
                <text
                  x={vbX + vbW - viewPadding * 0.45}
                  y={vbY + vbH - viewPadding * 0.45}
                  fill={settings.layers.IDENTIFICACAO.colorHex}
                  fontSize={strokeScale * 24}
                  fontFamily="'JetBrains Mono', monospace"
                  fontWeight={700}
                  textAnchor="end"
                >
                  {`${String(quantity).padStart(2, '0')} PÇ`}
                </text>
              )}
            </g>
          </svg>
        )}
      </div>

      {/* Barra inferior: Layers + Ajuste manual da cota selecionada + Coordenadas */}
      <div className="border-t border-slate-200 bg-slate-50 px-3 py-2 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-slate-500 font-medium mr-1">Layers:</span>
          {(Object.keys(settings.layers) as CADLayerName[])
            .filter((l) => l !== 'MOLDURA')
            .map((layerKey) => {
              const cfg = settings.layers[layerKey];
              const isVis = visibleLayers[layerKey];
              return (
                <button
                  key={layerKey}
                  type="button"
                  onClick={() => setVisibleLayers((prev) => ({ ...prev, [layerKey]: !prev[layerKey] }))}
                  className={`flex items-center gap-1.5 px-2 py-1 rounded border transition-colors ${
                    isVis
                      ? 'bg-white border-slate-300 text-slate-800'
                      : 'bg-slate-100 border-slate-200 text-slate-400 line-through'
                  }`}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-xs shrink-0"
                    style={{ backgroundColor: cfg.colorHex }}
                  />
                  {layerKey}
                </button>
              );
            })}
        </div>

        <div className="flex items-center gap-3">
          {selectedDim && (
            <div className="flex items-center gap-1.5 bg-white border border-red-200 rounded px-2 py-1">
              <span className="text-red-700 font-medium">{selectedDim.label}:</span>
              <button
                type="button"
                onClick={() =>
                  onChangeDimensionOffset(selectedDim.id, (dimensionOffsets[selectedDim.id] ?? selectedDim.offsetPx) - 35)
                }
                className="px-1.5 py-0.5 bg-slate-100 hover:bg-slate-200 rounded font-mono"
              >
                -35
              </button>
              <button
                type="button"
                onClick={() =>
                  onChangeDimensionOffset(selectedDim.id, (dimensionOffsets[selectedDim.id] ?? selectedDim.offsetPx) + 35)
                }
                className="px-1.5 py-0.5 bg-slate-100 hover:bg-slate-200 rounded font-mono"
              >
                +35
              </button>
              <button
                type="button"
                onClick={() =>
                  onChangeDimensionOffset(selectedDim.id, -(dimensionOffsets[selectedDim.id] ?? selectedDim.offsetPx))
                }
                className="px-1.5 py-0.5 bg-slate-100 hover:bg-slate-200 rounded font-mono"
                title="Inverter lado da cota"
              >
                Inverter
              </button>
            </div>
          )}

          {Object.keys(dimensionOffsets).length > 0 && (
            <button
              type="button"
              onClick={onResetDimensionOffsets}
              className="flex items-center gap-1 text-slate-600 hover:text-slate-900 px-2 py-1 rounded hover:bg-slate-200/70"
            >
              <RotateCcw className="w-3 h-3" />
              Resetar cotas
            </button>
          )}

          <span className="font-mono text-slate-600 tabular-nums">
            {selectedEntityInfo ?? `Zoom ${Math.round(zoom * 100)}%`}
          </span>
        </div>
      </div>
    </div>
  );
};
