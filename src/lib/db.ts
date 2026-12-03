import Dexie, { liveQuery, type Table } from 'dexie';
import { useEffect, useState } from 'react';
import type {
  BuilderProject,
  CoachChatThread,
  DemoSite,
  InvoiceRecord,
  Lead,
  MonitoredSite,
  OutreachRecord,
  QuoteChatThread,
  RetainerPlan,
  SequenceStep,
  SettingItem,
  StudioAsset,
  StudioComponentBlock,
  UserSettings,
} from './types';

export class PrimeLeadsDB extends Dexie {
  leads!: Table<Lead, number>;
  outreach!: Table<OutreachRecord, number>;
  demos!: Table<DemoSite, number>;
  sequences!: Table<SequenceStep, number>;
  settings!: Table<SettingItem, string>;
  builderProjects!: Table<BuilderProject, number>;
  coachChats!: Table<CoachChatThread, number>;
  quoteChats!: Table<QuoteChatThread, number>;
  studioBlocks!: Table<StudioComponentBlock, number>;
  studioAssets!: Table<StudioAsset, number>;
  invoices!: Table<InvoiceRecord, number>;
  retainers!: Table<RetainerPlan, number>;
  monitoredSites!: Table<MonitoredSite, number>;

  constructor() {
    super('PrimeLeadsDB');
    this.version(1).stores({
      leads: '++id, osmId, name, category, niche, city, status, websiteStatus, nextFollowUpAt, createdAt',
      outreach: '++id, leadId, type, createdAt',
      demos: '++id, leadId, slug, status, expiresAt, createdAt',
      sequences: '++id, leadId, step, dueAt, status',
      settings: 'key',
    });
    this.version(2).stores({
      leads: '++id, osmId, name, category, niche, city, status, websiteStatus, nextFollowUpAt, createdAt',
      outreach: '++id, leadId, type, createdAt',
      demos: '++id, leadId, slug, status, expiresAt, createdAt',
      sequences: '++id, leadId, step, dueAt, status',
      settings: 'key',
      builderProjects: '++id, slug, status, leadId, updatedAt, createdAt',
    });
    this.version(3).stores({
      leads: '++id, osmId, name, category, niche, city, status, websiteStatus, nextFollowUpAt, createdAt',
      outreach: '++id, leadId, type, createdAt',
      demos: '++id, leadId, slug, status, expiresAt, createdAt',
      sequences: '++id, leadId, step, dueAt, status',
      settings: 'key',
      builderProjects: '++id, slug, status, leadId, updatedAt, createdAt',
      coachChats: '++id, leadId, updatedAt, createdAt',
    });
    this.version(4).stores({
      leads: '++id, osmId, name, category, niche, city, status, websiteStatus, nextFollowUpAt, createdAt',
      outreach: '++id, leadId, type, createdAt',
      demos: '++id, leadId, slug, status, expiresAt, createdAt',
      sequences: '++id, leadId, step, dueAt, status',
      settings: 'key',
      builderProjects: '++id, slug, status, leadId, updatedAt, createdAt',
      coachChats: '++id, leadId, updatedAt, createdAt',
      quoteChats: '++id, leadId, updatedAt, createdAt',
    });
    this.version(5).stores({
      leads: '++id, osmId, name, category, niche, city, status, websiteStatus, nextFollowUpAt, createdAt',
      outreach: '++id, leadId, type, createdAt',
      demos: '++id, leadId, slug, status, expiresAt, createdAt',
      sequences: '++id, leadId, step, dueAt, status',
      settings: 'key',
      builderProjects: '++id, slug, status, leadId, updatedAt, createdAt',
      coachChats: '++id, leadId, updatedAt, createdAt',
      quoteChats: '++id, leadId, updatedAt, createdAt',
      studioBlocks: '++id, name, category, createdAt',
      studioAssets: '++id, name, role, createdAt',
      invoices: '++id, invoiceNumber, leadId, status, dueAt, createdAt',
      retainers: '++id, leadId, status, nextBillingAt, createdAt',
      monitoredSites: '++id, leadId, projectId, status, lastCheckedAt, createdAt',
    });
  }
}

export const db = new PrimeLeadsDB();

export const DEFAULT_SETTINGS: UserSettings = {
  myName: 'Joseph',
  agencyName: 'PrimeWeb Designs',
  agencyLogo: '',
  agencyEmail: '',
  agencyAddress: '',
  paymentInstructions: '',
  serviceDescription:
    'At PrimeWeb Designs, we build fast, mobile-first websites for local businesses that turn Google Maps visitors into paying customers, delivered in 7 days.',
  myWhatsApp: '',
  signature: 'Best,\nJoseph\nPrimeWeb Designs',
  theme: 'light',
};

export async function getUserSettings(): Promise<UserSettings> {
  const rows = await db.settings.toArray();
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const storedName = map.get('myName');
  const myName =
    !storedName || storedName === 'Alex Mercer'
      ? DEFAULT_SETTINGS.myName
      : storedName;
  const storedWa = map.get('myWhatsApp');
  const myWhatsApp =
    !storedWa || storedWa === '15550192834'
      ? DEFAULT_SETTINGS.myWhatsApp
      : storedWa;

  return {
    myName,
    agencyName: map.get('agencyName') ?? DEFAULT_SETTINGS.agencyName,
    agencyLogo: map.get('agencyLogo') ?? '',
    agencyEmail: map.get('agencyEmail') ?? '',
    agencyAddress: map.get('agencyAddress') ?? '',
    paymentInstructions: map.get('paymentInstructions') ?? '',
    serviceDescription:
      map.get('serviceDescription') ?? DEFAULT_SETTINGS.serviceDescription,
    myWhatsApp,
    signature: map.get('signature') ?? DEFAULT_SETTINGS.signature,
    theme: (map.get('theme') as 'light' | 'dark') ?? DEFAULT_SETTINGS.theme,
  };
}

export async function saveUserSettings(partial: Partial<UserSettings>): Promise<void> {
  const entries = Object.entries(partial).map(([key, value]) => ({
    key,
    value: String(value ?? ''),
  }));
  await db.settings.bulkPut(entries);
}

export async function markExpiredDemos(): Promise<number> {
  const now = Date.now();
  const activeDemos = await db.demos.where('status').equals('active').toArray();
  const expired = activeDemos.filter((d) => d.expiresAt < now && d.id !== undefined);
  if (expired.length === 0) return 0;
  await Promise.all(
    expired.map((d) => db.demos.update(d.id!, { status: 'expired' }))
  );
  return expired.length;
}

export function useDexieQuery<T>(
  querier: () => Promise<T> | T,
  deps: unknown[] = [],
  initialValue?: T
): { data: T | undefined; loading: boolean } {
  const [data, setData] = useState<T | undefined>(initialValue);
  const [loading, setLoading] = useState<boolean>(initialValue === undefined);

  useEffect(() => {
    let active = true;
    const observable = liveQuery(querier);
    const subscription = observable.subscribe({
      next: (result) => {
        if (active) {
          setData(result);
          setLoading(false);
        }
      },
      error: (err) => {
        console.error('Dexie liveQuery error:', err);
        if (active) setLoading(false);
      },
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, loading };
}
