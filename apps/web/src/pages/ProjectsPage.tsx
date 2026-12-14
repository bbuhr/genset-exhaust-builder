import React, { useEffect, useState } from 'react';
import { Copy, Edit2, FolderPlus, Plus, Search, Trash2, Wrench } from 'lucide-react';
import { api } from '../api/client.ts';
import type { PartRecord, ProjectRecord } from '@genset/contracts';

interface ProjectsPageProps {
  selectedProjectId: number | null;
  onSelectProject: (projectId: number | null) => void;
  onOpenPartInEditor: (projectId: number, part?: PartRecord) => void;
  onOpenSheets: (projectId: number) => void;
  openCreateInitially?: boolean;
  onConsumedCreateFlag?: () => void;
}

export const ProjectsPage: React.FC<ProjectsPageProps> = ({
  selectedProjectId,
  onSelectProject,
  onOpenPartInEditor,
  onOpenSheets,
  openCreateInitially,
  onConsumedCreateFlag,
}) => {
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [parts, setParts] = useState<PartRecord[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<ProjectRecord | null>(null);
  const [formCode, setFormCode] = useState('');
  const [formName, setFormName] = useState('');
  const [formClient, setFormClient] = useState('');
  const [formDescription, setFormDescription] = useState('');

  const [confirmDeleteProject, setConfirmDeleteProject] = useState<ProjectRecord | null>(null);

  const loadProjects = async (q = search) => {
    setLoading(true);
    try {
      const list = await api.listProjects(q);
      setProjects(list);
      if (list.length > 0 && (!selectedProjectId || !list.some((p) => p.id === selectedProjectId))) {
        onSelectProject(list[0].id);
      } else if (list.length === 0) {
        onSelectProject(null);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao listar projetos.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadProjects('');
  }, []);

  useEffect(() => {
    if (openCreateInitially) {
      openNewForm();
      onConsumedCreateFlag?.();
    }
  }, [openCreateInitially]);

  useEffect(() => {
    if (!selectedProjectId) {
      setParts([]);
      return;
    }
    api
      .listParts(selectedProjectId)
      .then(setParts)
      .catch((err) => setError(err instanceof Error ? err.message : 'Erro ao carregar peças.'));
  }, [selectedProjectId]);

  const openNewForm = () => {
    setEditingProject(null);
    setFormCode('');
    setFormName('');
    setFormClient('');
    setFormDescription('');
    setFormOpen(true);
  };

  const openEditForm = (proj: ProjectRecord) => {
    setEditingProject(proj);
    setFormCode(proj.code);
    setFormName(proj.name);
    setFormClient(proj.client);
    setFormDescription(proj.description);
    setFormOpen(true);
  };

  const handleSaveProject = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingProject) {
        await api.updateProject(editingProject.id, {
          code: formCode,
          name: formName,
          client: formClient,
          description: formDescription,
        });
      } else {
        const created = await api.createProject({
          code: formCode,
          name: formName,
          client: formClient,
          description: formDescription,
          status: 'em_elaboracao',
        });
        onSelectProject(created.id);
      }
      setFormOpen(false);
      await loadProjects(search);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar projeto.');
    }
  };

  const handleDuplicate = async (proj: ProjectRecord) => {
    try {
      const cloned = await api.duplicateProject(proj.id);
      onSelectProject(cloned.id);
      await loadProjects(search);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao duplicar projeto.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteProject) return;
    try {
      await api.deleteProject(confirmDeleteProject.id);
      setConfirmDeleteProject(null);
      await loadProjects(search);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir projeto.');
    }
  };

  const handleDeletePart = async (partId: number) => {
    if (!selectedProjectId) return;
    try {
      await api.deletePart(partId);
      const updated = await api.listParts(selectedProjectId);
      setParts(updated);
      await loadProjects(search);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir peça.');
    }
  };

  const activeProject = projects.find((p) => p.id === selectedProjectId) ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Projetos de Engenharia</h1>
          <p className="text-sm text-slate-600 mt-1">
            Gerencie projetos, consulte históricos, duplique conjuntos e edite peças individuais.
          </p>
        </div>
        <button
          type="button"
          onClick={openNewForm}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap"
        >
          <FolderPlus className="w-4 h-4" />
          Novo Projeto
        </button>
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">{error}</div>
      )}

      {/* Formulário modal / painel de criação e edição */}
      {formOpen && (
        <form
          onSubmit={handleSaveProject}
          className="bg-white border border-slate-300 rounded-lg p-5 space-y-4"
        >
          <h2 className="text-base font-semibold text-slate-900">
            {editingProject ? `Editar Projeto: ${editingProject.code}` : 'Cadastrar Novo Projeto'}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label htmlFor="proj-code" className="block text-xs font-medium text-slate-700 mb-1">
                Código do Projeto *
              </label>
              <input
                id="proj-code"
                type="text"
                required
                value={formCode}
                onChange={(e) => setFormCode(e.target.value)}
                placeholder="Ex: PRJ-2026-01"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
            <div>
              <label htmlFor="proj-name" className="block text-xs font-medium text-slate-700 mb-1">
                Nome do Projeto *
              </label>
              <input
                id="proj-name"
                type="text"
                required
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder="Ex: Escapamento GMG 500 kVA"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
            <div>
              <label htmlFor="proj-client" className="block text-xs font-medium text-slate-700 mb-1">
                Cliente
              </label>
              <input
                id="proj-client"
                type="text"
                value={formClient}
                onChange={(e) => setFormClient(e.target.value)}
                placeholder="Nome do cliente"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
          </div>
          <div>
            <label htmlFor="proj-desc" className="block text-xs font-medium text-slate-700 mb-1">
              Descrição / Observações
            </label>
            <textarea
              id="proj-desc"
              rows={2}
              value={formDescription}
              onChange={(e) => setFormDescription(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md"
            >
              {editingProject ? 'Salvar Alterações' : 'Criar Projeto'}
            </button>
          </div>
        </form>
      )}

      {/* Modal de confirmação de exclusão */}
      {confirmDeleteProject && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">Confirmar Exclusão de Projeto</h3>
            <p className="text-sm text-slate-600">
              Deseja excluir permanentemente o projeto{' '}
              <span className="font-semibold text-slate-900">
                {confirmDeleteProject.code} — {confirmDeleteProject.name}
              </span>{' '}
              e todas as suas peças, pranchas e lista de materiais?
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteProject(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-4 py-2 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-md"
              >
                Excluir Projeto
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Lista de Projetos */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="p-3 border-b border-slate-200">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                aria-label="Buscar projetos"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  loadProjects(e.target.value);
                }}
                placeholder="Filtrar por código, nome ou cliente..."
                className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
          </div>

          <div className="divide-y divide-slate-200 max-h-[540px] overflow-y-auto">
            {loading ? (
              <div className="p-4 text-xs text-slate-500">Carregando projetos...</div>
            ) : projects.length === 0 ? (
              <div className="p-6 text-center text-sm text-slate-500">Nenhum projeto encontrado.</div>
            ) : (
              projects.map((proj) => {
                const selected = proj.id === selectedProjectId;
                return (
                  <div
                    key={proj.id}
                    className={`p-4 transition-colors ${
                      selected ? 'bg-slate-100' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => onSelectProject(proj.id)}
                        className="text-left flex-1 min-w-0"
                      >
                        <div className="text-xs font-mono text-slate-500">
                          {proj.code} · {proj.partsCount} peça(s)
                        </div>
                        <div className="text-sm font-semibold text-slate-900 truncate mt-0.5">
                          {proj.name}
                        </div>
                        {proj.client && (
                          <div className="text-xs text-slate-600 truncate mt-0.5">{proj.client}</div>
                        )}
                      </button>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditForm(proj)}
                          aria-label={`Editar ${proj.name}`}
                          title="Editar projeto"
                          className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 rounded"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDuplicate(proj)}
                          aria-label={`Duplicar ${proj.name}`}
                          title="Duplicar projeto"
                          className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 rounded"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteProject(proj)}
                          aria-label={`Excluir ${proj.name}`}
                          title="Excluir projeto"
                          className="p-1.5 text-red-600 hover:text-red-800 hover:bg-red-50 rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Detalhes e Peças do Projeto Selecionado */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          {!activeProject ? (
            <div className="p-10 text-center text-sm text-slate-500">
              Selecione ou crie um projeto para gerenciar suas peças.
            </div>
          ) : (
            <div>
              <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-mono text-slate-500">{activeProject.code}</div>
                  <h2 className="text-lg font-semibold text-slate-900">{activeProject.name}</h2>
                  {activeProject.description && (
                    <p className="text-xs text-slate-600 mt-1">{activeProject.description}</p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenSheets(activeProject.id)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
                  >
                    Abrir Pranchas
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenPartInEditor(activeProject.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Nova Peça
                  </button>
                </div>
              </div>

              {parts.length === 0 ? (
                <div className="p-8 text-center">
                  <p className="text-sm text-slate-600">Nenhuma peça cadastrada neste projeto.</p>
                  <button
                    type="button"
                    onClick={() => onOpenPartInEditor(activeProject.id)}
                    className="mt-3 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-md"
                  >
                    Adicionar Primeira Peça
                  </button>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                        <th className="py-2.5 px-4">ID</th>
                        <th className="py-2.5 px-4">Peça</th>
                        <th className="py-2.5 px-4">Categoria</th>
                        <th className="py-2.5 px-4 text-right">Qtd</th>
                        <th className="py-2.5 px-4 text-right">Comp. Eixo (mm)</th>
                        <th className="py-2.5 px-4 text-right">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 text-sm">
                      {parts.map((part) => (
                        <tr key={part.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 font-mono text-xs text-slate-700">{part.partNumber}</td>
                          <td className="py-2.5 px-4 font-medium text-slate-900">{part.name}</td>
                          <td className="py-2.5 px-4 text-xs text-slate-600">{part.category}</td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                            {String(part.quantity).padStart(2, '0')}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-700">
                            {part.geometrySummary?.totalCenterlineLengthMm?.toFixed(1) ?? '—'}
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => onOpenPartInEditor(activeProject.id, part)}
                                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-900"
                              >
                                <Wrench className="w-3.5 h-3.5" />
                                Editar CAD
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeletePart(part.id)}
                                aria-label={`Excluir peça ${part.partNumber}`}
                                className="p-1 text-red-600 hover:text-red-800"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
