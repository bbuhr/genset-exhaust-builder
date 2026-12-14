import React, { useEffect, useState } from 'react';
import { AlertTriangle, BookmarkPlus, Download, FileText, Plus, Save, Trash2 } from 'lucide-react';
import { api } from '../api/client.ts';
import {
  COMPONENT_FAMILIES,
  type AppSettings,
  type BendPipeParams,
  type BendRadiusPreset,
  type CompositePipeParams,
  type DiagonalCutPipeParams,
  type DirectionAxis,
  type EndSpec,
  type GeometryCalculationResult,
  type OffsetPipeParams,
  type PartParameters,
  type PartRecord,
  type ProjectRecord,
  type StraightPipeParams,
  type ViewType,
} from '@genset/contracts';
import { CadViewport } from '../components/CadViewport.tsx';

interface PartEditorPageProps {
  projects: ProjectRecord[];
  selectedProjectId: number | null;
  onSelectProject: (id: number) => void;
  editingPart: PartRecord | null;
  initialTemplate: { params: PartParameters; name: string } | null;
  settings: AppSettings;
  onSavedPart: (part: PartRecord) => void;
}

function defaultParamsForCategory(cat: PartParameters['category']): PartParameters {
  if (cat === 'straight') {
    return {
      category: 'straight',
      lengthMm: 3200,
      outerDiameterMm: null,
      startEnd: { endType: 'flange' },
      endEnd: { endType: 'flange' },
    };
  }
  if (cat === 'bend') {
    return {
      category: 'bend',
      outerDiameterMm: 76,
      entryLengthMm: 118,
      exitLengthMm: 2650,
      legDimensionMode: 'centerline_to_end',
      bendAngleDeg: 90,
      bendRadiusMm: null,
      bendRadiusPresetId: null,
      initialDirection: '-Z',
      bendDirection: '+X',
      startEnd: { endType: 'flange' },
      endEnd: { endType: 'flange' },
    };
  }
  if (cat === 'offset') {
    return {
      category: 'offset',
      outerDiameterMm: 100,
      offsetType: 'horizontal',
      horizontalOffsetMm: 240,
      verticalOffsetMm: 0,
      definitionMode: 'angle',
      bendAngleDeg: 45,
      advanceMm: null,
      bendRadiusMm: 150,
      bendRadiusPresetId: null,
      entryLengthMm: 200,
      exitLengthMm: 200,
      startEnd: { endType: 'flange' },
      endEnd: { endType: 'flange' },
    };
  }
  if (cat === 'diagonal_cut') {
    return {
      category: 'diagonal_cut',
      lengthMm: 800,
      outerDiameterMm: null,
      cutEnd: 'end',
      diagonalCut: {
        angleDeg: 45,
        orientation: 'top',
        lengthReference: 'extreme_tip',
      },
      oppositeEnd: { endType: 'flange' },
    };
  }
  return {
    category: 'composite',
    outerDiameterMm: 76,
    inputMode: 'centerline_legs',
    initialDirection: '-Z',
    legs: [
      { direction: '-Z', lengthMm: 118, bendRadiusToNextMm: 95 },
      { direction: '+X', lengthMm: 3000, bendRadiusToNextMm: 95 },
      { direction: '-Y', lengthMm: 118 },
    ],
    steps: [],
    startEnd: { endType: 'flange' },
    endEnd: { endType: 'flange' },
  };
}

