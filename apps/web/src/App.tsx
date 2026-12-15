import { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  Compass,
  FileSpreadsheet,
  FolderKanban,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  User as UserIcon,
  X,
} from 'lucide-react';
import { api } from './api/client.ts';
import { useAuth } from './auth/AuthContext.tsx';
import {
  formatHashForRoute,
  isAuthRoute,
  isPrivatePage,
  isSupabaseAuthCallbackHash,
  parseHashRoute,
  type AppPageId,
  type AuthRouteId,
} from './auth/navigation.ts';
import {
  AuthConfigErrorScreen,
  AuthLoadingScreen,
  AuthScreens,
} from './components/AuthScreens.tsx';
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

const NAV_ITEMS: { id: AppPageId; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'projects', label: 'Projetos', icon: FolderKanban },
  { id: 'editor', label: 'Editor de Peças', icon: Compass },
  { id: 'sheets', label: 'Pranchas', icon: FileSpreadsheet },
  { id: 'library', label: 'Biblioteca', icon: BookOpen },
  { id: 'settings', label: 'Configurações', icon: Settings },
];

function getInitialRouteState(): { initialPage: AppPageId; initialAuthView: AuthRouteId } {
  if (typeof window === 'undefined') {
    return { initialPage: 'dashboard', initialAuthView: 'login' };
  }
  const parsed = parseHashRoute(window.location.hash);
  if (isPrivatePage(parsed)) {
    return { initialPage: parsed, initialAuthView: 'login' };
  }
  if (isAuthRoute(parsed)) {
    return { initialPage: 'dashboard', initialAuthView: parsed };
  }
  return { initialPage: 'dashboard', initialAuthView: 'login' };
}

function updateWindowHash(route: AppPageId | AuthRouteId) {
  if (typeof window === 'undefined') return;
  if (isSupabaseAuthCallbackHash(window.location.hash)) return;
  const target = formatHashForRoute(route);
  if (window.location.hash !== target) {
    window.location.hash = target;
  }
}

