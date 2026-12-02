import React from 'react';
import { ArrowLeft, ArrowRight, MessageCircle } from 'lucide-react';
import { db, useDexieQuery } from '../lib/db';
import {
  buildWhatsAppHref,
  formatShortDate,
  LEAD_STATUS_LABEL,
  LEAD_STATUS_ORDER,
  LEAD_STATUS_TEXT_COLOR,
} from '../lib/format';
import type { LeadStatus } from '../lib/types';

interface PipelinePageProps {
  onNavigate: (path: string) => void;
}

export function PipelinePage({ onNavigate }: PipelinePageProps) {
  const { data: leads = [] } = useDexieQuery(
    () => db.leads.orderBy('createdAt').reverse().toArray(),
    []
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Sales Pipeline
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Track deals from first touch to closed retainer. Tap status selector on any card to advance.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="min-h-[38px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Dashboard</span>
        </button>
      </div>

      <div className="flex gap-4 overflow-x-auto pb-4 snap-x snap-mandatory">
        {LEAD_STATUS_ORDER.map((status) => {
          const columnLeads = leads.filter((l) => l.status === status);
          return (
            <section
              key={status}
              className="w-[290px] sm:w-[300px] shrink-0 snap-start rounded-2xl bg-slate-100/80 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-3 flex flex-col gap-3"
            >
              <div className="px-1.5 py-1 flex items-center justify-between">
                <h2 className={`font-display text-sm font-bold ${LEAD_STATUS_TEXT_COLOR[status]}`}>
                  {LEAD_STATUS_LABEL[status]}
                </h2>
                <span className="text-xs font-mono tabular-nums text-slate-500">
                  {columnLeads.length}
                </span>
              </div>

              {columnLeads.length === 0 ? (
                <div className="p-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500 text-center">
                  No leads in {LEAD_STATUS_LABEL[status]}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {columnLeads.map((lead) => (
                    <article
                      key={lead.id}
                      className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2.5"
                    >
                      <button
                        type="button"
                        onClick={() => onNavigate(`/leads/${lead.id}`)}
                        className="w-full text-left cursor-pointer"
                      >
                        <div className="font-semibold text-sm text-slate-900 dark:text-white truncate">
                          {lead.name}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                          {lead.category} · {lead.city}
                        </div>
                      </button>

                      {lead.nextFollowUpAt && (
                        <div className="text-[11px] font-mono text-amber-600 dark:text-amber-400">
                          Follow-up: {formatShortDate(lead.nextFollowUpAt)}
                        </div>
                      )}

                      <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                        <select
                          aria-label={`Move ${lead.name} status`}
                          value={lead.status}
                          onChange={(e) =>
                            lead.id &&
                            db.leads.update(lead.id, {
                              status: e.target.value as LeadStatus,
                            })
                          }
                          className="min-h-[34px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-[11px] font-medium"
                        >
                          {LEAD_STATUS_ORDER.map((st) => (
                            <option key={st} value={st}>
                              {LEAD_STATUS_LABEL[st]}
                            </option>
                          ))}
                        </select>

                        <div className="flex items-center gap-1">
                          {lead.phone && (
                            <a
                              href={buildWhatsAppHref(
                                lead.phone,
                                `Hi ${lead.name}, quick follow-up!`
                              )}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label="WhatsApp"
                              className="min-h-[34px] min-w-[34px] rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 inline-flex items-center justify-center"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => onNavigate(`/leads/${lead.id}`)}
                            aria-label="Open lead"
                            className="min-h-[34px] min-w-[34px] rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 inline-flex items-center justify-center cursor-pointer"
                          >
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
