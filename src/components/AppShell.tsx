import React, { useState } from 'react';
import {
  Activity,
  BadgeDollarSign,
  Briefcase,
  Globe,
  Home,
  Kanban,
  LogOut,
  Menu,
  MessageSquareText,
  Moon,
  Receipt,
  Search,
  Send,
  Settings,
  Sun,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import type { SessionUser } from '../lib/auth';

export interface AppShellProps {
  currentPath: string;
  onNavigate: (path: string) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  user?: SessionUser | null;
  onLogout?: () => void;
  children: React.ReactNode;
}

const SIDEBAR_ITEMS = [
  { path: '/', label: 'Dashboard', icon: Home, adminOnly: false },
  { path: '/search', label: 'Lead Search', icon: Search, adminOnly: false },
  { path: '/leads', label: 'Leads CRM', icon: Users, adminOnly: false },
  { path: '/demos', label: 'Demo Sites', icon: Globe, adminOnly: true },
  { path: '/builder', label: 'Web Studio', icon: Wand2, adminOnly: true },
  { path: '/pipeline', label: 'Pipeline', icon: Kanban, adminOnly: false },
  { path: '/cold-dm', label: 'Cold DM Gen', icon: Send, adminOnly: false },
  { path: '/reply-coach', label: 'Reply Coach', icon: MessageSquareText, adminOnly: false },
  { path: '/quote', label: 'Free Quote', icon: BadgeDollarSign, adminOnly: false },
  { path: '/billing', label: 'Billing & Retainers', icon: Receipt, adminOnly: true },
  { path: '/site-care', label: 'Site Care & Mail', icon: Activity, adminOnly: true },
  { path: '/settings', label: 'Settings', icon: Settings, adminOnly: false },
];

const ADMIN_MOBILE_TABS = [
  { path: '/', label: 'Home', icon: Home },
  { path: '/search', label: 'Search', icon: Search },
  { path: '/builder', label: 'Studio', icon: Wand2 },
  { path: '/billing', label: 'Billing', icon: Receipt },
  { path: '/cold-dm', label: 'Cold DM', icon: Send },
];

const MARKETER_MOBILE_TABS = [
  { path: '/', label: 'Home', icon: Home },
  { path: '/search', label: 'Search', icon: Search },
  { path: '/leads', label: 'Leads', icon: Users },
  { path: '/pipeline', label: 'Pipeline', icon: Kanban },
  { path: '/cold-dm', label: 'Cold DM', icon: Send },
];

function isRouteActive(currentPath: string, itemPath: string): boolean {
  if (itemPath === '/') return currentPath === '/';
  return currentPath === itemPath || currentPath.startsWith(`${itemPath}/`);
}

function getPageTitle(currentPath: string, isAdmin: boolean): string {
  if (currentPath === '/') return isAdmin ? 'Overview' : 'Marketer Command Center';
  if (currentPath.startsWith('/search')) return 'Lead Search';
  if (currentPath.startsWith('/leads/')) return 'Lead Workspace';
  if (currentPath.startsWith('/leads')) return 'Leads CRM';
  if (isAdmin && currentPath.startsWith('/demos')) return 'Demo Sites';
  if (isAdmin && currentPath.startsWith('/builder')) return 'AI Website Builder Studio';
  if (currentPath.startsWith('/pipeline')) return 'Sales Pipeline';
  if (currentPath.startsWith('/cold-dm')) return 'Cold DM Studio';
  if (currentPath.startsWith('/reply-coach')) return 'Reply Coach';
  if (currentPath.startsWith('/quote')) return 'Free Quote & Pricing';
  if (isAdmin && currentPath.startsWith('/billing')) return 'Billing, Receipts & Renewals';
  if (isAdmin && currentPath.startsWith('/site-care')) return 'Site Management & Care';
  if (currentPath.startsWith('/settings')) return 'Settings';
  return 'PrimeLeads';
}

export function AppShell({
  currentPath,
  onNavigate,
  theme,
  onToggleTheme,
  user,
  onLogout,
  children,
}: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const isAdmin = user?.role === 'admin';
  const pageTitle = getPageTitle(currentPath, isAdmin);
  const visibleSidebar = SIDEBAR_ITEMS.filter((item) => !item.adminOnly || isAdmin);
  const mobileTabs = isAdmin ? ADMIN_MOBILE_TABS : MARKETER_MOBILE_TABS;

  const handleNavClick = (path: string) => {
    setMobileMenuOpen(false);
    onNavigate(path);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 flex overflow-x-clip">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-60 lg:fixed lg:inset-y-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 z-30">
        <div className="h-14 px-5 flex items-center border-b border-slate-200 dark:border-slate-800 shrink-0">
          <button
            type="button"
            onClick={() => handleNavClick('/')}
            className="flex items-center gap-2.5 font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Briefcase className="w-5 h-5 text-blue-600 dark:text-blue-400" />
            <span>PrimeLeads</span>
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="Main">
          {visibleSidebar.map((item) => {
            const Icon = item.icon;
            const active = isRouteActive(currentPath, item.path);
            return (
              <button
                key={item.path}
                type="button"
                onClick={() => handleNavClick(item.path)}
                className={`w-full flex items-center gap-3 px-3.5 min-h-[44px] rounded-xl text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-1.5 shrink-0">
          {user && (
            <div className="px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                  {user.displayName}
                </div>
                <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {user.role}
                </div>
              </div>
              {onLogout && (
                <button
                  type="button"
                  onClick={onLogout}
                  aria-label="Sign out"
                  title="Sign out"
                  className="min-w-[32px] min-h-[32px] rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={onToggleTheme}
            className="w-full flex items-center justify-between px-3.5 min-h-[40px] rounded-xl text-sm font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
          >
            <span>{theme === 'dark' ? 'Dark mode' : 'Light mode'}</span>
            {theme === 'dark' ? (
              <Sun className="w-4 h-4 text-amber-400" />
            ) : (
              <Moon className="w-4 h-4 text-slate-500" />
            )}
          </button>
        </div>
      </aside>

      {/* Mobile & Tablet Slide-Over Drawer (< lg) */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col z-10 shadow-xl">
            <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 shrink-0">
              <button
                type="button"
                onClick={() => handleNavClick('/')}
                className="flex items-center gap-2 font-display text-base font-bold tracking-tight text-slate-900 dark:text-white cursor-pointer"
              >
                <Briefcase className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <span>PrimeLeads</span>
              </button>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="min-w-[38px] min-h-[38px] rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="Mobile menu">
              {visibleSidebar.map((item) => {
                const Icon = item.icon;
                const active = isRouteActive(currentPath, item.path);
                return (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => handleNavClick(item.path)}
                    className={`w-full flex items-center gap-3 px-3.5 min-h-[42px] rounded-xl text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-100'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>

            <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2 shrink-0">
              {user && (
                <div className="px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {user.displayName}
                    </div>
                    <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {user.role}
                    </div>
                  </div>
                  {onLogout && (
                    <button
                      type="button"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        onLogout();
                      }}
                      className="min-h-[34px] px-2.5 rounded-lg text-xs font-medium text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Sign out</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-60 flex flex-col min-w-0">
        {/* Top Header Bar: 3 uncrowded zones, never collides */}
        <header className="sticky top-0 z-20 h-14 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-3 sm:px-4 lg:px-8 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden min-w-[38px] min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => handleNavClick('/')}
              className="lg:hidden font-display text-sm sm:text-base font-bold tracking-tight text-slate-900 dark:text-white truncate cursor-pointer text-left"
            >
              {pageTitle === 'Overview' || pageTitle === 'Marketer Command Center'
                ? 'PrimeLeads'
                : pageTitle}
            </button>
            <span className="hidden lg:inline text-sm font-semibold text-slate-900 dark:text-white truncate">
              {pageTitle}
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Toggle color theme"
              className="lg:hidden min-h-[38px] min-w-[38px] rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center justify-center cursor-pointer"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 text-amber-400" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>
            <button
              type="button"
              onClick={() => handleNavClick('/settings')}
              aria-label="Settings"
              className="lg:hidden min-h-[38px] min-w-[38px] rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center justify-center cursor-pointer"
            >
              <Settings className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => handleNavClick('/search')}
              className="inline-flex items-center gap-1.5 px-3 sm:px-4 min-h-[38px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Search className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">Find Leads</span>
              <span className="sm:hidden">Leads</span>
            </button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-6xl mx-auto px-4 lg:px-8 py-6 pb-24 lg:pb-10">
          {children}
        </main>
      </div>

      {/* Mobile Fixed Bottom Tab Bar */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-5 h-16 pb-safe"
      >
        {mobileTabs.map((tab) => {
          const Icon = tab.icon;
          const active = isRouteActive(currentPath, tab.path);
          return (
            <button
              key={tab.path}
              type="button"
              onClick={() => handleNavClick(tab.path)}
              className={`flex flex-col items-center justify-center min-h-[44px] transition-colors cursor-pointer ${
                active
                  ? 'text-blue-600 dark:text-blue-400 font-semibold'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[11px] leading-tight mt-0.5">{tab.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
