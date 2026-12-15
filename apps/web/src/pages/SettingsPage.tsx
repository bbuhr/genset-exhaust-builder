import React, { useEffect, useState } from 'react';
import { Save, Upload } from 'lucide-react';
import { api } from '../api/client.ts';
import type { AppSettings, CADLayerName, SheetFormat } from '@genset/contracts';

interface SettingsPageProps {
  settings: AppSettings;
  onUpdated: (next: AppSettings) => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({ settings, onUpdated }) => {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setDraft((prev) => ({ ...prev, companyLogoDataUrl: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedMsg(null);
    setErrorMsg(null);
    try {
      const updated = await api.updateSettings(draft);
      onUpdated(updated);
      setSavedMsg('Configurações salvas com sucesso.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erro ao salvar configurações.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSave} className="space-y-6 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Configurações do Sistema</h1>
          <p className="text-sm text-slate-600 mt-1">
            Defina empresa, logotipo do carimbo, padrão de cotagem, representação genérica e layers CAD.
          </p>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
        >
          <Save className="w-4 h-4" />
          {saving ? 'Salvando...' : 'Salvar Configurações'}
        </button>
      </div>

      {savedMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-800">
          {savedMsg}
        </div>
      )}
      {errorMsg && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">{errorMsg}</div>
      )}

      {/* Empresa e Carimbo */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <h2 className="text-base font-semibold text-slate-900">Empresa, Responsáveis e Logotipo</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Nome da Empresa</label>
            <input
              type="text"
              placeholder="Informado pelo usuário"
              value={draft.companyName}
              onChange={(e) => setDraft({ ...draft, companyName: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Formato Padrão de Prancha</label>
            <select
              value={draft.defaultSheetFormat}
              onChange={(e) => setDraft({ ...draft, defaultSheetFormat: e.target.value as SheetFormat })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              {(['A4', 'A3', 'A2', 'A1', 'A0'] as SheetFormat[]).map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Responsável Padrão pelo Desenho</label>
            <input
              type="text"
              value={draft.defaultAuthor}
              onChange={(e) => setDraft({ ...draft, defaultAuthor: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Responsável Padrão pela Conferência</label>
            <input
              type="text"
              value={draft.defaultReviewer}
              onChange={(e) => setDraft({ ...draft, defaultReviewer: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
        </div>

        <div className="pt-2 flex flex-wrap items-center gap-4">
          <label className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            Carregar Logotipo (PNG / SVG / JPG)
            <input type="file" accept="image/*" onChange={handleLogoUpload} className="hidden" />
          </label>
          {draft.companyLogoDataUrl ? (
            <div className="flex items-center gap-3">
              <img
                src={draft.companyLogoDataUrl}
                alt="Logotipo configurado"
                className="h-10 w-auto border border-slate-200 rounded bg-white p-1"
              />
              <button
                type="button"
                onClick={() => setDraft({ ...draft, companyLogoDataUrl: '' })}
                className="text-xs text-red-600 hover:text-red-800"
              >
                Remover logotipo
              </button>
            </div>
          ) : (
            <span className="text-xs text-slate-500">
              Nenhum logotipo definido (área reservada no carimbo).
            </span>
          )}
        </div>
      </div>

      {/* Representação Genérica e Cotagem */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Representação Gráfica Genérica</h2>
          <p className="text-xs text-slate-500">
            Usado somente para visualização quando diâmetro ou flange não forem informados. Não gera cotas falsas.
          </p>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Diâmetro Visual Genérico do Tubo (mm)
            </label>
            <input
              type="number"
              min="10"
              step="1"
              value={draft.representation.genericPipeOuterDiameterMm}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  representation: {
                    ...draft.representation,
                    genericPipeOuterDiameterMm: Number(e.target.value),
                  },
                })
              }
              className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Aba Visual Genérica do Flange (mm)
            </label>
            <input
              type="number"
              min="5"
              step="1"
              value={draft.representation.genericFlangeOverhangMm}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  representation: {
                    ...draft.representation,
                    genericFlangeOverhangMm: Number(e.target.value),
                  },
                })
              }
              className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Espessura Visual Genérica do Flange (mm)
            </label>
            <input
              type="number"
              min="2"
              step="1"
              value={draft.representation.genericFlangeThicknessMm}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  representation: {
                    ...draft.representation,
                    genericFlangeThicknessMm: Number(e.target.value),
                  },
                })
              }
              className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded font-mono"
            />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Padrão de Cotagem Automática</h2>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Altura Base Texto (mm)</label>
              <input
                type="number"
                min="4"
                value={draft.dimensioning.textHeightMm}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    dimensioning: { ...draft.dimensioning, textHeightMm: Number(e.target.value) },
                  })
                }
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Tamanho do Tick 45° (mm)</label>
              <input
                type="number"
                min="3"
                value={draft.dimensioning.tickSizeMm}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    dimensioning: { ...draft.dimensioning, tickSizeMm: Number(e.target.value) },
                  })
                }
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Afastamento Padrão (mm)</label>
              <input
                type="number"
                min="10"
                value={draft.dimensioning.offsetStepMm}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    dimensioning: { ...draft.dimensioning, offsetStepMm: Number(e.target.value) },
                  })
                }
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Casas Decimais</label>
              <input
                type="number"
                min="0"
                max="3"
                value={draft.dimensioning.decimalPlaces}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    dimensioning: { ...draft.dimensioning, decimalPlaces: Number(e.target.value) },
                  })
                }
                className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded font-mono"
              />
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700 pt-1">
            <input
              type="checkbox"
              checked={draft.dimensioning.showRadiusPrefix}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  dimensioning: { ...draft.dimensioning, showRadiusPrefix: e.target.checked },
                })
              }
            />
            Exibir prefixo &quot;R&quot; nas cotas de raio de curvatura
          </label>
        </div>
      </div>

      {/* Layers CAD */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">Layers CAD, Cores, Espessuras e Tipos de Linha</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
                <th className="py-2.5 px-4">Layer</th>
                <th className="py-2.5 px-4">Finalidade</th>
                <th className="py-2.5 px-4">Cor Visual</th>
                <th className="py-2.5 px-4">Espessura (mm)</th>
                <th className="py-2.5 px-4">Tipo de Linha</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {(Object.keys(draft.layers) as CADLayerName[]).map((layerKey) => {
                const l = draft.layers[layerKey];
                return (
                  <tr key={layerKey}>
                    <td className="py-2.5 px-4 font-mono text-xs font-semibold text-slate-900">{l.layer}</td>
                    <td className="py-2.5 px-4 text-xs text-slate-600">{l.label}</td>
                    <td className="py-2.5 px-4">
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          aria-label={`Cor do layer ${l.layer}`}
                          value={l.colorHex}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              layers: {
                                ...draft.layers,
                                [layerKey]: { ...l, colorHex: e.target.value },
                              },
                            })
                          }
                          className="w-8 h-6 border border-slate-300 rounded cursor-pointer"
                        />
                        <span className="font-mono text-xs text-slate-600">{l.colorHex}</span>
                      </div>
                    </td>
                    <td className="py-2.5 px-4">
                      <input
                        type="number"
                        step="0.05"
                        min="0.05"
                        max="2"
                        value={l.lineWidthMm}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            layers: {
                              ...draft.layers,
                              [layerKey]: { ...l, lineWidthMm: Number(e.target.value) },
                            },
                          })
                        }
                        className="w-20 px-2 py-1 text-xs border border-slate-300 rounded font-mono"
                      />
                    </td>
                    <td className="py-2.5 px-4">
                      <select
                        value={l.lineType}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            layers: {
                              ...draft.layers,
                              [layerKey]: {
                                ...l,
                                lineType: e.target.value as typeof l.lineType,
                              },
                            },
                          })
                        }
                        className="px-2 py-1 text-xs border border-slate-300 rounded bg-white font-mono"
                      >
                        <option value="CONTINUOUS">CONTINUOUS</option>
                        <option value="DASHDOT">DASHDOT</option>
                        <option value="DASHED">DASHED</option>
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </form>
  );
};
