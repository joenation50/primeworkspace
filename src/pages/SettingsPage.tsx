import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Download,
  ImagePlus,
  Loader2,
  ShieldCheck,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import {
  db,
  DEFAULT_SETTINGS,
  getUserSettings,
  saveUserSettings,
} from '../lib/db';
import { formatShortDate } from '../lib/format';
import { PRIMEWEB_LOGO_DATA_URL } from '../lib/billing';
import { apiFetch, useAuth } from '../lib/session';

interface SettingsPageProps {
  theme: 'light' | 'dark';
  onSetTheme: (theme: 'light' | 'dark') => void;
  onNavigate?: (path: string) => void;
}

interface TeamSummary {
  envAdminConfigured: boolean;
  storeAdminConfigured: boolean;
  envMarketerConfigured: boolean;
  hasMarketerConfigured: boolean;
  adminUsernameHint?: string;
  envMarketerUsernames: string[];
  storeMarketers: Array<{
    username: string;
    displayName: string;
    createdAt: number;
  }>;
}

export function SettingsPage({ theme, onSetTheme, onNavigate }: SettingsPageProps) {
  const { user, logout } = useAuth();
  const isAdmin = user?.role === 'admin';

  const [myName, setMyName] = useState(DEFAULT_SETTINGS.myName);
  const [agencyName, setAgencyName] = useState(DEFAULT_SETTINGS.agencyName);
  const [agencyLogo, setAgencyLogo] = useState(DEFAULT_SETTINGS.agencyLogo || '');
  const [agencyEmail, setAgencyEmail] = useState(DEFAULT_SETTINGS.agencyEmail || '');
  const [agencyAddress, setAgencyAddress] = useState(DEFAULT_SETTINGS.agencyAddress || '');
  const [paymentInstructions, setPaymentInstructions] = useState(
    DEFAULT_SETTINGS.paymentInstructions || ''
  );
  const [serviceDescription, setServiceDescription] = useState(
    DEFAULT_SETTINGS.serviceDescription
  );
  const [myWhatsApp, setMyWhatsApp] = useState(DEFAULT_SETTINGS.myWhatsApp);
  const [signature, setSignature] = useState(DEFAULT_SETTINGS.signature);
  const [saved, setSaved] = useState(false);

  // Admin Team Access state
  const [team, setTeam] = useState<TeamSummary | null>(null);
  const [teamLoading, setTeamLoading] = useState(false);
  const [mkUser, setMkUser] = useState('');
  const [mkPass, setMkPass] = useState('');
  const [teamSaving, setTeamSaving] = useState(false);
  const [teamMsg, setTeamMsg] = useState<string | null>(null);
  const [teamError, setTeamError] = useState<string | null>(null);

  useEffect(() => {
    getUserSettings().then((s) => {
      setMyName(s.myName);
      setAgencyName(s.agencyName);
      setAgencyLogo(s.agencyLogo || '');
      setAgencyEmail(s.agencyEmail || '');
      setAgencyAddress(s.agencyAddress || '');
      setPaymentInstructions(s.paymentInstructions || '');
      setServiceDescription(s.serviceDescription);
      setMyWhatsApp(s.myWhatsApp);
      setSignature(s.signature);
    });
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    setTeamLoading(true);
    apiFetch('/api/auth/team')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) setTeam(data);
      })
      .catch(() => {})
      .finally(() => setTeamLoading(false));
  }, [isAdmin]);

  const handleLogoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || '');
      if (file.type === 'image/svg+xml' || raw.length < 180000) {
        setAgencyLogo(raw);
        return;
      }
      const img = new Image();
      img.onload = () => {
        const maxDim = 420;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          setAgencyLogo(canvas.toDataURL('image/png'));
        } else {
          setAgencyLogo(raw);
        }
      };
      img.src = raw;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveUserSettings({
      myName: myName.trim() || DEFAULT_SETTINGS.myName,
      agencyName: agencyName.trim() || DEFAULT_SETTINGS.agencyName,
      agencyLogo,
      agencyEmail: agencyEmail.trim(),
      agencyAddress: agencyAddress.trim(),
      paymentInstructions: paymentInstructions.trim(),
      serviceDescription: serviceDescription.trim(),
      myWhatsApp: myWhatsApp.trim(),
      signature: signature.trim(),
      theme,
    });
    setSaved(true);
    setTimeout(() => setSaved(false), 1800);
  };

  const handleAddMarketer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mkUser.trim().length < 2 || mkPass.length < 8) {
      setTeamError('Enter a username (2+ chars) and a password of at least 8 characters.');
      return;
    }
    setTeamSaving(true);
    setTeamError(null);
    setTeamMsg(null);
    try {
      const res = await apiFetch('/api/auth/marketers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: mkUser.trim(), password: mkPass }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save marketer login');
      setTeam(data);
      setTeamMsg(`Marketer login "${mkUser.trim()}" saved & ready.`);
      setMkUser('');
      setMkPass('');
    } catch (err) {
      setTeamError(err instanceof Error ? err.message : 'Unable to save marketer');
    } finally {
      setTeamSaving(false);
    }
  };

  const handleDeleteMarketer = async (username: string) => {
    setTeamError(null);
    setTeamMsg(null);
    const res = await apiFetch(`/api/auth/marketers/${encodeURIComponent(username)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      const data = await res.json();
      setTeam(data);
      setTeamMsg(`Removed marketer "${username}".`);
    }
  };

  const handleExportJson = async () => {
    const [leads, outreach, demos, sequences] = await Promise.all([
      db.leads.toArray(),
      db.outreach.toArray(),
      isAdmin ? db.demos.toArray() : Promise.resolve([]),
      db.sequences.toArray(),
    ]);
    const payload = JSON.stringify(
      isAdmin ? { leads, outreach, demos, sequences } : { leads, outreach, sequences },
      null,
      2
    );
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `primeleads-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleClearData = async () => {
    await Promise.all([
      db.leads.clear(),
      db.outreach.clear(),
      db.sequences.clear(),
      ...(isAdmin ? [db.demos.clear()] : []),
    ]);
  };

  return (
    <div className="space-y-6 max-w-2xl">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Settings
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            {isAdmin
              ? 'Your profile powers AI outreach drafts and the floating WhatsApp CTA on every demo website.'
              : 'Your outreach profile personalizes Cold DM drafts, AI Reply Coaching, and email signatures.'}
          </p>
        </div>

        {user && (
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('/')}
                className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Dashboard</span>
              </button>
            )}
            <span className="text-slate-500 dark:text-slate-400">
              Signed in as <strong className="text-slate-900 dark:text-white">{user.displayName}</strong> ({user.role})
            </span>
            <button
              type="button"
              onClick={logout}
              className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Sign out
            </button>
          </div>
        )}
      </div>

      <form
        onSubmit={handleSave}
        className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="set-name" className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
              Your Name
            </label>
            <input
              id="set-name"
              type="text"
              value={myName}
              onChange={(e) => setMyName(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            />
          </div>

          <div>
            <label htmlFor="set-agency" className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
              Studio / Business Name
            </label>
            <input
              id="set-agency"
              type="text"
              value={agencyName}
              onChange={(e) => setAgencyName(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            />
          </div>
        </div>

        <div>
          <label htmlFor="set-wa" className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
            Your WhatsApp Number (digits with country code, no +)
          </label>
          <input
            id="set-wa"
            type="text"
            value={myWhatsApp}
            onChange={(e) => setMyWhatsApp(e.target.value)}
            placeholder="e.g. 2348012345678 or 447700900123"
            className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm font-mono"
          />
        </div>

        <div>
          <label htmlFor="set-service" className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
            Service Pitch Description
          </label>
          <textarea
            id="set-service"
            rows={3}
            value={serviceDescription}
            onChange={(e) => setServiceDescription(e.target.value)}
            className="w-full p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
          />
        </div>

        <div>
          <label htmlFor="set-sig" className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
            Email Signature
          </label>
          <textarea
            id="set-sig"
            rows={3}
            value={signature}
            onChange={(e) => setSignature(e.target.value)}
            className="w-full p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
          />
        </div>

        {isAdmin && (
          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-4">
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                Invoice Receipt Branding &amp; Logo Watermark
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Your logo appears in the invoice header and softly centered at the back of every printable receipt.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <div className="w-16 h-16 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 flex items-center justify-center overflow-hidden shrink-0">
                <img
                  src={agencyLogo || PRIMEWEB_LOGO_DATA_URL}
                  alt="Studio logo"
                  className="w-full h-full object-contain p-1.5"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="min-h-[38px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                  <ImagePlus className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>{agencyLogo ? 'Change Logo' : 'Upload Logo (PNG / SVG)'}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                    onChange={handleLogoFileChange}
                    className="hidden"
                  />
                </label>
                {agencyLogo && (
                  <button
                    type="button"
                    onClick={() => setAgencyLogo('')}
                    className="min-h-[38px] px-3 rounded-xl text-xs font-medium text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Remove</span>
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="set-agency-email" className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                  Studio Billing Email
                </label>
                <input
                  id="set-agency-email"
                  type="email"
                  value={agencyEmail}
                  onChange={(e) => setAgencyEmail(e.target.value)}
                  placeholder="billing@yourstudio.com"
                  className="w-full min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                />
              </div>
              <div>
                <label htmlFor="set-agency-addr" className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                  Studio City / Address
                </label>
                <input
                  id="set-agency-addr"
                  type="text"
                  value={agencyAddress}
                  onChange={(e) => setAgencyAddress(e.target.value)}
                  placeholder="London, UK / Remote Studio"
                  className="w-full min-h-[42px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
                />
              </div>
            </div>

            <div>
              <label htmlFor="set-pay-inst" className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                Default Bank / Direct Payment Instructions (shown on receipts &amp; emails)
              </label>
              <textarea
                id="set-pay-inst"
                rows={2}
                value={paymentInstructions}
                onChange={(e) => setPaymentInstructions(e.target.value)}
                placeholder="Bank Transfer / Wise / Paystack account details..."
                className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs leading-relaxed"
              />
            </div>
          </div>
        )}

        <div>
          <span className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
            Appearance
          </span>
          <div className="inline-flex p-1 bg-slate-100 dark:bg-slate-800 rounded-xl gap-1">
            {(['light', 'dark'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => onSetTheme(mode)}
                className={`px-4 min-h-[36px] rounded-lg text-xs font-medium capitalize cursor-pointer ${
                  theme === mode
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>

        <div className="pt-2 flex items-center justify-end">
          <button
            type="submit"
            className="min-h-[44px] px-6 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            {saved && <Check className="w-4 h-4" />}
            <span>{saved ? 'Settings Saved' : 'Save Settings'}</span>
          </button>
        </div>
      </form>

      {isAdmin && (
        <section className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
                Team Access &amp; Environment Credentials
              </h2>
            </div>
            {teamLoading && <Loader2 className="w-4 h-4 animate-spin text-slate-400" />}
          </div>

          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Admins have access to every workspace tool including AI Website Studio &amp; Demo Sites. Marketers see Lead Search, CRM, Pipeline, Cold DM Gen, Reply Coach, and the Marketer Command Center — Website Builder &amp; Demos are hidden and blocked.
          </p>

          {team && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                <div className="text-slate-500">Admin Login Source</div>
                <div className="font-semibold text-slate-900 dark:text-white">
                  {team.envAdminConfigured
                    ? `Env Var (${team.adminUsernameHint || 'admin'})`
                    : `Initialized in Store (${team.adminUsernameHint || 'admin'})`}
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  ADMIN_USERNAME / ADMIN_PASSWORD
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1">
                <div className="text-slate-500">Env Marketer Accounts</div>
                <div className="font-semibold text-slate-900 dark:text-white">
                  {team.envMarketerUsernames.length > 0
                    ? team.envMarketerUsernames.join(', ')
                    : 'Not set in env (manage below)'}
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  MARKETER_USERNAME / MARKETER_PASSWORD
                </div>
              </div>
            </div>
          )}

          <form
            onSubmit={handleAddMarketer}
            className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3"
          >
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Add or Update Store Marketer Login
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                value={mkUser}
                onChange={(e) => setMkUser(e.target.value)}
                placeholder="Username (e.g. sarah)"
                className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
              <input
                type="password"
                value={mkPass}
                onChange={(e) => setMkPass(e.target.value)}
                placeholder="Password (8+ chars)"
                className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
              <button
                type="submit"
                disabled={teamSaving}
                className="min-h-[40px] px-4 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {teamSaving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <UserPlus className="w-3.5 h-3.5" />
                )}
                <span>Save Marketer</span>
              </button>
            </div>
          </form>

          {teamError && (
            <div className="text-xs text-rose-600 dark:text-rose-400">{teamError}</div>
          )}
          {teamMsg && (
            <div className="text-xs text-emerald-600 dark:text-emerald-400">{teamMsg}</div>
          )}

          {team && team.storeMarketers.length > 0 && (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              {team.storeMarketers.map((mk) => (
                <div
                  key={mk.username}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs bg-slate-50/50 dark:bg-slate-950/40"
                >
                  <div>
                    <span className="font-semibold text-slate-900 dark:text-white">
                      {mk.username}
                    </span>
                    <span className="text-slate-500 ml-2">
                      · Added {formatShortDate(mk.createdAt)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDeleteMarketer(mk.username)}
                    className="text-rose-600 dark:text-rose-400 hover:underline font-medium cursor-pointer"
                  >
                    Revoke
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <section className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
        <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white">
          Local IndexedDB Backup
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {isAdmin
            ? 'All leads, audits, outreach logs, and HTML demos are stored locally in your browser.'
            : 'All leads, audits, and outreach logs are stored locally in your browser.'}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleExportJson}
            className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-2 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Export JSON Backup</span>
          </button>
          <button
            type="button"
            onClick={handleClearData}
            className="min-h-[42px] px-4 rounded-xl text-xs font-medium text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center gap-2 cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
            <span>{isAdmin ? 'Clear Local Leads & Demos' : 'Clear Local Leads'}</span>
          </button>
        </div>
      </section>
    </div>
  );
}
