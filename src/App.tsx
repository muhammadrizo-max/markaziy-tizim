import { useEffect, useState } from 'react';
import {
  Bot,
  Globe,
  Plus,
  ShieldAlert,
  ShieldCheck,
  FileText,
  LogOut,
  Menu,
  X,
  Lock,
} from 'lucide-react';
import { api } from './lib/api';
import type { AuthStatusResponse, ProjectItem } from './types';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthGate } from './components/AuthGate';
import { ProjectWorkspace } from './components/ProjectWorkspace';
import { AddProjectModal } from './components/AddProjectModal';
import { KillSwitchModal } from './components/KillSwitchModal';
import { SecurityPanel } from './components/SecurityPanel';
import { AuditLogsPanel } from './components/AuditLogsPanel';

type ActiveView = 'project' | 'security' | 'audit';
type ProjectFilter = 'all' | 'telegram_bot' | 'web';

function VisionCoreConsole() {
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<number | null>(null);
  const [activeView, setActiveView] = useState<ActiveView>('project');
  const [projectFilter, setProjectFilter] = useState<ProjectFilter>('all');
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [killSwitchModalOpen, setKillSwitchModalOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);

  const loadAuthStatus = async () => {
    try {
      const status = await api.getAuthStatus();
      setAuthStatus(status);
      setBootError(null);
      return status;
    } catch (err) {
      setBootError(err instanceof Error ? err.message : 'Serverga ulanib bo‘lmadi.');
      return null;
    }
  };

  const loadProjects = async () => {
    try {
      const res = await api.listProjects();
      setProjects(res.projects);
      if (res.projects.length > 0) {
        setSelectedProjectId((prev) =>
          prev && res.projects.some((p) => p.id === prev) ? prev : res.projects[0].id
        );
      } else {
        setSelectedProjectId(null);
      }
    } catch (err) {
      console.error('Failed to load projects:', err);
    }
  };

  useEffect(() => {
    void (async () => {
      const status = await loadAuthStatus();
      if (status?.authenticated) {
        await loadProjects();
      }
    })();
  }, []);

  const handleAuthenticated = async () => {
    const status = await loadAuthStatus();
    if (status?.authenticated) {
      await loadProjects();
    }
  };

  const handleLogout = async () => {
    await api.logout();
    setProjects([]);
    await loadAuthStatus();
  };

  if (bootError) {
    return (
      <div className="min-h-screen bg-[#0B0F17] text-[#F1F5F9] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#131B29] border border-[#1E293B] rounded-lg p-6 space-y-4">
          <h1 className="font-display text-lg font-semibold text-red-400">Ulanish xatoligi</h1>
          <p className="text-sm text-slate-400">{bootError}</p>
          <button
            type="button"
            onClick={() => void loadAuthStatus()}
            className="px-4 py-2 text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white rounded-md"
          >
            Qayta urinish
          </button>
        </div>
      </div>
    );
  }

  if (!authStatus) {
    return (
      <div className="min-h-screen bg-[#0B0F17] flex items-center justify-center text-xs text-slate-400 font-mono-tabular">
        VisionCore xavfsizlik shlyuzi yuklanmoqda...
      </div>
    );
  }

  if (authStatus.setupRequired || !authStatus.authenticated) {
    return (
      <AuthGate
        setupRequired={authStatus.setupRequired}
        preAuthPending={authStatus.preAuthPending}
        pendingUsername={authStatus.adminUsername}
        clientIp={authStatus.clientIp}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const killSwitchActive = authStatus.securityState.killSwitchActive;

  const filteredProjects = projects.filter((p) => {
    if (projectFilter === 'telegram_bot') return p.type === 'telegram_bot';
    if (projectFilter === 'web') return p.type === 'web_app' || p.type === 'website';
    return true;
  });

  const selectedProject = projects.find((p) => p.id === selectedProjectId) ?? null;

  const breadcrumbLabel =
    activeView === 'security'
      ? 'Xavfsizlik va IP Whitelist'
      : activeView === 'audit'
      ? 'Audit Loglar'
      : selectedProject
      ? selectedProject.name
      : 'Loyihalar';

  const sidebarContent = (
    <div className="flex flex-col h-full justify-between">
      <div className="space-y-6">
        {/* Brand */}
        <div className="px-4 pt-5 pb-4 border-b border-[#1E293B] flex items-center justify-between">
          <span className="font-display text-base font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
            VisionCore Group
          </span>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1 text-slate-400 hover:text-slate-100"
            aria-label="Menyuni yopish"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Projects Section */}
        <div className="px-3 space-y-3">
          <div className="px-1 flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Ulangan loyihalar</span>
            <span className="text-xs font-mono-tabular text-slate-500">{projects.length}</span>
          </div>

          {/* Filter Segmented Control */}
          <div className="grid grid-cols-3 gap-1 p-1 bg-[#0B0F17] border border-[#1E293B] rounded-md">
            {(
              [
                { id: 'all', label: 'Barchasi' },
                { id: 'telegram_bot', label: 'Botlar' },
                { id: 'web', label: 'Saytlar' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setProjectFilter(tab.id)}
                className={`py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  projectFilter === tab.id
                    ? 'bg-[#1E293B] text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Project Items */}
          <div className="space-y-1 max-h-[42vh] overflow-y-auto pr-0.5">
            {filteredProjects.length === 0 ? (
              <div className="px-2 py-4 text-xs text-slate-500 text-center">Loyihalar topilmadi</div>
            ) : (
              filteredProjects.map((proj) => {
                const isSelected = activeView === 'project' && selectedProject?.id === proj.id;
                const isOnline = !killSwitchActive && proj.status === 'online';
                return (
                  <button
                    key={proj.id}
                    type="button"
                    onClick={() => {
                      setSelectedProjectId(proj.id);
                      setActiveView('project');
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full text-left px-3 py-2.5 rounded-md border transition-colors flex items-center justify-between gap-2 ${
                      isSelected
                        ? 'bg-[#182234] border-blue-500/40 text-slate-100'
                        : 'bg-transparent border-transparent hover:bg-[#182234]/60 text-slate-300'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {proj.type === 'telegram_bot' ? (
                        <Bot className="w-4 h-4 text-slate-400 shrink-0" />
                      ) : (
                        <Globe className="w-4 h-4 text-slate-400 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-medium truncate">{proj.name}</div>
                        <div className="text-[11px] text-slate-500 truncate font-mono-tabular">
                          {proj.keys.adminControl.exists && proj.keys.adminControl.isActive
                            ? 'ADMIN_CONTROL'
                            : 'READ_ONLY'}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0" title={isOnline ? 'Onlayn' : 'Offlayn'}>
                      <span
                        className={`w-2 h-2 rounded-full ${isOnline ? 'bg-emerald-500' : 'bg-red-500'}`}
                        aria-hidden="true"
                      />
                      <span className="sr-only">{isOnline ? 'Onlayn' : 'Offlayn'}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <button
            type="button"
            onClick={() => setAddModalOpen(true)}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Yangi loyiha qo'shish</span>
          </button>
        </div>
      </div>

      {/* Bottom Security Navigation + Session */}
      <div className="p-3 border-t border-[#1E293B] space-y-1.5">
        <button
          type="button"
          onClick={() => {
            setActiveView('security');
            setMobileMenuOpen(false);
          }}
          className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-md transition-colors ${
            activeView === 'security'
              ? 'bg-[#182234] text-slate-100'
              : 'text-slate-400 hover:text-slate-200 hover:bg-[#182234]/50'
          }`}
        >
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span>IP Whitelist va Xavfsizlik</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveView('audit');
            setMobileMenuOpen(false);
          }}
          className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-md transition-colors ${
            activeView === 'audit'
              ? 'bg-[#182234] text-slate-100'
              : 'text-slate-400 hover:text-slate-200 hover:bg-[#182234]/50'
          }`}
        >
          <FileText className="w-4 h-4 shrink-0" />
          <span>Audit Loglar</span>
        </button>

        <div className="pt-2 mt-2 border-t border-[#1E293B] flex items-center justify-between px-2 text-xs text-slate-400">
          <span className="font-mono-tabular truncate">{authStatus.adminUsername}</span>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="inline-flex items-center gap-1 text-slate-400 hover:text-red-400 transition-colors shrink-0"
            title="Chiqish"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Chiqish</span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#0B0F17] text-[#F1F5F9] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[272px] shrink-0 bg-[#131B29] border-r border-[#1E293B] sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div className="w-72 bg-[#131B29] border-r border-[#1E293B] h-full">{sidebarContent}</div>
          <div className="flex-1 bg-black/60" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar (3-zone contract: Breadcrumb — Emergency Kill Switch) */}
        <header className="sticky top-0 z-30 bg-[#0B0F17]/95 backdrop-blur-xs border-b border-[#1E293B] px-6 py-3.5 flex items-center justify-between gap-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-400 hover:text-slate-100 rounded border border-[#1E293B]"
              aria-label="Menyuni ochish"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-400 truncate">
              <span className="whitespace-nowrap">VisionCore</span>
              <span aria-hidden="true">/</span>
              <span className="text-slate-100 font-medium truncate">{breadcrumbLabel}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setKillSwitchModalOpen(true)}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
              killSwitchActive
                ? 'bg-red-600 hover:bg-red-500 text-white'
                : 'bg-red-950/50 hover:bg-red-600 text-red-200 hover:text-white border border-red-800/80'
            }`}
          >
            {killSwitchActive ? <Lock className="w-3.5 h-3.5" /> : <ShieldAlert className="w-3.5 h-3.5" />}
            <span>{killSwitchActive ? 'Tizim Bloklangan — Tiklash' : 'Favqulodda Kill Switch'}</span>
          </button>
        </header>

        {killSwitchActive && (
          <div className="bg-red-950/60 border-b border-red-900 px-6 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-red-200">
            <div className="flex items-center gap-2.5">
              <ShieldAlert className="w-4 h-4 text-red-400 shrink-0" />
              <span>
                <strong>KILL SWITCH FAOL:</strong> Barcha tashqi bot va veb-sayt aloqalari uzilgan, API kalitlar bloklangan.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setKillSwitchModalOpen(true)}
              className="text-red-100 underline hover:text-white self-start sm:self-auto shrink-0"
            >
              2FA orqali tiklash
            </button>
          </div>
        )}

        <main className="flex-1 p-6 lg:p-8 max-w-6xl w-full mx-auto">
          {activeView === 'security' ? (
            <SecurityPanel
              securityState={authStatus.securityState}
              projects={projects}
              onRefreshState={async () => {
                await loadAuthStatus();
              }}
            />
          ) : activeView === 'audit' ? (
            <AuditLogsPanel />
          ) : selectedProject ? (
            <ProjectWorkspace
              project={selectedProject}
              killSwitchActive={killSwitchActive}
              onRefreshProjects={loadProjects}
              onProjectDeleted={loadProjects}
            />
          ) : (
            <div className="bg-[#131B29] border border-[#1E293B] rounded-lg p-10 text-center space-y-4">
              <h2 className="font-display text-lg font-semibold text-slate-100">Hali loyihalar ulanmagan</h2>
              <p className="text-sm text-slate-400 max-w-md mx-auto">
                Telegram botlaringiz yoki veb-ilovalaringizni yagona markazdan boshqarish uchun birinchi loyihani qo'shing.
              </p>
              <button
                type="button"
                onClick={() => setAddModalOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-md"
              >
                <Plus className="w-4 h-4" />
                <span>Birinchi loyihani qo'shish</span>
              </button>
            </div>
          )}
        </main>
      </div>

      <AddProjectModal
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        onCreated={async (newId) => {
          await loadProjects();
          setSelectedProjectId(newId);
          setActiveView('project');
        }}
      />

      <KillSwitchModal
        open={killSwitchModalOpen}
        killSwitchActive={killSwitchActive}
        activeReason={authStatus.securityState.reason}
        onClose={() => setKillSwitchModalOpen(false)}
        onChanged={async () => {
          await loadAuthStatus();
          await loadProjects();
        }}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <VisionCoreConsole />
    </ErrorBoundary>
  );
}
