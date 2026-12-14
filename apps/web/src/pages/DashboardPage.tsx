import React, { useEffect, useState } from 'react';
import { ArrowRight, FolderPlus, Layers, Package } from 'lucide-react';
import { api, type DashboardData } from '../api/client.ts';
import type { ProjectRecord } from '@genset/contracts';

interface DashboardPageProps {
  onNewProject: () => void;
  onOpenProject: (project: ProjectRecord) => void;
  onNavigateEditor: (projectId: number) => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  onNewProject,
  onOpenProject,
  onNavigateEditor,
}) => {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .getDashboard()
      .then((res) => {
        if (active) {
          setData(res);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Erro ao carregar painel.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Visão Geral</h1>
          <p className="text-sm text-slate-600 mt-1">
            Geração paramétrica determinística de tubulações de escapamento para grupos geradores.
          </p>
        </div>
        <button
          type="button"
          onClick={onNewProject}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <FolderPlus className="w-4 h-4" />
          Novo Projeto
        </button>
      </div>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Métricas principais */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>Projetos Cadastrados</span>
            <Layers className="w-4 h-4 text-slate-400" />
          </div>
          <div className="mt-2 text-3xl font-bold text-slate-900 tabular-nums font-mono">
            {loading ? '—' : data?.totalProjects ?? 0}
          </div>
          <p className="text-xs text-slate-500 mt-1">Ativos e em documentação técnica</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>Peças Cadastradas</span>
            <Package className="w-4 h-4 text-slate-400" />
          </div>
          <div className="mt-2 text-3xl font-bold text-slate-900 tabular-nums font-mono">
            {loading ? '—' : data?.totalParts ?? 0}
          </div>
          <p className="text-xs text-slate-500 mt-1">Tubos retos, curvas, desvios e cortes</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>Pranchas Configuradas</span>
            <Layers className="w-4 h-4 text-slate-400" />
          </div>
          <div className="mt-2 text-3xl font-bold text-slate-900 tabular-nums font-mono">
            {loading ? '—' : data?.totalSheets ?? 0}
          </div>
          <p className="text-xs text-slate-500 mt-1">Prontas para exportação DXF / PDF</p>
        </div>
      </div>

      {/* Projetos recentes */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">Projetos Recentes</h2>
          <span className="text-xs text-slate-500 tabular-nums">
            {data ? `${data.recentProjects.length} exibidos` : ''}
          </span>
        </div>

        {loading ? (
          <div className="p-6 space-y-3">
            <div className="h-10 bg-slate-100 rounded animate-pulse" />
            <div className="h-10 bg-slate-100 rounded animate-pulse" />
          </div>
        ) : !data || data.recentProjects.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm font-medium text-slate-700">Nenhum projeto cadastrado</p>
            <p className="text-xs text-slate-500 mt-1">
              Crie seu primeiro projeto para iniciar o dimensionamento e geração das peças.
            </p>
            <button
              type="button"
              onClick={onNewProject}
              className="mt-4 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
            >
              Criar Primeiro Projeto
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                  <th className="py-2.5 px-4">Código</th>
                  <th className="py-2.5 px-4">Projeto</th>
                  <th className="py-2.5 px-4">Cliente</th>
                  <th className="py-2.5 px-4 text-right">Peças</th>
                  <th className="py-2.5 px-4">Atualizado</th>
                  <th className="py-2.5 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {data.recentProjects.map((proj) => (
                  <tr key={proj.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-mono text-xs text-slate-700">{proj.code}</td>
                    <td className="py-3 px-4 font-medium text-slate-900">{proj.name}</td>
                    <td className="py-3 px-4 text-slate-600">{proj.client || '—'}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {proj.partsCount}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500 tabular-nums">
                      {proj.updatedAt.slice(0, 10)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => onNavigateEditor(proj.id)}
                          className="text-xs font-medium text-blue-700 hover:text-blue-900 whitespace-nowrap"
                        >
                          Editor de Peças
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenProject(proj)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900 whitespace-nowrap"
                        >
                          Abrir
                          <ArrowRight className="w-3.5 h-3.5" />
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
    </div>
  );
};
