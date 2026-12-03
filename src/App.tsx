import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { AppShell } from './components/AppShell';
import {
  getUserSettings,
  markExpiredDemos,
  saveUserSettings,
} from './lib/db';
import { AuthProvider, useAuth } from './lib/session';
import { BillingPage } from './pages/BillingPage';
import { ColdDmPage } from './pages/ColdDmPage';
import { DashboardPage } from './pages/DashboardPage';
import { DemosPage } from './pages/DemosPage';
import { LeadDetailPage } from './pages/LeadDetailPage';
import { LeadsPage } from './pages/LeadsPage';
import { LoginPage } from './pages/LoginPage';
import { PipelinePage } from './pages/PipelinePage';
import { QuoteBuilderPage } from './pages/QuoteBuilderPage';
import { ReplyCoachPage } from './pages/ReplyCoachPage';
import { SearchPage } from './pages/SearchPage';
import { SettingsPage } from './pages/SettingsPage';
import { SiteCarePage } from './pages/SiteCarePage';
import { WebsiteBuilderPage } from './pages/WebsiteBuilderPage';

function AuthenticatedApp() {
  const { loading, authenticated, user, logout } = useAuth();
  const [currentPath, setCurrentPath] = useState<string>(() =>
    typeof window !== 'undefined'
      ? `${window.location.pathname || '/'}${window.location.search || ''}`
      : '/'
  );
  const [theme, setTheme] = useState<'light' | 'dark'>('light');

  useEffect(() => {
    markExpiredDemos().catch(() => {});
    getUserSettings().then((s) => {
      setTheme(s.theme);
      document.documentElement.classList.toggle('dark', s.theme === 'dark');
    });

    const onPopState = () => {
      setCurrentPath(
        `${window.location.pathname || '/'}${window.location.search || ''}`
      );
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((path: string) => {
    const currentFull = `${window.location.pathname}${window.location.search}`;
    if (currentFull !== path) {
      window.history.pushState({}, '', path);
    }
    setCurrentPath(path);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const isAdmin = user?.role === 'admin';

  // Enforce RBAC route guard: Marketers cannot stay on /builder, /demos, /billing, or /site-care
  useEffect(() => {
    if (
      authenticated &&
      !isAdmin &&
      (currentPath.startsWith('/builder') ||
        currentPath.startsWith('/demos') ||
        currentPath.startsWith('/billing') ||
        currentPath.startsWith('/site-care'))
    ) {
      navigate('/');
    }
  }, [authenticated, isAdmin, currentPath, navigate]);

  const handleSetTheme = useCallback((next: 'light' | 'dark') => {
    setTheme(next);
    document.documentElement.classList.toggle('dark', next === 'dark');
    saveUserSettings({ theme: next }).catch(() => {});
  }, []);

  const handleToggleTheme = useCallback(() => {
    handleSetTheme(theme === 'dark' ? 'light' : 'dark');
  }, [theme, handleSetTheme]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
      </div>
    );
  }

  if (!authenticated || !user) {
    return <LoginPage />;
  }

  const leadDetailMatch = currentPath.match(/^\/leads\/(\d+)(?:\?|$)/);

  const renderPage = () => {
    if (leadDetailMatch) {
      return (
        <LeadDetailPage
          leadId={Number(leadDetailMatch[1])}
          onNavigate={navigate}
        />
      );
    }
    if (currentPath.startsWith('/search')) {
      return <SearchPage onNavigate={navigate} />;
    }
    if (currentPath.startsWith('/leads')) {
      return <LeadsPage onNavigate={navigate} />;
    }
    if (isAdmin && currentPath.startsWith('/builder')) {
      return <WebsiteBuilderPage onNavigate={navigate} />;
    }
    if (isAdmin && currentPath.startsWith('/demos')) {
      const openBuilder = currentPath.includes('new=1');
      return <DemosPage onNavigate={navigate} initialOpenBuilder={openBuilder} />;
    }
    if (currentPath.startsWith('/pipeline')) {
      return <PipelinePage onNavigate={navigate} />;
    }
    if (currentPath.startsWith('/cold-dm')) {
      return <ColdDmPage onNavigate={navigate} />;
    }
    if (currentPath.startsWith('/reply-coach')) {
      return <ReplyCoachPage onNavigate={navigate} />;
    }
    if (currentPath.startsWith('/quote')) {
      return <QuoteBuilderPage onNavigate={navigate} />;
    }
    if (isAdmin && currentPath.startsWith('/billing')) {
      return <BillingPage onNavigate={navigate} />;
    }
    if (isAdmin && currentPath.startsWith('/site-care')) {
      return <SiteCarePage onNavigate={navigate} />;
    }
    if (currentPath.startsWith('/settings')) {
      return <SettingsPage theme={theme} onSetTheme={handleSetTheme} onNavigate={navigate} />;
    }
    return <DashboardPage onNavigate={navigate} />;
  };

  return (
    <AppShell
      currentPath={currentPath}
      onNavigate={navigate}
      theme={theme}
      onToggleTheme={handleToggleTheme}
      user={user}
      onLogout={logout}
    >
      <div key={currentPath.split('?')[0]} className="animate-page-enter">
        {renderPage()}
      </div>
    </AppShell>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AuthenticatedApp />
    </AuthProvider>
  );
}
