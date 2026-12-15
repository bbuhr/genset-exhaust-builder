import React, { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { api } from '../api/client.ts';
import {
  COMPONENT_FAMILIES,
  type BendRadiusPreset,
  type MaterialCatalogItem,
  type PartParameters,
  type PartTemplateItem,
} from '@genset/contracts';

interface LibraryPageProps {
  onUseTemplateInEditor: (params: PartParameters, name: string) => void;
}

export const LibraryPage: React.FC<LibraryPageProps> = ({ onUseTemplateInEditor }) => {
  const [presets, setPresets] = useState<BendRadiusPreset[]>([]);
  const [materials, setMaterials] = useState<MaterialCatalogItem[]>([]);
  const [templates, setTemplates] = useState<PartTemplateItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [presetName, setPresetName] = useState('');
  const [presetDiaLabel, setPresetDiaLabel] = useState('');
  const [presetRadius, setPresetRadius] = useState('');

  const [matCode, setMatCode] = useState('');
  const [matDesc, setMatDesc] = useState('');
  const [matUnit, setMatUnit] = useState('UN');
  const [matNotes, setMatNotes] = useState('');

  const loadAll = async () => {
    try {
      const [p, m, t] = await Promise.all([
        api.listBendPresets(),
        api.listMaterials(),
        api.listTemplates(),
      ]);
      setPresets(p);
      setMaterials(m);
      setTemplates(t);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar biblioteca.');
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleAddPreset = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.createBendPreset({
        name: presetName,
        nominalDiameterLabel: presetDiaLabel,
        radiusMm: Number(presetRadius),
        notes: '',
      });
      setPresetName('');
      setPresetDiaLabel('');
      setPresetRadius('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar preset.');
    }
  };

  const handleAddMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.createMaterial({
        code: matCode,
        description: matDesc,
        unit: matUnit,
        defaultNotes: matNotes,
      });
      setMatCode('');
      setMatDesc('');
      setMatNotes('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao cadastrar material.');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Biblioteca Técnica</h1>
        <p className="text-sm text-slate-600 mt-1">
          Consulte famílias modulares de componentes, raios de curvatura cadastrados, materiais de lista e modelos de peças.
        </p>
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">{error}</div>
      )}

      {/* Famílias Modulares */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <h2 className="text-base font-semibold text-slate-900">Famílias de Componentes Geométricos</h2>
        <p className="text-xs text-slate-500 mt-1">
          Arquitetura modular preparada para inclusão de novas famílias especiais sem reescrever o motor.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-3 mt-4">
          {COMPONENT_FAMILIES.map((fam) => (
            <div key={fam.id} className="border border-slate-200 rounded-md p-3 bg-slate-50">
              <div className="text-xs font-mono text-slate-500">{fam.id}</div>
              <div className="text-sm font-semibold text-slate-900 mt-0.5">{fam.name}</div>
              <p className="text-xs text-slate-600 mt-1">{fam.shortDescription}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Raios de Curvatura Cadastrados */}
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h2 className="text-base font-semibold text-slate-900">Raios de Curvatura Cadastrados</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              O motor não assume raios automaticamente; utilize estes presets ou informe manualmente no editor.
            </p>
          </div>
          <form onSubmit={handleAddPreset} className="p-4 border-b border-slate-200 bg-slate-50 grid grid-cols-1 sm:grid-cols-4 gap-2">
            <input
              type="text"
              required
              placeholder="Nome (ex: Raio 4&quot; Padrão)"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              className="sm:col-span-2 px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
            />
            <input
              type="number"
              step="0.1"
              min="1"
              required
              placeholder="Raio (mm)"
              value={presetRadius}
              onChange={(e) => setPresetRadius(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white font-mono"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded"
            >
              <Plus className="w-3.5 h-3.5" />
              Adicionar
            </button>
          </form>
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs text-slate-600 bg-slate-50">
                <th className="py-2 px-4">Nome</th>
                <th className="py-2 px-4">Ref. Diâmetro</th>
                <th className="py-2 px-4 text-right">Raio (mm)</th>
                <th className="py-2 px-4 text-right">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {presets.map((p) => (
                <tr key={p.id}>
                  <td className="py-2.5 px-4 font-medium text-slate-900">{p.name}</td>
                  <td className="py-2.5 px-4 text-xs text-slate-600">{p.nominalDiameterLabel || '—'}</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">{p.radiusMm}</td>
                  <td className="py-2.5 px-4 text-right">
                    <button
                      type="button"
                      onClick={() =>
                        api
                          .deleteBendPreset(p.id)
                          .then(loadAll)
                          .catch((err) =>
                            setError(err instanceof Error ? err.message : 'Erro ao remover preset.'),
                          )
                      }
                      aria-label={`Remover preset ${p.name}`}
                      className="text-red-600 hover:text-red-800 p-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Catálogo de Materiais (BOM) */}
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h2 className="text-base font-semibold text-slate-900">Catálogo de Materiais (BOM)</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Itens reutilizáveis na composição das listas de materiais das pranchas.
            </p>
          </div>
          <form onSubmit={handleAddMaterial} className="p-4 border-b border-slate-200 bg-slate-50 grid grid-cols-1 sm:grid-cols-5 gap-2">
            <input
              type="text"
              required
              placeholder="Código"
              value={matCode}
              onChange={(e) => setMatCode(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white font-mono"
            />
            <input
              type="text"
              required
              placeholder="Descrição (ex: Parafuso M12 x 40)"
              value={matDesc}
              onChange={(e) => setMatDesc(e.target.value)}
              className="sm:col-span-2 px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
            />
            <input
              type="text"
              required
              placeholder="Un."
              value={matUnit}
              onChange={(e) => setMatUnit(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded"
            >
              <Plus className="w-3.5 h-3.5" />
              Adicionar
            </button>
          </form>
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs text-slate-600 bg-slate-50">
                <th className="py-2 px-4">Código</th>
                <th className="py-2 px-4">Descrição</th>
                <th className="py-2 px-4">Unidade</th>
                <th className="py-2 px-4 text-right">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {materials.map((m) => (
                <tr key={m.id}>
                  <td className="py-2.5 px-4 font-mono text-xs text-slate-700">{m.code}</td>
                  <td className="py-2.5 px-4 font-medium text-slate-900">{m.description}</td>
                  <td className="py-2.5 px-4 text-xs text-slate-600">{m.unit}</td>
                  <td className="py-2.5 px-4 text-right">
                    <button
                      type="button"
                      onClick={() =>
                        api
                          .deleteMaterial(m.id)
                          .then(loadAll)
                          .catch((err) =>
                            setError(
                              err instanceof Error ? err.message : 'Erro ao remover material.',
                            ),
                          )
                      }
                      aria-label={`Remover material ${m.code}`}
                      className="text-red-600 hover:text-red-800 p-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modelos de Peças */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">Modelos de Peças Salvos</h2>
        </div>
        <div className="divide-y divide-slate-200">
          {templates.map((t) => (
            <div key={t.id} className="px-5 py-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-slate-900">{t.name}</div>
                <div className="text-xs text-slate-600">
                  {t.category} · {t.description || 'Sem descrição'}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onUseTemplateInEditor(t.parameters, t.name)}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md"
                >
                  Abrir no Editor
                </button>
                <button
                  type="button"
                  onClick={() =>
                    api
                      .deleteTemplate(t.id)
                      .then(loadAll)
                      .catch((err) =>
                        setError(err instanceof Error ? err.message : 'Erro ao remover modelo.'),
                      )
                  }
                  aria-label={`Excluir modelo ${t.name}`}
                  className="p-1.5 text-red-600 hover:text-red-800"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
