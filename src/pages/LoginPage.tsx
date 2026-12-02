import React, { useState } from 'react';
import {
  Briefcase,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  ShieldCheck,
  User,
} from 'lucide-react';
import { useAuth } from '../lib/session';

export function LoginPage() {
  const {
    needsBootstrap,
    envAdminConfigured,
    hasMarketerConfigured,
    login,
    bootstrapAdmin,
  } = useAuth();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (needsBootstrap) {
      if (username.trim().length < 2) {
        setError('Enter an admin username (2+ characters).');
        return;
      }
      if (password.length < 8) {
        setError('Password must be at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    } else if (!username.trim() || !password) {
      setError('Enter both username and password.');
      return;
    }

    setSubmitting(true);
    try {
      if (needsBootstrap) {
        await bootstrapAdmin(username.trim(), password);
      } else {
        await login(username.trim(), password);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative overflow-hidden min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col justify-center items-center px-4 py-10">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-32 left-1/2 -translate-x-1/2 w-[540px] h-[540px] rounded-full bg-blue-500/10 dark:bg-blue-500/15 blur-3xl animate-login-float"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-36 right-[-80px] w-[420px] h-[420px] rounded-full bg-indigo-500/10 dark:bg-indigo-400/10 blur-3xl animate-login-float"
        style={{ animationDelay: '-3.5s' }}
      />
      <div className="relative z-10 w-full max-w-md space-y-6">
        <div className="text-center space-y-2 animate-stagger-1">
          <div className="inline-flex items-center justify-center w-11 h-11 rounded-2xl bg-blue-600 text-white mx-auto shadow-md shadow-blue-600/20">
            <Briefcase className="w-5 h-5" />
          </div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            PrimeLeads Workspace
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {needsBootstrap
              ? 'First-time setup: claim the Admin workspace owner account.'
              : 'Sign in with your Admin or Marketer workspace credentials.'}
          </p>
        </div>

        <form
          onSubmit={handleSubmit}
          className="animate-stagger-2 p-6 sm:p-7 rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm border border-slate-200 dark:border-slate-800 space-y-4 shadow-sm"
        >
          {needsBootstrap && (
            <div className="p-3.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-xs text-blue-800 dark:text-blue-200 flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                No <code className="font-mono">ADMIN_PASSWORD</code> environment variable is set yet. Create your Admin login below, or set <code className="font-mono">ADMIN_USERNAME</code> / <code className="font-mono">ADMIN_PASSWORD</code> in your Cloudflare or server environment.
              </div>
            </div>
          )}

          <div>
            <label
              htmlFor="login-username"
              className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5"
            >
              Username or Email
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="login-username"
                type="text"
                autoComplete="username"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder={needsBootstrap ? 'Choose admin username' : 'Enter username or email'}
                className="w-full min-h-[44px] pl-10 pr-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="login-password"
              className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5"
            >
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete={needsBootstrap ? 'new-password' : 'current-password'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={needsBootstrap ? 'Minimum 8 characters' : 'Enter password'}
                className="w-full min-h-[44px] pl-10 pr-11 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 inline-flex items-center justify-center cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {needsBootstrap && (
            <div>
              <label
                htmlFor="login-confirm-password"
                className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5"
              >
                Confirm Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="login-confirm-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  className="w-full min-h-[44px] pl-10 pr-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>
          )}

          {error && (
            <div className="animate-shake-x p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-[0.99] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-all"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>
              {submitting
                ? 'Authenticating...'
                : needsBootstrap
                  ? 'Create Admin Account & Enter'
                  : 'Sign In'}
            </span>
          </button>

          {!needsBootstrap && (
            <div className="animate-stagger-3 pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <span>
                Admin: {envAdminConfigured ? 'Configured via env' : 'Initialized'}
              </span>
              <span>
                Marketer access: {hasMarketerConfigured ? 'Active' : 'Managed by Admin'}
              </span>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
