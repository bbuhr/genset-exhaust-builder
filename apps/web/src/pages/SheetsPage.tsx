import React, { useEffect, useState } from 'react';
import { Download, FileSpreadsheet, FileText, Plus, Save, Trash2 } from 'lucide-react';
import { api } from '../api/client.ts';
import type {
  AppSettings,
  BendRadiusPreset,
  BomItem,
  MaterialCatalogItem,
  PartRecord,
  ProjectRecord,
  SheetFormat,
  SheetRecord,
  TitleBlockData,
} from '@genset/contracts';
import { SheetPreview } from '../components/SheetPreview.tsx';

interface SheetsPageProps {
  projects: ProjectRecord[];
  selectedProjectId: number | null;
  onSelectProject: (id: number) => void;
  settings: AppSettings;
}

export const SheetsPage: React.FC<SheetsPageProps> = ({
  projects,
  selectedProjectId,
  onSelectProject,
  settings,
}) => {
  const [parts, setParts] = useState<PartRecord[]>([]);
  const [sheets, setSheets] = useState<SheetRecord[]>([]);
  const [activeSheetId, setActiveSheetId] = useState<number | null>(null);
  const [bomItems, setBomItems] = useState<BomItem[]>([]);
  const [catalog, setCatalog] = useState<MaterialCatalogItem[]>([]);
  const [presets, setPresets] = useState<BendRadiusPreset[]>([]);

  // Estado editável da prancha ativa
  const [sheetName, setSheetName] = useState('Prancha 01');
  const [format, setFormat] = useState<SheetFormat>(settings.defaultSheetFormat);
  const [orientation, setOrientation] = useState<'landscape' | 'portrait'>('landscape');
  const [selectedPartIds, setSelectedPartIds] = useState<number[]>([]);
  const [includeBom, setIncludeBom] = useState(true);
  const [titleBlock, setTitleBlock] = useState<TitleBlockData>({
    company: settings.companyName,
    client: '',
    project: '',
    description: '',
    author: settings.defaultAuthor,
    reviewer: settings.defaultReviewer,
    date: new Date().toISOString().slice(0, 10),
    scale: 'AUTO',
    sheetNumber: '01/01',
    revision: '00',
    logoDataUrl: settings.companyLogoDataUrl,
  });

  // Novo item BOM
  const [bomCode, setBomCode] = useState('');
  const [bomDesc, setBomDesc] = useState('');
  const [bomQty, setBomQty] = useState(1);
  const [bomUnit, setBomUnit] = useState('UN');
  const [bomNotes, setBomNotes] = useState('');

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.listMaterials(), api.listBendPresets()])
      .then(([mats, prs]) => {
        setCatalog(mats);
        setPresets(prs);
      })
      .catch(() => {});
  }, []);

  const loadProjectBundle = async (projId: number) => {
    try {
      const [pList, sList, bList] = await Promise.all([
        api.listParts(projId),
        api.listSheets(projId),
        api.listBom(projId),
      ]);
      setParts(pList);
      setSheets(sList);
      setBomItems(bList);

      const proj = projects.find((p) => p.id === projId);
      if (sList.length > 0) {
        const s0 = sList[0];
        applySheetToState(s0);
      } else {
        setActiveSheetId(null);
        setSheetName('Prancha 01');
        setSelectedPartIds(pList.map((p) => p.id));
        setTitleBlock((prev) => ({
          ...prev,
          company: settings.companyName,
          client: proj?.client ?? '',
          project: proj?.code ?? '',
          description: proj?.name ?? '',
          logoDataUrl: settings.companyLogoDataUrl,
        }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar dados da prancha.');
    }
  };

  useEffect(() => {
    if (selectedProjectId) {
      loadProjectBundle(selectedProjectId);
    }
  }, [selectedProjectId]);

  const applySheetToState = (s: SheetRecord) => {
    setActiveSheetId(s.id);
    setSheetName(s.name);
    setFormat(s.format);
    setOrientation(s.orientation);
    setSelectedPartIds(s.partIds);
    setIncludeBom(s.includeBom);
    setTitleBlock({
      ...s.titleBlock,
      company: s.titleBlock.company || settings.companyName,
      logoDataUrl: s.titleBlock.logoDataUrl || settings.companyLogoDataUrl,
    });
  };

  const handleSaveSheet = async () => {
    if (!selectedProjectId) return;
    setError(null);
    setNotice(null);
    try {
      const payload = {
        name: sheetName,
        format,
        orientation,
        partIds: selectedPartIds,
        includeBom,
        titleBlock,
      };
      const saved = activeSheetId
        ? await api.updateSheet(activeSheetId, payload)
        : await api.createSheet(selectedProjectId, payload);
      setActiveSheetId(saved.id);
      const updatedList = await api.listSheets(selectedProjectId);
      setSheets(updatedList);
      setNotice('Configuração da prancha e carimbo salvos.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar prancha.');
    }
  };

  const handleAddBomItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId) return;
    try {
      await api.createBomItem(selectedProjectId, {
        code: bomCode,
        description: bomDesc,
        quantity: bomQty,
        unit: bomUnit,
        notes: bomNotes,
      });
      setBomCode('');
      setBomDesc('');
      setBomQty(1);
      setBomNotes('');
      setBomItems(await api.listBom(selectedProjectId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao adicionar material.');
    }
  };

  const presetMap: Record<number, number> = {};
  for (const p of presets) presetMap[p.id] = p.radiusMm;

  const selectedParts = parts.filter((p) => selectedPartIds.includes(p.id));

  const exportPayload = {
    projectId: selectedProjectId ?? 0,
    format,
    orientation,
    partIds: selectedPartIds,
    includeBom,
    titleBlock,
  };

  const handleDwgClick = async () => {
    setError(null);
    setNotice(null);
    try {
      await api.exportSheetDwg(exportPayload);
      setNotice('Arquivo DWG gerado com sucesso.');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Conversor DWG indisponível neste ambiente. Utilize o botão DXF.',
      );
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
            Pranchas Técnicas e Lista de Materiais
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Organize peças na prancha, configure carimbo e logotipo, gerencie materiais e exporte em DXF, PDF, XLSX ou DWG.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Projeto selecionado para prancha"
            value={selectedProjectId ?? ''}
            onChange={(e) => onSelectProject(Number(e.target.value))}
            className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-md bg-white"
          >
            {projects.length === 0 && <option value="">Nenhum projeto disponível</option>}
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} — {p.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={!selectedProjectId}
            onClick={() =>
              api
                .exportSheetDxf(exportPayload, `${titleBlock.project || 'prancha'}.dxf`)
                .catch((err) => setError(err.message))
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md"
          >
            <Download className="w-3.5 h-3.5" />
            Exportar DXF
          </button>

          <button
            type="button"
            disabled={!selectedProjectId}
            onClick={handleDwgClick}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-md"
          >
            <Download className="w-3.5 h-3.5" />
            Converter DWG
          </button>

          <button
            type="button"
            disabled={!selectedProjectId}
            onClick={() =>
              api
                .exportSheetPdf(exportPayload, `${titleBlock.project || 'prancha'}.pdf`)
                .catch((err) => setError(err.message))
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-md"
          >
            <FileText className="w-3.5 h-3.5" />
            Exportar PDF
          </button>

          <button
            type="button"
            disabled={!selectedProjectId}
            onClick={() =>
              selectedProjectId &&
              api
                .exportBomXlsx(selectedProjectId, `${titleBlock.project || 'materiais'}_BOM.xlsx`)
                .catch((err) => setError(err.message))
            }
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-md"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Exportar BOM (XLSX)
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 bg-amber-50 border border-amber-300 rounded-lg text-sm text-amber-900">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-800">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Coluna Esquerda: Configuração da Prancha + Peças + Carimbo */}
        <div className="xl:col-span-4 space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Formato e Peças na Prancha</h2>
              {sheets.length > 0 && (
                <select
                  aria-label="Selecionar prancha salva"
                  value={activeSheetId ?? ''}
                  onChange={(e) => {
                    const found = sheets.find((s) => s.id === Number(e.target.value));
                    if (found) applySheetToState(found);
                  }}
                  className="px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                >
                  {sheets.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2">
                <label className="block text-[11px] text-slate-600 mb-0.5">Nome da Prancha</label>
                <input
                  type="text"
                  value={sheetName}
                  onChange={(e) => setSheetName(e.target.value)}
                  className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-0.5">Formato</label>
                <select
                  value={format}
                  onChange={(e) => setFormat(e.target.value as SheetFormat)}
                  className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white font-mono"
                >
                  {(['A4', 'A3', 'A2', 'A1', 'A0'] as SheetFormat[]).map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-700">Peças Incluídas:</span>
              {parts.length === 0 ? (
                <p className="text-xs text-slate-500">Nenhuma peça cadastrada neste projeto.</p>
              ) : (
                <div className="max-h-40 overflow-y-auto border border-slate-200 rounded divide-y divide-slate-100">
                  {parts.map((part) => {
                    const checked = selectedPartIds.includes(part.id);
                    return (
                      <label
                        key={part.id}
                        className="flex items-center gap-2 px-2.5 py-1.5 text-xs cursor-pointer hover:bg-slate-50"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedPartIds((prev) =>
                              checked ? prev.filter((id) => id !== part.id) : [...prev, part.id],
                            )
                          }
                        />
                        <span className="font-mono text-slate-600">{part.partNumber}</span>
                        <span className="truncate text-slate-900">{part.name}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700 pt-1">
              <input
                type="checkbox"
                checked={includeBom}
                onChange={(e) => setIncludeBom(e.target.checked)}
              />
              Incluir tabela de Lista de Materiais na prancha
            </label>
          </div>

          {/* Carimbo Técnico */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5">
            <h2 className="text-sm font-semibold text-slate-900">Carimbo Técnico</h2>
            <div className="grid grid-cols-2 gap-2">
              <div className="col-span-2">
                <label className="block text-[11px] text-slate-600 mb-0.5">Empresa</label>
                <input
                  type="text"
                  value={titleBlock.company}
                  onChange={(e) => setTitleBlock({ ...titleBlock, company: e.target.value })}
                  className="w-full px-2 py-1 text-xs border border-slate-300 rounded"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-0.5">Cliente</label>
                <input
                  type="text"
                  value={titleBlock.client}
                  onChange={(e) => setTitleBlock({ ...titleBlock, client: e.target.value })}
                  className="w-full px-2 py-1 text-xs border border-slate-300 rounded"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-0.5">Código Projeto</label>
                <input
                  type="text"
                  value={titleBlock.project}
                  onChange={(e) => setTitleBlock({ ...titleBlock, project: e.target.value })}
                  className="w-full px-2 py-1 text-xs border border-slate-300 rounded font-mono"
                />
              </div>
              <div className="col-span-2">
                <label className="block text-[11px] text-slate-600 mb-0.5">Descrição</label>
                <input
                  type="text"
                  value={titleBlock.description}
                  onChange={(e) => setTitleBlock({ ...titleBlock, description: e.target.value })}
                  className="w-full px-2 py-1 text-xs border border-slate-300 rounded"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-0.5">Desenho</label>
                <input
                  type="text"
                  value={titleBlock.author}
                  onChange={(e) => setTitleBlock({ ...titleBlock, author: e.target.value })}
                  className="w-full px-2 py-1 text-xs border border-slate-300 rounded"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-0.5">Conferência</label>
                <input
                  type="text"
                  value={titleBlock.reviewer}
                  onChange={(e) => setTitleBlock({ ...titleBlock, reviewer: e.target.value })}
                  className="w-full px-2 py-1 text-xs border border-slate-300 rounded"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-0.5">Data</label>
                <input
                  type="text"
                  value={titleBlock.date}
                  onChange={(e) => setTitleBlock({ ...titleBlock, date: e.target.value })}
                  className="w-full px-2 py-1 text-xs border border-slate-300 rounded font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-0.5">Escala</label>
                <input
                  type="text"
                  value={titleBlock.scale}
                  onChange={(e) => setTitleBlock({ ...titleBlock, scale: e.target.value })}
                  className="w-full px-2 py-1 text-xs border border-slate-300 rounded font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-0.5">Nº Prancha</label>
                <input
                  type="text"
                  value={titleBlock.sheetNumber}
                  onChange={(e) => setTitleBlock({ ...titleBlock, sheetNumber: e.target.value })}
                  className="w-full px-2 py-1 text-xs border border-slate-300 rounded font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-0.5">Revisão</label>
                <input
                  type="text"
                  value={titleBlock.revision}
                  onChange={(e) => setTitleBlock({ ...titleBlock, revision: e.target.value })}
                  className="w-full px-2 py-1 text-xs border border-slate-300 rounded font-mono"
                />
              </div>
            </div>

            <button
              type="button"
              onClick={handleSaveSheet}
              className="w-full mt-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md"
            >
              <Save className="w-3.5 h-3.5" />
              Salvar Prancha e Carimbo
            </button>
          </div>
        </div>

        {/* Coluna Direita: Prévia da Prancha + Gestão de BOM */}
        <div className="xl:col-span-8 space-y-5">
          <SheetPreview
            format={format}
            orientation={orientation}
            parts={selectedParts}
            bomItems={bomItems}
            includeBom={includeBom}
            titleBlock={titleBlock}
            settings={settings}
            presetRadiusMap={presetMap}
          />

          {/* Lista de Materiais do Projeto */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900">
                Lista de Materiais do Projeto (Opcional / Editável)
              </h2>
              <select
                aria-label="Adicionar rapidamente do catálogo"
                defaultValue=""
                onChange={(e) => {
                  const found = catalog.find((c) => c.id === Number(e.target.value));
                  if (found) {
                    setBomCode(found.code);
                    setBomDesc(found.description);
                    setBomUnit(found.unit);
                    setBomNotes(found.defaultNotes);
                  }
                }}
                className="px-2 py-1 text-xs border border-slate-300 rounded bg-white"
              >
                <option value="">Preencher do Catálogo...</option>
                {catalog.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} — {c.description}
                  </option>
                ))}
              </select>
            </div>

            <form
              onSubmit={handleAddBomItem}
              className="p-3 bg-slate-50 border-b border-slate-200 grid grid-cols-1 sm:grid-cols-12 gap-2"
            >
              <input
                type="text"
                required
                placeholder="Código"
                value={bomCode}
                onChange={(e) => setBomCode(e.target.value)}
                className="sm:col-span-2 px-2 py-1.5 text-xs border border-slate-300 rounded bg-white font-mono"
              />
              <input
                type="text"
                required
                placeholder="Descrição do material"
                value={bomDesc}
                onChange={(e) => setBomDesc(e.target.value)}
                className="sm:col-span-4 px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
              />
              <input
                type="number"
                step="1"
                min="1"
                required
                value={bomQty}
                onChange={(e) => setBomQty(Number(e.target.value))}
                className="sm:col-span-1 px-2 py-1.5 text-xs border border-slate-300 rounded bg-white font-mono"
              />
              <input
                type="text"
                required
                placeholder="Un."
                value={bomUnit}
                onChange={(e) => setBomUnit(e.target.value)}
                className="sm:col-span-1 px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
              />
              <input
                type="text"
                placeholder="Observações"
                value={bomNotes}
                onChange={(e) => setBomNotes(e.target.value)}
                className="sm:col-span-2 px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
              />
              <button
                type="submit"
                className="sm:col-span-2 inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded"
              >
                <Plus className="w-3.5 h-3.5" />
                Inserir
              </button>
            </form>

            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="py-2 px-3">Código</th>
                  <th className="py-2 px-3">Descrição</th>
                  <th className="py-2 px-3 text-right">Qtd</th>
                  <th className="py-2 px-3">Un.</th>
                  <th className="py-2 px-3">Observações</th>
                  <th className="py-2 px-3 text-right">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {bomItems.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-4 text-center text-slate-500">
                      Nenhum item na lista de materiais. Adicione manualmente ou pelo catálogo.
                    </td>
                  </tr>
                ) : (
                  bomItems.map((item) => (
                    <tr key={item.id}>
                      <td className="py-2 px-3 font-mono text-slate-700">{item.code}</td>
                      <td className="py-2 px-3 font-medium text-slate-900">{item.description}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{item.quantity}</td>
                      <td className="py-2 px-3 text-slate-600">{item.unit}</td>
                      <td className="py-2 px-3 text-slate-500">{item.notes || '—'}</td>
                      <td className="py-2 px-3 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            item.id &&
                            selectedProjectId &&
                            api
                              .deleteBomItem(item.id)
                              .then(() => api.listBom(selectedProjectId).then(setBomItems))
                              .catch((err) =>
                                setError(
                                  err instanceof Error ? err.message : 'Erro ao remover item.',
                                ),
                              )
                          }
                          aria-label={`Remover material ${item.code}`}
                          className="text-red-600 hover:text-red-800 p-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
