import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Download,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { db, useDexieQuery } from '../lib/db';
import {
  exportLeadsToCsv,
  formatShortDate,
  LEAD_STATUS_LABEL,
  LEAD_STATUS_ORDER,
  LEAD_STATUS_TEXT_COLOR,
  WEBSITE_STATUS_COLOR,
  WEBSITE_STATUS_LABEL,
} from '../lib/format';
import type { LeadStatus, WebsiteStatus } from '../lib/types';

interface LeadsPageProps {
  onNavigate: (path: string) => void;
}

export function LeadsPage({ onNavigate }: LeadsPageProps) {
  const { data: leads = [], loading } = useDexieQuery(
    () => db.leads.orderBy('createdAt').reverse().toArray(),
    []
  );

  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | LeadStatus>('all');
  const [siteFilter, setSiteFilter] = useState<'all' | WebsiteStatus>('all');
  const [showAddForm, setShowAddForm] = useState(false);

  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState('restaurant');
  const [newCity, setNewCity] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newWebsite, setNewWebsite] = useState('');
  const [newEmail, setNewEmail] = useState('');

  const filtered = leads.filter((l) => {
    if (statusFilter !== 'all' && l.status !== statusFilter) return false;
    if (siteFilter !== 'all' && l.websiteStatus !== siteFilter) return false;
    if (query.trim()) {
      const q = query.toLowerCase();
      const hay = `${l.name} ${l.category} ${l.city} ${l.phone}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const handleAddLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const website = newWebsite.trim();
    const id = await db.leads.add({
      osmId: `manual/${Date.now()}`,
      name: newName.trim(),
      category: newCategory.trim() || 'business',
      niche: newCategory.trim() || 'business',
      phone: newPhone.trim(),
      email: newEmail.trim(),
      website,
      address: newCity.trim(),
      city: newCity.trim() || 'Local',
      lat: 0,
      lon: 0,
      hasWebsite: Boolean(website),
      websiteStatus: website ? 'unknown' : 'none',
      status: 'new',
      notes: '',
      createdAt: Date.now(),
    });
    setShowAddForm(false);
    setNewName('');
    setNewPhone('');
    setNewWebsite('');
    setNewEmail('');
    onNavigate(`/leads/${id}`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Leads CRM
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 tabular-nums">
            {filtered.length} of {leads.length} saved prospects
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Dashboard</span>
          </button>
          <button
            type="button"
            disabled={filtered.length === 0}
            onClick={() => exportLeadsToCsv(filtered)}
            className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={() => setShowAddForm((s) => !s)}
            className="min-h-[44px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            {showAddForm ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            <span>{showAddForm ? 'Close' : 'Add Lead'}</span>
          </button>
        </div>
      </div>

      {/* Manual Lead Modal/Drawer */}
      {showAddForm && (
        <form
          onSubmit={handleAddLead}
          className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
        >
          <div className="font-display text-base font-semibold text-slate-900 dark:text-white">
            Add Manual Lead
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="text"
              required
              placeholder="Business name *"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            />
            <input
              type="text"
              placeholder="Category (e.g. dentist, bakery)"
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value)}
              className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            />
            <input
              type="text"
              placeholder="City"
              value={newCity}
              onChange={(e) => setNewCity(e.target.value)}
              className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            />
            <input
              type="text"
              placeholder="Phone / WhatsApp"
              value={newPhone}
              onChange={(e) => setNewPhone(e.target.value)}
              className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            />
            <input
              type="text"
              placeholder="Website URL (optional)"
              value={newWebsite}
              onChange={(e) => setNewWebsite(e.target.value)}
              className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            />
            <input
              type="email"
              placeholder="Email (optional)"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm"
            />
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              className="min-h-[44px] px-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold cursor-pointer"
            >
              Save & Open Workspace
            </button>
          </div>
        </form>
      )}

      {/* Filters */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by name, city, niche..."
            className="w-full min-h-[44px] pl-10 pr-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-xl overflow-x-auto">
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className={`px-3 min-h-[34px] rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                statusFilter === 'all'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              All
            </button>
            {LEAD_STATUS_ORDER.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 min-h-[34px] rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer ${
                  statusFilter === st
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {LEAD_STATUS_LABEL[st]}
              </button>
            ))}
          </div>

          <select
            aria-label="Filter by website status"
            value={siteFilter}
            onChange={(e) => setSiteFilter(e.target.value as 'all' | WebsiteStatus)}
            className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium"
          >
            <option value="all">All websites</option>
            <option value="none">No website</option>
            <option value="outdated">Needs upgrade</option>
            <option value="ok">Healthy site</option>
            <option value="unknown">Unchecked</option>
          </select>
        </div>
      </div>

      {/* Table / List */}
      {loading ? (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-3 animate-pulse">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-10 bg-slate-100 dark:bg-slate-800 rounded-lg" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="p-10 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center">
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {leads.length === 0
              ? 'No leads saved yet. Search OpenStreetMap or add a lead manually.'
              : 'No leads match your current filters.'}
          </p>
          {leads.length === 0 && (
            <button
              type="button"
              onClick={() => onNavigate('/search')}
              className="mt-4 min-h-[44px] px-5 rounded-xl bg-blue-600 text-white text-sm font-semibold cursor-pointer"
            >
              Find Leads
            </button>
          )}
        </div>
      ) : (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5">Business</th>
                  <th className="py-3 px-4">Location</th>
                  <th className="py-3 px-4">Website Status</th>
                  <th className="py-3 px-4">Pipeline</th>
                  <th className="py-3 px-4 text-right">Added</th>
                  <th className="py-3 px-5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {filtered.map((lead) => (
                  <tr
                    key={lead.id}
                    onClick={() => onNavigate(`/leads/${lead.id}`)}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer transition-colors"
                  >
                    <td className="py-3.5 px-5">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {lead.name}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {lead.category}
                        {lead.phone ? ` · ${lead.phone}` : ''}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-slate-600 dark:text-slate-300 text-xs">
                      {lead.city}
                    </td>
                    <td className="py-3.5 px-4">
                      <span className={`text-xs font-medium ${WEBSITE_STATUS_COLOR[lead.websiteStatus]}`}>
                        {WEBSITE_STATUS_LABEL[lead.websiteStatus]}
                      </span>
                    </td>
                    <td className="py-3.5 px-4">
                      <span className={`text-xs font-semibold ${LEAD_STATUS_TEXT_COLOR[lead.status]}`}>
                        {LEAD_STATUS_LABEL[lead.status]}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right text-xs text-slate-500 font-mono tabular-nums">
                      {formatShortDate(lead.createdAt)}
                    </td>
                    <td className="py-3.5 px-5 text-right">
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400">
                        Open <ArrowRight className="w-3.5 h-3.5" />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile Tap List */}
          <div className="md:hidden divide-y divide-slate-100 dark:divide-slate-800">
            {filtered.map((lead) => (
              <button
                key={lead.id}
                type="button"
                onClick={() => onNavigate(`/leads/${lead.id}`)}
                className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left min-h-[60px]"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-sm text-slate-900 dark:text-white truncate">
                    {lead.name}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {lead.category} · {lead.city} ·{' '}
                    <span className={WEBSITE_STATUS_COLOR[lead.websiteStatus]}>
                      {WEBSITE_STATUS_LABEL[lead.websiteStatus]}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className={`text-xs font-semibold ${LEAD_STATUS_TEXT_COLOR[lead.status]}`}>
                    {LEAD_STATUS_LABEL[lead.status]}
                  </span>
                  <ArrowRight className="w-4 h-4 text-slate-400" />
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
