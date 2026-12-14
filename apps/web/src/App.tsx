import { useEffect, useState } from 'react';
import {
  BookOpen,
  Compass,
  FileSpreadsheet,
  FolderKanban,
  LayoutDashboard,
  Menu,
  Settings,
  X,
} from 'lucide-react';
import { api } from './api/client.ts';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type PartParameters,
  type PartRecord,
  type ProjectRecord,
} from '@genset/contracts';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { LibraryPage } from './pages/LibraryPage.tsx';
import { PartEditorPage } from './pages/PartEditorPage.tsx';
import { ProjectsPage } from './pages/ProjectsPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { SheetsPage } from './pages/SheetsPage.tsx';

type PageId = 'dashboard' | 'projects' | 'editor' | 'sheets' | 'library' | 'settings';

const NAV_ITEMS: { id: PageId; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'projects', label: 'Projetos', icon: FolderKanban },
  { id: 'editor', label: 'Editor de Peças', icon: Compass },
  { id: 'sheets', label: 'Pranchas', icon: FileSpreadsheet },
  { id: 'library', label: 'Biblioteca', icon: BookOpen },
  { id: 'settings', label: 'Configurações', icon: Settings },
];

export default function App() {
  const [page, setPage] = useState<PageId>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<number | null>(null);
  const [editingPart, setEditingPart] = useState<PartRecord | null>(null);
  const [templateToLoad, setTemplateToLoad] = useState<{ params: PartParameters; name: string } | null>(
    null,
  );
  const [openCreateProjectModal, setOpenCreateProjectModal] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);

  const refreshProjects = async () => {
    try {
      const list = await api.listProjects();
      setProjects(list);
      if (list.length > 0 && (!selectedProjectId || !list.some((p) => p.id === selectedProjectId))) {
        setSelectedProjectId(list[0].id);
      }
    } catch {
      // handled per page
    }
  };

  useEffect(() => {
    refreshProjects();
    api.getSettings().then(setSettings).catch(() => {});
  }, []);

  const navigateTo = (next: PageId) => {
    setPage(next);
    setMobileMenuOpen(false);
  };

  const activePageTitle = NAV_ITEMS.find((n) => n.id === page)?.label ?? 'Gerador CAD';

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Sidebar Desktop */}
      <aside className="hidden lg:flex lg:flex-col w-60 bg-white border-r border-slate-200 shrink-0">
        <div className="h-14 px-5 flex items-center border-b border-slate-200">
          <span className="font-bold text-base tracking-tight text-slate-900 whitespace-nowrap">
            EscapeCAD
          </span>
        </div>
        <nav aria-label="Navegação principal" className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = page === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTo(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </aside>

      {/* Drawer Mobile */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 bg-white border-r border-slate-200 flex flex-col h-full">
            <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200">
              <span className="font-bold text-base text-slate-900">EscapeCAD</span>
              <button
                type="button"
                aria-label="Fechar menu"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="p-3 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = page === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateTo(item.id)}
                    className={`w-full flex items-center gap-3 px-3 py-2 text-sm font-medium rounded-lg ${
                      active ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>
          <div className="flex-1 bg-slate-900/30" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      {/* Conteúdo Principal */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Abrir menu"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-700 hover:bg-slate-100 rounded-md"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm font-medium text-slate-600 truncate">
              <span className="text-slate-400">Engenharia</span>
              <span className="mx-2 text-slate-300">/</span>
              <span className="text-slate-900">{activePageTitle}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setEditingPart(null);
              setTemplateToLoad(null);
              navigateTo('editor');
            }}
            className="px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0"
          >
            Abrir Editor CAD
          </button>
        </header>

        <main className="flex-1 p-4 lg:p-6 max-w-[1600px] w-full mx-auto">
          {page === 'dashboard' && (
            <DashboardPage
              onNewProject={() => {
                setOpenCreateProjectModal(true);
                navigateTo('projects');
              }}
              onOpenProject={(proj) => {
                setSelectedProjectId(proj.id);
                navigateTo('projects');
              }}
              onNavigateEditor={(projId) => {
                setSelectedProjectId(projId);
                setEditingPart(null);
                navigateTo('editor');
              }}
            />
          )}

          {page === 'projects' && (
            <ProjectsPage
              selectedProjectId={selectedProjectId}
              onSelectProject={(id) => {
                setSelectedProjectId(id);
                refreshProjects();
              }}
              onOpenPartInEditor={(projId, part) => {
                setSelectedProjectId(projId);
                setEditingPart(part ?? null);
                setTemplateToLoad(null);
                navigateTo('editor');
              }}
              onOpenSheets={(projId) => {
                setSelectedProjectId(projId);
                navigateTo('sheets');
              }}
              openCreateInitially={openCreateProjectModal}
              onConsumedCreateFlag={() => setOpenCreateProjectModal(false)}
            />
          )}

          {page === 'editor' && (
            <PartEditorPage
              projects={projects}
              selectedProjectId={selectedProjectId}
              onSelectProject={setSelectedProjectId}
              editingPart={editingPart}
              initialTemplate={templateToLoad}
              settings={settings}
              onSavedPart={(saved) => {
                setEditingPart(saved);
                refreshProjects();
              }}
            />
          )}

          {page === 'sheets' && (
            <SheetsPage
              projects={projects}
              selectedProjectId={selectedProjectId}
              onSelectProject={setSelectedProjectId}
              settings={settings}
            />
          )}

          {page === 'library' && (
            <LibraryPage
              onUseTemplateInEditor={(params, name) => {
                setEditingPart(null);
                setTemplateToLoad({ params, name });
                navigateTo('editor');
              }}
            />
          )}

          {page === 'settings' && (
            <SettingsPage settings={settings} onUpdated={setSettings} />
          )}
        </main>
      </div>
    </div>
  );
}