export default function App() {
  const {
    user,
    loading,
    isAuthenticated,
    isRecoveryMode,
    configError,
    sessionExpired,
    authNotice,
    authError,
    signIn,
    signUp,
    signOut,
    resetPassword,
    updatePassword,
    cancelRecoveryMode,
    clearFeedback,
  } = useAuth();

  const [initialState] = useState(getInitialRouteState);
  const [page, setPage] = useState<AppPageId>(initialState.initialPage);
  const [authView, setAuthView] = useState<AuthRouteId>(initialState.initialAuthView);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<number | null>(null);
  const [editingPart, setEditingPart] = useState<PartRecord | null>(null);
  const [templateToLoad, setTemplateToLoad] = useState<{ params: PartParameters; name: string } | null>(
    null,
  );
  const [openCreateProjectModal, setOpenCreateProjectModal] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [signingOut, setSigningOut] = useState(false);

  const resetPrivateState = useCallback(() => {
    setProjects([]);
    setSelectedProjectId(null);
    setEditingPart(null);
    setTemplateToLoad(null);
    setOpenCreateProjectModal(false);
    setSettings(DEFAULT_APP_SETTINGS);
    setMobileMenuOpen(false);
  }, []);

  const refreshProjects = useCallback(async () => {
    if (!isAuthenticated || isRecoveryMode) return;
    try {
      const list = await api.listProjects();
      setProjects(list);
      setSelectedProjectId((prev) => {
        if (list.length === 0) return null;
        if (prev && list.some((p) => p.id === prev)) return prev;
        return list[0].id;
      });
    } catch {
      // handled per page or centrally on 401
    }
  }, [isAuthenticated, isRecoveryMode]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleHashChange = () => {
      if (isSupabaseAuthCallbackHash(window.location.hash)) {
        return;
      }
      const parsed = parseHashRoute(window.location.hash);
      if (isPrivatePage(parsed)) {
        setPage(parsed);
      } else if (isAuthRoute(parsed)) {
        setAuthView(parsed);
      }
    };

    window.addEventListener('hashchange', handleHashChange);
    return () => {
      window.removeEventListener('hashchange', handleHashChange);
    };
  }, []);

  useEffect(() => {
    if (loading) return;

    if (isRecoveryMode) {
      updateWindowHash('reset-password');
      return;
    }

    if (!isAuthenticated) {
      resetPrivateState();
      if (!isSupabaseAuthCallbackHash(typeof window !== 'undefined' ? window.location.hash : '')) {
        const parsed = typeof window !== 'undefined' ? parseHashRoute(window.location.hash) : null;
        if (parsed && isAuthRoute(parsed)) {
          setAuthView(parsed);
        } else if (!parsed) {
          updateWindowHash(authView);
        }
      }
      return;
    }

    updateWindowHash(page);
  }, [loading, isAuthenticated, isRecoveryMode, page, authView, resetPrivateState]);

  useEffect(() => {
    if (loading || !isAuthenticated || isRecoveryMode) {
      return;
    }

    let active = true;
    refreshProjects();
    api
      .getSettings()
      .then((loaded) => {
        if (active) setSettings(loaded);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [loading, isAuthenticated, isRecoveryMode, user?.id, refreshProjects]);

  const navigateTo = useCallback((next: AppPageId) => {
    setPage(next);
    setMobileMenuOpen(false);
    updateWindowHash(next);
  }, []);

  const handleChangeAuthMode = useCallback((next: AuthRouteId) => {
    setAuthView(next);
    updateWindowHash(next);
  }, []);

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await signOut();
      resetPrivateState();
      setPage('dashboard');
      setAuthView('login');
      updateWindowHash('login');
    } finally {
      setSigningOut(false);
    }
  };

  if (configError) {
    return <AuthConfigErrorScreen message={configError} />;
  }

  if (loading) {
    return <AuthLoadingScreen />;
  }

  if (isRecoveryMode) {
    return (
      <AuthScreens
        mode="reset-password"
        onChangeMode={handleChangeAuthMode}
        hasRecoverySession={isAuthenticated}
        sessionExpired={sessionExpired}
        authError={authError}
        authNotice={authNotice}
        onClearFeedback={clearFeedback}
        onSignIn={signIn}
        onSignUp={signUp}
        onResetPassword={resetPassword}
        onUpdatePassword={async (newPassword) => {
          const res = await updatePassword(newPassword);
          if (res.ok) {
            updateWindowHash(page);
          }
          return res;
        }}
        onCancelRecovery={async () => {
          await cancelRecoveryMode();
          setAuthView('login');
          updateWindowHash('login');
        }}
      />
    );
  }

  if (!isAuthenticated) {
    return (
      <AuthScreens
        mode={authView}
        onChangeMode={handleChangeAuthMode}
        hasRecoverySession={false}
        sessionExpired={sessionExpired}
        authError={authError}
        authNotice={authNotice}
        onClearFeedback={clearFeedback}
        onSignIn={signIn}
        onSignUp={signUp}
        onResetPassword={resetPassword}
        onUpdatePassword={updatePassword}
        onCancelRecovery={cancelRecoveryMode}
      />
    );
  }

  const activePageTitle = NAV_ITEMS.find((n) => n.id === page)?.label ?? 'Gerador CAD';
  const accountLabel = user?.email || 'Conta autenticada';

  return (
    <div key={user?.id ?? 'authenticated'} className="min-h-screen flex bg-slate-50 text-slate-900">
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
        <div className="p-3 border-t border-slate-200 space-y-2">
          <div className="flex items-center gap-2 px-2 py-1 text-xs text-slate-600">
            <UserIcon className="w-3.5 h-3.5 shrink-0 text-slate-500" />
            <span className="truncate" title={accountLabel}>
              {accountLabel}
            </span>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            disabled={signingOut}
            className="w-full flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            <span>{signingOut ? 'Saindo...' : 'Sair da conta'}</span>
          </button>
        </div>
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
            <nav className="flex-1 p-3 space-y-1">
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
            <div className="p-3 border-t border-slate-200 space-y-2">
              <div className="flex items-center gap-2 px-2 py-1 text-xs text-slate-600">
                <UserIcon className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                <span className="truncate" title={accountLabel}>
                  {accountLabel}
                </span>
              </div>
              <button
                type="button"
                onClick={handleSignOut}
                disabled={signingOut}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 rounded-md whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5 shrink-0" />
                <span>{signingOut ? 'Saindo...' : 'Sair da conta'}</span>
              </button>
            </div>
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

          <div className="flex items-center gap-3 shrink-0">
            <span
              className="hidden sm:inline-block max-w-[200px] truncate text-xs text-slate-600"
              title={accountLabel}
            >
              {accountLabel}
            </span>
            <button
              type="button"
              onClick={handleSignOut}
              disabled={signingOut}
              aria-label="Sair"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              <span>{signingOut ? 'Saindo...' : 'Sair'}</span>
            </button>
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
          </div>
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