function parseOptionalNumber(val: string): number | null {
  const trimmed = val.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

const EndSpecEditor: React.FC<{
  title: string;
  spec: EndSpec;
  onChange: (next: EndSpec) => void;
  allowDiagonalCut?: boolean;
}> = ({ title, spec, onChange, allowDiagonalCut = true }) => {
  const fl = spec.flange ?? {};
  return (
    <div className="border border-slate-200 rounded-md p-3 space-y-2.5 bg-slate-50/70">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-800">{title}</span>
        <select
          aria-label={`Tipo de ${title}`}
          value={spec.endType}
          onChange={(e) => {
            const nextType = e.target.value as EndSpec['endType'];
            onChange({
              endType: nextType,
              flange: nextType === 'flange' ? fl : null,
              diagonalCut:
                nextType === 'diagonal_cut'
                  ? spec.diagonalCut ?? { angleDeg: 45, orientation: 'top', lengthReference: 'extreme_tip' }
                  : null,
            });
          }}
          className="px-2 py-1 text-xs border border-slate-300 rounded bg-white"
        >
          <option value="plain">Ponta Lisa / Reta</option>
          <option value="flange">Flangeada</option>
          {allowDiagonalCut && <option value="diagonal_cut">Corte Diagonal</option>}
        </select>
      </div>

      {spec.endType === 'flange' && (
        <div className="grid grid-cols-2 gap-2 pt-1">
          <div>
            <label className="block text-[11px] text-slate-600 mb-0.5">Espessura (mm, opc.)</label>
            <input
              type="number"
              step="0.5"
              placeholder="Genérico"
              value={fl.thicknessMm ?? ''}
              onChange={(e) =>
                onChange({ ...spec, flange: { ...fl, thicknessMm: parseOptionalNumber(e.target.value) } })
              }
              className="w-full px-2 py-1 text-xs border border-slate-300 rounded bg-white font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 mb-0.5">Ø Externo Flange (mm, opc.)</label>
            <input
              type="number"
              step="0.5"
              placeholder="Genérico"
              value={fl.outerDiameterMm ?? ''}
              onChange={(e) =>
                onChange({ ...spec, flange: { ...fl, outerDiameterMm: parseOptionalNumber(e.target.value) } })
              }
              className="w-full px-2 py-1 text-xs border border-slate-300 rounded bg-white font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 mb-0.5">Qtd. Furos (opc.)</label>
            <input
              type="number"
              step="1"
              min="0"
              placeholder="—"
              value={fl.boltCount ?? ''}
              onChange={(e) =>
                onChange({ ...spec, flange: { ...fl, boltCount: parseOptionalNumber(e.target.value) } })
              }
              className="w-full px-2 py-1 text-xs border border-slate-300 rounded bg-white font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 mb-0.5">Ø Furo (mm, opc.)</label>
            <input
              type="number"
              step="0.5"
              placeholder="—"
              value={fl.boltHoleDiameterMm ?? ''}
              onChange={(e) =>
                onChange({
                  ...spec,
                  flange: { ...fl, boltHoleDiameterMm: parseOptionalNumber(e.target.value) },
                })
              }
              className="w-full px-2 py-1 text-xs border border-slate-300 rounded bg-white font-mono"
            />
          </div>
          <div className="col-span-2">
            <label className="block text-[11px] text-slate-600 mb-0.5">
              Ø Distribuição / PCD dos Furos (mm, opc.)
            </label>
            <input
              type="number"
              step="0.5"
              placeholder="—"
              value={fl.boltCircleDiameterMm ?? ''}
              onChange={(e) =>
                onChange({
                  ...spec,
                  flange: { ...fl, boltCircleDiameterMm: parseOptionalNumber(e.target.value) },
                })
              }
              className="w-full px-2 py-1 text-xs border border-slate-300 rounded bg-white font-mono"
            />
          </div>
        </div>
      )}

      {spec.endType === 'diagonal_cut' && spec.diagonalCut && (
        <div className="grid grid-cols-2 gap-2 pt-1">
          <div>
            <label className="block text-[11px] text-slate-600 mb-0.5">Ângulo Corte (°)</label>
            <input
              type="number"
              step="0.5"
              value={spec.diagonalCut.angleDeg}
              onChange={(e) =>
                onChange({
                  ...spec,
                  diagonalCut: { ...spec.diagonalCut!, angleDeg: Number(e.target.value) },
                })
              }
              className="w-full px-2 py-1 text-xs border border-slate-300 rounded bg-white font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-600 mb-0.5">Orientação</label>
            <select
              value={spec.diagonalCut.orientation}
              onChange={(e) =>
                onChange({
                  ...spec,
                  diagonalCut: {
                    ...spec.diagonalCut!,
                    orientation: e.target.value as NonNullable<EndSpec['diagonalCut']>['orientation'],
                  },
                })
              }
              className="w-full px-2 py-1 text-xs border border-slate-300 rounded bg-white"
            >
              <option value="top">Superior</option>
              <option value="bottom">Inferior</option>
              <option value="left">Esquerda (+Y)</option>
              <option value="right">Direita (-Y)</option>
            </select>
          </div>
        </div>
      )}
    </div>
  );
};

export const PartEditorPage: React.FC<PartEditorPageProps> = ({
  projects,
  selectedProjectId,
  onSelectProject,
  editingPart,
  initialTemplate,
  settings,
  onSavedPart,
}) => {
  const [partId, setPartId] = useState<number | null>(editingPart?.id ?? null);
  const [partNumber, setPartNumber] = useState(editingPart?.partNumber ?? 'PC-01');
  const [partName, setPartName] = useState(editingPart?.name ?? 'Nova Tubulação');
  const [quantity, setQuantity] = useState(editingPart?.quantity ?? 1);
  const [notes, setNotes] = useState(editingPart?.notes ?? '');
  const [params, setParams] = useState<PartParameters>(
    editingPart?.parameters ?? initialTemplate?.params ?? defaultParamsForCategory('straight'),
  );
  const [dimensionOffsets, setDimensionOffsets] = useState<Record<string, number>>(
    editingPart?.dimensionOffsets ?? {},
  );

  const [presets, setPresets] = useState<BendRadiusPreset[]>([]);
  const [calcResult, setCalcResult] = useState<GeometryCalculationResult | null>(null);
  const [activeView, setActiveView] = useState<ViewType | 'ALL_ORTHO'>('ALL_ORTHO');
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    api.listBendPresets().then(setPresets).catch(() => {});
  }, []);

  useEffect(() => {
    if (editingPart) {
      setPartId(editingPart.id);
      setPartNumber(editingPart.partNumber);
      setPartName(editingPart.name);
      setQuantity(editingPart.quantity);
      setNotes(editingPart.notes);
      setParams(editingPart.parameters);
      setDimensionOffsets(editingPart.dimensionOffsets ?? {});
      setStatusMessage(null);
      setErrorMessage(null);
    } else if (initialTemplate) {
      setPartId(null);
      setPartName(initialTemplate.name);
      setParams(initialTemplate.params);
      setDimensionOffsets({});
    }
  }, [editingPart, initialTemplate]);

  useEffect(() => {
    let active = true;
    api
      .calculateGeometry(params, dimensionOffsets)
      .then((res) => {
        if (active) setCalcResult(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [params, dimensionOffsets]);

  const handleSavePart = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId) {
      setErrorMessage('Selecione um projeto para salvar a peça.');
      return;
    }
    setSaving(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const saved = partId
        ? await api.updatePart(partId, {
            partNumber,
            name: partName,
            quantity,
            parameters: params,
            dimensionOffsets,
            notes,
          })
        : await api.createPart(selectedProjectId, {
            partNumber,
            name: partName,
            quantity,
            parameters: params,
            dimensionOffsets,
            notes,
          });
      setPartId(saved.id);
      setStatusMessage(`Peça ${saved.partNumber} salva com sucesso.`);
      onSavedPart(saved);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Erro ao salvar peça.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAsTemplate = async () => {
    try {
      await api.createTemplate({
        name: `${partName} (${partNumber})`,
        description: notes || `Modelo salvo a partir do editor (${params.category})`,
        parameters: params,
      });
      setStatusMessage('Modelo salvo na Biblioteca.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Erro ao salvar modelo.');
    }
  };

  const exportView: ViewType = activeView === 'ALL_ORTHO' ? 'FRONT' : activeView;

  return (
    <div className="space-y-4">
      {/* Cabeçalho do Editor */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">Editor Paramétrico de Peças</h1>
          <p className="text-xs text-slate-600">
            Todas as dimensões lineares em milímetros (mm). Diâmetro do tubo é opcional.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Projeto ativo"
            value={selectedProjectId ?? ''}
            onChange={(e) => onSelectProject(Number(e.target.value))}
            className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-md bg-white"
          >
            <option value="" disabled>
              Selecione um projeto...
            </option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} — {p.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={!calcResult?.valid}
            onClick={() =>
              api
                .exportPartDxf(params, dimensionOffsets, exportView, `${partNumber || 'peca'}.dxf`)
                .catch((err) => setErrorMessage(err.message))
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-md disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" />
            Exportar DXF
          </button>

          <button
            type="button"
            disabled={!calcResult?.valid}
            onClick={() =>
              api
                .exportPartPdf(params, dimensionOffsets, exportView, `${partNumber || 'peca'}.pdf`)
                .catch((err) => setErrorMessage(err.message))
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-md disabled:opacity-40"
          >
            <FileText className="w-3.5 h-3.5" />
            Exportar PDF
          </button>
        </div>
      </div>

      {/* Área dividida: Esquerda (Parâmetros) / Direita (Visualizador CAD) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <form
          onSubmit={handleSavePart}
          className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-4 space-y-4"
        >
          {/* Identificação da peça */}
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label htmlFor="part-number" className="block text-xs font-medium text-slate-700 mb-1">
                Identificação *
              </label>
              <input
                id="part-number"
                type="text"
                required
                value={partNumber}
                onChange={(e) => setPartNumber(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
              />
            </div>
            <div className="col-span-2">
              <label htmlFor="part-name" className="block text-xs font-medium text-slate-700 mb-1">
                Nome da Peça *
              </label>
              <input
                id="part-name"
                type="text"
                required
                value={partName}
                onChange={(e) => setPartName(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div className="col-span-2">
              <label htmlFor="part-category" className="block text-xs font-medium text-slate-700 mb-1">
                Categoria do Componente
              </label>
              <select
                id="part-category"
                value={params.category}
                onChange={(e) => {
                  const nextCat = e.target.value as PartParameters['category'];
                  setParams(defaultParamsForCategory(nextCat));
                  setDimensionOffsets({});
                }}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white font-medium"
              >
                {COMPONENT_FAMILIES.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="part-qty" className="block text-xs font-medium text-slate-700 mb-1">
                Quantidade
              </label>
              <input
                id="part-qty"
                type="number"
                min={1}
                value={quantity}
                onChange={(e) => setQuantity(Math.max(1, Number(e.target.value)))}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
              />
            </div>
          </div>

          {/* Diâmetro externo opcional */}
          <div>
            <label htmlFor="pipe-od" className="block text-xs font-medium text-slate-700 mb-1">
              Diâmetro Externo do Tubo (mm — opcional)
            </label>
            <input
              id="pipe-od"
              type="number"
              step="0.1"
              placeholder={`Opcional (padrão visual genérico: ${settings.representation.genericPipeOuterDiameterMm} mm)`}
              value={params.outerDiameterMm ?? ''}
              onChange={(e) =>
                setParams({ ...params, outerDiameterMm: parseOptionalNumber(e.target.value) })
              }
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
            />
          </div>

          {/* Formulário Dinâmico por Categoria */}
          {params.category === 'straight' && (
            <div className="space-y-3 border-t border-slate-200 pt-3">
              <div>
                <label htmlFor="straight-len" className="block text-xs font-medium text-slate-700 mb-1">
                  Comprimento Total (mm) *
                </label>
                <input
                  id="straight-len"
                  type="number"
                  step="0.5"
                  value={params.lengthMm}
                  onChange={(e) =>
                    setParams({ ...(params as StraightPipeParams), lengthMm: Number(e.target.value) })
                  }
                  className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded font-mono"
                />
              </div>
              <EndSpecEditor
                title="Extremidade Inicial (Esquerda)"
                spec={params.startEnd}
                onChange={(s) => setParams({ ...(params as StraightPipeParams), startEnd: s })}
              />
              <EndSpecEditor
                title="Extremidade Final (Direita)"
                spec={params.endEnd}
                onChange={(s) => setParams({ ...(params as StraightPipeParams), endEnd: s })}
              />
            </div>
          )}

          {params.category === 'diagonal_cut' && (
            <div className="space-y-3 border-t border-slate-200 pt-3">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="diag-len" className="block text-xs font-medium text-slate-700 mb-1">
                    Comprimento Total (mm) *
                  </label>
                  <input
                    id="diag-len"
                    type="number"
                    step="0.5"
                    value={params.lengthMm}
                    onChange={(e) =>
                      setParams({
                        ...(params as DiagonalCutPipeParams),
                        lengthMm: Number(e.target.value),
                      })
                    }
                    className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="diag-angle" className="block text-xs font-medium text-slate-700 mb-1">
                    Ângulo do Corte (°) *
                  </label>
                  <input
                    id="diag-angle"
                    type="number"
                    step="0.5"
                    value={params.diagonalCut.angleDeg}
                    onChange={(e) =>
                      setParams({
                        ...(params as DiagonalCutPipeParams),
                        diagonalCut: {
                          ...params.diagonalCut,
                          angleDeg: Number(e.target.value),
                        },
                      })
                    }
                    className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Extremidade do Corte</label>
                  <select
                    value={params.cutEnd}
                    onChange={(e) =>
                      setParams({
                        ...(params as DiagonalCutPipeParams),
                        cutEnd: e.target.value as 'start' | 'end',
                      })
                    }
                    className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                  >
                    <option value="end">Direita (Final)</option>
                    <option value="start">Esquerda (Inicial)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Orientação do Corte</label>
                  <select
                    value={params.diagonalCut.orientation}
                    onChange={(e) =>
                      setParams({
                        ...(params as DiagonalCutPipeParams),
                        diagonalCut: {
                          ...params.diagonalCut,
                          orientation: e.target.value as DiagonalCutPipeParams['diagonalCut']['orientation'],
                        },
                      })
                    }
                    className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                  >
                    <option value="top">Superior</option>
                    <option value="bottom">Inferior</option>
                    <option value="left">Esquerda (+Y)</option>
                    <option value="right">Direita (-Y)</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Referência de Medição do Comprimento
                </label>
                <select
                  value={params.diagonalCut.lengthReference}
                  onChange={(e) =>
                    setParams({
                      ...(params as DiagonalCutPipeParams),
                      diagonalCut: {
                        ...params.diagonalCut,
                        lengthReference: e.target.value as 'extreme_tip' | 'centerline',
                      },
                    })
                  }
                  className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                >
                  <option value="extreme_tip">Até a ponta extrema do corte (Padrão Teste 2)</option>
                  <option value="centerline">Até o eixo central do corte</option>
                </select>
              </div>
              <EndSpecEditor
                title="Extremidade Oposta"
                spec={params.oppositeEnd}
                allowDiagonalCut={false}
                onChange={(s) => setParams({ ...(params as DiagonalCutPipeParams), oppositeEnd: s })}
              />
            </div>
          )}

          {params.category === 'bend' && (
            <div className="space-y-3 border-t border-slate-200 pt-3">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="bend-entry" className="block text-xs font-medium text-slate-700 mb-1">
                    Perna Entrada (mm) *
                  </label>
                  <input
                    id="bend-entry"
                    type="number"
                    step="0.5"
                    value={params.entryLengthMm}
                    onChange={(e) =>
                      setParams({ ...(params as BendPipeParams), entryLengthMm: Number(e.target.value) })
                    }
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="bend-exit" className="block text-xs font-medium text-slate-700 mb-1">
                    Perna Saída (mm) *
                  </label>
                  <input
                    id="bend-exit"
                    type="number"
                    step="0.5"
                    value={params.exitLengthMm}
                    onChange={(e) =>
                      setParams({ ...(params as BendPipeParams), exitLengthMm: Number(e.target.value) })
                    }
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="bend-angle" className="block text-xs font-medium text-slate-700 mb-1">
                    Ângulo da Curva (°) *
                  </label>
                  <input
                    id="bend-angle"
                    type="number"
                    step="0.5"
                    value={params.bendAngleDeg}
                    onChange={(e) =>
                      setParams({ ...(params as BendPipeParams), bendAngleDeg: Number(e.target.value) })
                    }
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Modo de Cotagem</label>
                  <select
                    value={params.legDimensionMode}
                    onChange={(e) =>
                      setParams({
                        ...(params as BendPipeParams),
                        legDimensionMode: e.target.value as BendPipeParams['legDimensionMode'],
                      })
                    }
                    className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                  >
                    <option value="centerline_to_end">Eixo à Extremidade</option>
                    <option value="tangent_length">Trechos Tangentes</option>
                  </select>
                </div>
              </div>

              {/* Raio de curvatura obrigatório (informado ou preset) */}
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="bend-radius" className="block text-xs font-medium text-slate-700 mb-1">
                    Raio de Curvatura (mm) *
                  </label>
                  <input
                    id="bend-radius"
                    type="number"
                    step="0.5"
                    placeholder="Obrigatório"
                    value={params.bendRadiusMm ?? ''}
                    onChange={(e) =>
                      setParams({
                        ...(params as BendPipeParams),
                        bendRadiusMm: parseOptionalNumber(e.target.value),
                        bendRadiusPresetId: null,
                      })
                    }
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="bend-preset" className="block text-xs font-medium text-slate-700 mb-1">
                    Ou Selecionar Preset
                  </label>
                  <select
                    id="bend-preset"
                    value={params.bendRadiusPresetId ?? ''}
                    onChange={(e) => {
                      const id = e.target.value ? Number(e.target.value) : null;
                      const found = presets.find((p) => p.id === id);
                      setParams({
                        ...(params as BendPipeParams),
                        bendRadiusPresetId: id,
                        bendRadiusMm: found ? found.radiusMm : params.bendRadiusMm,
                      });
                    }}
                    className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                  >
                    <option value="">Manual...</option>
                    {presets.map((pr) => (
                      <option key={pr.id} value={pr.id}>
                        {pr.name} ({pr.radiusMm} mm)
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Direção Inicial</label>
                  <select
                    value={params.initialDirection}
                    onChange={(e) =>
                      setParams({
                        ...(params as BendPipeParams),
                        initialDirection: e.target.value as DirectionAxis,
                      })
                    }
                    className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white font-mono"
                  >
                    {(['+X', '-X', '+Y', '-Y', '+Z', '-Z'] as DirectionAxis[]).map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Sentido da Curva</label>
                  <select
                    value={params.bendDirection}
                    onChange={(e) =>
                      setParams({
                        ...(params as BendPipeParams),
                        bendDirection: e.target.value as BendPipeParams['bendDirection'],
                      })
                    }
                    className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white font-mono"
                  >
                    {(['+X', '-X', '+Y', '-Y', '+Z', '-Z'] as DirectionAxis[]).map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <EndSpecEditor
                title="Extremidade Inicial"
                spec={params.startEnd}
                allowDiagonalCut={false}
                onChange={(s) => setParams({ ...(params as BendPipeParams), startEnd: s })}
              />
              <EndSpecEditor
                title="Extremidade Final"
                spec={params.endEnd}
                allowDiagonalCut={false}
                onChange={(s) => setParams({ ...(params as BendPipeParams), endEnd: s })}
              />
            </div>
          )}

          {params.category === 'offset' && (
            <div className="space-y-3 border-t border-slate-200 pt-3">
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Tipo de Desvio</label>
                  <select
                    value={params.offsetType}
                    onChange={(e) =>
                      setParams({
                        ...(params as OffsetPipeParams),
                        offsetType: e.target.value as OffsetPipeParams['offsetType'],
                      })
                    }
                    className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                  >
                    <option value="horizontal">Horizontal (ΔY)</option>
                    <option value="vertical">Vertical (ΔZ)</option>
                    <option value="combined">Combinado (ΔY + ΔZ)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Definição Geométrica</label>
                  <select
                    value={params.definitionMode}
                    onChange={(e) =>
                      setParams({
                        ...(params as OffsetPipeParams),
                        definitionMode: e.target.value as OffsetPipeParams['definitionMode'],
                      })
                    }
                    className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                  >
                    <option value="angle">Por Ângulo das Curvas</option>
                    <option value="advance">Por Avanço Axial</option>
                  </select>
                </div>

                {(params.offsetType === 'horizontal' || params.offsetType === 'combined') && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Desvio Horizontal ΔY (mm)
                    </label>
                    <input
                      type="number"
                      step="1"
                      value={params.horizontalOffsetMm}
                      onChange={(e) =>
                        setParams({
                          ...(params as OffsetPipeParams),
                          horizontalOffsetMm: Number(e.target.value),
                        })
                      }
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                    />
                  </div>
                )}

                {(params.offsetType === 'vertical' || params.offsetType === 'combined') && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Desvio Vertical ΔZ (mm)
                    </label>
                    <input
                      type="number"
                      step="1"
                      value={params.verticalOffsetMm}
                      onChange={(e) =>
                        setParams({
                          ...(params as OffsetPipeParams),
                          verticalOffsetMm: Number(e.target.value),
                        })
                      }
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                    />
                  </div>
                )}

                {params.definitionMode === 'angle' ? (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Ângulo (°)</label>
                    <input
                      type="number"
                      step="0.5"
                      value={params.bendAngleDeg ?? ''}
                      onChange={(e) =>
                        setParams({
                          ...(params as OffsetPipeParams),
                          bendAngleDeg: parseOptionalNumber(e.target.value),
                        })
                      }
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Avanço Axial (mm)</label>
                    <input
                      type="number"
                      step="1"
                      value={params.advanceMm ?? ''}
                      onChange={(e) =>
                        setParams({
                          ...(params as OffsetPipeParams),
                          advanceMm: parseOptionalNumber(e.target.value),
                        })
                      }
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Raio de Curvatura (mm) *
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    value={params.bendRadiusMm ?? ''}
                    onChange={(e) =>
                      setParams({
                        ...(params as OffsetPipeParams),
                        bendRadiusMm: parseOptionalNumber(e.target.value),
                      })
                    }
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Trecho Inicial (mm)</label>
                  <input
                    type="number"
                    step="1"
                    value={params.entryLengthMm}
                    onChange={(e) =>
                      setParams({
                        ...(params as OffsetPipeParams),
                        entryLengthMm: Number(e.target.value),
                      })
                    }
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Trecho Final (mm)</label>
                  <input
                    type="number"
                    step="1"
                    value={params.exitLengthMm}
                    onChange={(e) =>
                      setParams({
                        ...(params as OffsetPipeParams),
                        exitLengthMm: Number(e.target.value),
                      })
                    }
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded font-mono"
                  />
                </div>
              </div>
              <EndSpecEditor
                title="Extremidade Inicial"
                spec={params.startEnd}
                allowDiagonalCut={false}
                onChange={(s) => setParams({ ...(params as OffsetPipeParams), startEnd: s })}
              />
              <EndSpecEditor
                title="Extremidade Final"
                spec={params.endEnd}
                allowDiagonalCut={false}
                onChange={(s) => setParams({ ...(params as OffsetPipeParams), endEnd: s })}
              />
            </div>
          )}

          {params.category === 'composite' && (
            <div className="space-y-3 border-t border-slate-200 pt-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800">Pernas por Eixos Ortogonais 3D</span>
                <button
                  type="button"
                  onClick={() =>
                    setParams({
                      ...(params as CompositePipeParams),
                      legs: [...params.legs, { direction: '+X', lengthMm: 500, bendRadiusToNextMm: 95 }],
                    })
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium bg-slate-100 hover:bg-slate-200 rounded"
                >
                  <Plus className="w-3 h-3" />
                  Adicionar Perna
                </button>
              </div>
              <div className="space-y-2">
                {params.legs.map((leg, i) => (
                  <div key={i} className="grid grid-cols-12 gap-1.5 items-end bg-slate-50 p-2 rounded border border-slate-200">
                    <div className="col-span-3">
                      <label className="block text-[10px] text-slate-600">Eixo #{i + 1}</label>
                      <select
                        value={leg.direction}
                        onChange={(e) => {
                          const legs = [...params.legs];
                          legs[i] = { ...leg, direction: e.target.value as DirectionAxis };
                          setParams({ ...(params as CompositePipeParams), legs });
                        }}
                        className="w-full px-1.5 py-1 text-xs border border-slate-300 rounded bg-white font-mono"
                      >
                        {(['+X', '-X', '+Y', '-Y', '+Z', '-Z'] as DirectionAxis[]).map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-span-4">
                      <label className="block text-[10px] text-slate-600">Comp. (mm)</label>
                      <input
                        type="number"
                        value={leg.lengthMm}
                        onChange={(e) => {
                          const legs = [...params.legs];
                          legs[i] = { ...leg, lengthMm: Number(e.target.value) };
                          setParams({ ...(params as CompositePipeParams), legs });
                        }}
                        className="w-full px-1.5 py-1 text-xs border border-slate-300 rounded bg-white font-mono"
                      />
                    </div>
                    <div className="col-span-4">
                      {i < params.legs.length - 1 ? (
                        <>
                          <label className="block text-[10px] text-slate-600">Raio Próx. (mm)</label>
                          <input
                            type="number"
                            placeholder="Obrig."
                            value={leg.bendRadiusToNextMm ?? ''}
                            onChange={(e) => {
                              const legs = [...params.legs];
                              legs[i] = {
                                ...leg,
                                bendRadiusToNextMm: parseOptionalNumber(e.target.value),
                              };
                              setParams({ ...(params as CompositePipeParams), legs });
                            }}
                            className="w-full px-1.5 py-1 text-xs border border-slate-300 rounded bg-white font-mono"
                          />
                        </>
                      ) : (
                        <span className="text-[10px] text-slate-400">Fim</span>
                      )}
                    </div>
                    <div className="col-span-1 text-right">
                      {params.legs.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            const legs = params.legs.filter((_, idx) => idx !== i);
                            setParams({ ...(params as CompositePipeParams), legs });
                          }}
                          className="p-1 text-red-600 hover:text-red-800"
                          aria-label={`Remover perna ${i + 1}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              <EndSpecEditor
                title="Extremidade Inicial"
                spec={params.startEnd}
                allowDiagonalCut={false}
                onChange={(s) => setParams({ ...(params as CompositePipeParams), startEnd: s })}
              />
              <EndSpecEditor
                title="Extremidade Final"
                spec={params.endEnd}
                allowDiagonalCut={false}
                onChange={(s) => setParams({ ...(params as CompositePipeParams), endEnd: s })}
              />
            </div>
          )}

          {/* Observações */}
          <div>
            <label htmlFor="part-notes" className="block text-xs font-medium text-slate-700 mb-1">
              Observações da Peça
            </label>
            <input
              id="part-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded"
            />
          </div>

          {/* Validações do Motor Geométrico */}
          {calcResult && calcResult.issues.length > 0 && (
            <div className="space-y-1.5">
              {calcResult.issues.map((issue, idx) => (
                <div
                  key={idx}
                  className={`flex items-start gap-2 p-2.5 rounded-md text-xs border ${
                    issue.severity === 'error'
                      ? 'bg-red-50 border-red-200 text-red-800'
                      : 'bg-amber-50 border-amber-200 text-amber-800'
                  }`}
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{issue.message}</span>
                </div>
              ))}
            </div>
          )}

          {errorMessage && (
            <div className="p-2.5 bg-red-50 border border-red-200 rounded text-xs text-red-800">
              {errorMessage}
            </div>
          )}
          {statusMessage && (
            <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-800">
              {statusMessage}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              disabled={!calcResult?.valid}
              onClick={handleSaveAsTemplate}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md disabled:opacity-40"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              Salvar Modelo
            </button>
            <button
              type="submit"
              disabled={saving || !calcResult?.valid}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md disabled:opacity-40"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Salvando...' : partId ? 'Atualizar Peça' : 'Salvar Peça no Projeto'}
            </button>
          </div>
        </form>

        {/* Lado Direito: Visualizador CAD + Resumo Geométrico */}
        <div className="lg:col-span-7 space-y-3">
          <CadViewport
            geometry={calcResult?.geometry ?? null}
            settings={settings}
            activeView={activeView}
            onChangeView={setActiveView}
            partLabel={`${partNumber} · ${partName}`}
            quantity={quantity}
            dimensionOffsets={dimensionOffsets}
            onChangeDimensionOffset={(k, v) =>
              setDimensionOffsets((prev) => ({ ...prev, [k]: v }))
            }
            onResetDimensionOffsets={() => setDimensionOffsets({})}
          />

          {calcResult?.geometry && (
            <div className="bg-white border border-slate-200 rounded-lg p-3 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <div className="text-slate-500">Comp. Linha de Centro</div>
                <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                  {calcResult.geometry.geometry3d.totalCenterlineLengthMm.toFixed(1)} mm
                </div>
              </div>
              <div>
                <div className="text-slate-500">Envoltória 3D (X × Y × Z)</div>
                <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                  {calcResult.geometry.geometry3d.boundingBox.size.map((n) => Math.round(n)).join(' × ')} mm
                </div>
              </div>
              <div>
                <div className="text-slate-500">Diâmetro Usado</div>
                <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                  {calcResult.geometry.geometry3d.effectivePipeOdMm} mm{' '}
                  {calcResult.geometry.geometry3d.isGenericPipeOd ? '(genérico)' : ''}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Entidades / Flanges</div>
                <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                  {calcResult.geometry.geometry3d.primitives.length} seg ·{' '}
                  {calcResult.geometry.geometry3d.flanges.length} flange(s)
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
