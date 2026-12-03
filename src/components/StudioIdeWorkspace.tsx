import React, { useEffect, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  Code2,
  Copy,
  ImagePlus,
  Layers,
  MousePointerClick,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import { db, useDexieQuery } from '../lib/db';
import {
  applyCssAndJsToHtml,
  applyVisualElementEdit,
  insertSectionIntoHtml,
  parseHtmlBundleParts,
  STARTER_STUDIO_BLOCKS,
  stripStudioInternalNodes,
  type InspectedElementData,
} from '../lib/studio-ide';
import type { NamedBuilderImage, StudioBlockCategory } from '../lib/types';
import { InteractivePreviewCanvas, type PreviewDeviceMode } from './InteractivePreviewCanvas';

interface StudioSplitCodeEditorProps {
  html: string;
  projectName: string;
  device: PreviewDeviceMode;
  onDeviceChange: (device: PreviewDeviceMode) => void;
  onCommitHtml: (nextHtml: string, summary: string) => Promise<void> | void;
}

export function StudioSplitCodeEditor({
  html,
  projectName,
  device,
  onDeviceChange,
  onCommitHtml,
}: StudioSplitCodeEditorProps) {
  const [codeTab, setCodeTab] = useState<'html' | 'css' | 'js'>('html');
  const [draftHtml, setDraftHtml] = useState(() => stripStudioInternalNodes(html));
  const [draftCss, setDraftCss] = useState(() => parseHtmlBundleParts(html).css);
  const [draftJs, setDraftJs] = useState(() => parseHtmlBundleParts(html).js);
  const [liveHtml, setLiveHtml] = useState(() => stripStudioInternalNodes(html));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const clean = stripStudioInternalNodes(html);
    const parts = parseHtmlBundleParts(clean);
    setDraftHtml(clean);
    setDraftCss(parts.css);
    setDraftJs(parts.js);
    setLiveHtml(clean);
    setDirty(false);
  }, [html]);

  const computeCombinedHtml = (): string => {
    if (codeTab === 'html') return draftHtml;
    return applyCssAndJsToHtml(draftHtml, draftCss, draftJs);
  };

  const handleTabSwitch = (nextTab: 'html' | 'css' | 'js') => {
    const updated = computeCombinedHtml();
    const parts = parseHtmlBundleParts(updated);
    setDraftHtml(updated);
    setDraftCss(parts.css);
    setDraftJs(parts.js);
    setLiveHtml(updated);
    setCodeTab(nextTab);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const updated = computeCombinedHtml();
      setLiveHtml(updated);
      await onCommitHtml(updated, `Code IDE (${codeTab.toUpperCase()}) manual edit`);
      setDirty(false);
    } finally {
      setSaving(false);
    }
  };

  const handleLiveSync = () => {
    setLiveHtml(computeCombinedHtml());
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
      <div className="xl:col-span-6 rounded-2xl bg-slate-950 border border-slate-800 overflow-hidden flex flex-col">
        <div className="px-3.5 py-2.5 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-950 border border-slate-800">
            {(['html', 'css', 'js'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => handleTabSwitch(tab)}
                className={`px-3 min-h-[30px] rounded-lg text-xs font-mono font-semibold uppercase cursor-pointer ${
                  codeTab === tab
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleLiveSync}
              className="min-h-[32px] px-3 rounded-lg border border-slate-700 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
            >
              Run Preview
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="min-h-[32px] px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? 'Saving...' : dirty ? 'Save Revision*' : 'Saved'}</span>
            </button>
          </div>
        </div>

        <textarea
          value={codeTab === 'html' ? draftHtml : codeTab === 'css' ? draftCss : draftJs}
          onChange={(e) => {
            const val = e.target.value;
            setDirty(true);
            if (codeTab === 'html') {
              setDraftHtml(val);
            } else if (codeTab === 'css') {
              setDraftCss(val);
            } else {
              setDraftJs(val);
            }
          }}
          spellCheck={false}
          aria-label={`Edit ${codeTab.toUpperCase()} source code`}
          className="w-full h-[540px] p-4 bg-slate-950 text-slate-100 font-mono text-xs leading-relaxed focus:outline-none resize-none"
        />
      </div>

      <div className="xl:col-span-6">
        <InteractivePreviewCanvas
          html={liveHtml}
          title={`${projectName || 'Studio Site'} · Live Code Preview`}
          device={device}
          onDeviceChange={onDeviceChange}
          maxHeightPx={520}
        />
      </div>
    </div>
  );
}

interface StudioVisualInspectorPanelProps {
  html: string;
  selected: InspectedElementData | null;
  onClearSelection: () => void;
  onCommitHtml: (nextHtml: string, summary: string) => Promise<void> | void;
  onSavedBlock?: (blockName: string) => void;
}

export function StudioVisualInspectorPanel({
  html,
  selected,
  onClearSelection,
  onCommitHtml,
  onSavedBlock,
}: StudioVisualInspectorPanelProps) {
  const { data: vaultAssets = [] } = useDexieQuery(
    () => db.studioAssets.orderBy('createdAt').reverse().toArray(),
    []
  );

  const [textVal, setTextVal] = useState('');
  const [hrefVal, setHrefVal] = useState('');
  const [srcVal, setSrcVal] = useState('');
  const [altVal, setAltVal] = useState('');
  const [colorVal, setColorVal] = useState('');
  const [bgVal, setBgVal] = useState('');
  const [blockTitle, setBlockTitle] = useState('');
  const [blockCategory, setBlockCategory] = useState<StudioBlockCategory>('custom');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!selected) return;
    setTextVal(selected.text || '');
    setHrefVal(selected.href || '');
    setSrcVal(selected.src || '');
    setAltVal(selected.alt || '');
    setColorVal(selected.color || '');
    setBgVal(selected.bgColor || '');
    setBlockTitle(`${selected.tagName.toUpperCase()} Section`);
  }, [selected]);

  if (!selected) {
    return (
      <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
          <MousePointerClick className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          <span>Visual Click-to-Edit Active</span>
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
          Click any heading, paragraph, button, link, or image inside the preview to edit its wording, destination URL, colors, or swap images from your Asset Vault instantly.
        </p>
      </div>
    );
  }

  const applyChanges = async (deleteElement = false) => {
    setSaving(true);
    try {
      const next = applyVisualElementEdit(html, selected.pwPath, {
        text: selected.tagName !== 'img' ? textVal : undefined,
        href: selected.tagName === 'a' ? hrefVal : undefined,
        src: selected.tagName === 'img' ? srcVal : undefined,
        alt: selected.tagName === 'img' ? altVal : undefined,
        color: colorVal || undefined,
        bgColor: bgVal || undefined,
        deleteElement,
      });
      await onCommitHtml(
        next,
        deleteElement
          ? `Removed <${selected.tagName}> visually`
          : `Visual edit on <${selected.tagName}>`
      );
      if (deleteElement) onClearSelection();
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAsBlock = async () => {
    if (!selected.sectionHtml) return;
    const cleanName = blockTitle.trim() || 'Saved Section Block';
    await db.studioBlocks.add({
      name: cleanName,
      category: blockCategory,
      description: `Captured from <${selected.tagName}> section`,
      html: selected.sectionHtml,
      createdAt: Date.now(),
    });
    onSavedBlock?.(cleanName);
  };

  return (
    <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <MousePointerClick className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          <span className="text-sm font-bold text-slate-900 dark:text-white">
            Selected Element: <code className="font-mono text-blue-600 dark:text-blue-400">&lt;{selected.tagName}&gt;</code>
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => applyChanges(true)}
            className="min-h-[32px] px-3 rounded-lg text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 inline-flex items-center gap-1 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Remove Element</span>
          </button>
          <button
            type="button"
            onClick={onClearSelection}
            className="min-h-[32px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {selected.tagName !== 'img' && (
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
              Text Content
            </label>
            <textarea
              rows={2}
              value={textVal}
              onChange={(e) => setTextVal(e.target.value)}
              className="w-full p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            />
          </div>
        )}

        {selected.tagName === 'a' && (
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
              Destination Link URL (href)
            </label>
            <input
              type="text"
              value={hrefVal}
              onChange={(e) => setHrefVal(e.target.value)}
              placeholder="#contact, tel:+1..., https://wa.me/..."
              className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
            />
          </div>
        )}

        {selected.tagName === 'img' && (
          <>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Image URL / Data URI (src)
              </label>
              <input
                type="text"
                value={srcVal}
                onChange={(e) => setSrcVal(e.target.value)}
                className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                Image Alt Description
              </label>
              <input
                type="text"
                value={altVal}
                onChange={(e) => setAltVal(e.target.value)}
                className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
            </div>
            {vaultAssets.length > 0 && (
              <div className="md:col-span-2 space-y-1.5">
                <span className="block text-[11px] font-semibold text-slate-500">
                  Swap from Asset Vault ({vaultAssets.length})
                </span>
                <div className="flex flex-wrap gap-2">
                  {vaultAssets.map((asset) => (
                    <button
                      key={asset.id}
                      type="button"
                      onClick={() => {
                        setSrcVal(asset.dataUrl);
                        setAltVal(asset.name);
                      }}
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-blue-500 bg-slate-50 dark:bg-slate-950 flex items-center gap-2 text-xs cursor-pointer"
                    >
                      <img
                        src={asset.dataUrl}
                        alt={asset.name}
                        className="w-7 h-7 rounded object-cover"
                      />
                      <span className="max-w-[110px] truncate">{asset.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        <div>
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
            Text Color
          </label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={colorVal || '#0f172a'}
              onChange={(e) => setColorVal(e.target.value)}
              className="w-10 h-9 rounded border border-slate-200 dark:border-slate-700 cursor-pointer"
            />
            <input
              type="text"
              value={colorVal}
              onChange={(e) => setColorVal(e.target.value)}
              placeholder="#0f172a"
              className="flex-1 min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
            Background Color
          </label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={bgVal || '#ffffff'}
              onChange={(e) => setBgVal(e.target.value)}
              className="w-10 h-9 rounded border border-slate-200 dark:border-slate-700 cursor-pointer"
            />
            <input
              type="text"
              value={bgVal}
              onChange={(e) => setBgVal(e.target.value)}
              placeholder="transparent or #ffffff"
              className="flex-1 min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono"
            />
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
        {selected.sectionHtml ? (
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={blockTitle}
              onChange={(e) => setBlockTitle(e.target.value)}
              placeholder="Block name"
              className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs w-40"
            />
            <select
              value={blockCategory}
              onChange={(e) => setBlockCategory(e.target.value as StudioBlockCategory)}
              className="min-h-[34px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
            >
              <option value="hero">Hero</option>
              <option value="services">Services</option>
              <option value="pricing">Pricing</option>
              <option value="testimonials">Testimonials</option>
              <option value="faq">FAQ</option>
              <option value="cta">CTA</option>
              <option value="footer">Footer</option>
              <option value="custom">Custom</option>
            </select>
            <button
              type="button"
              onClick={handleSaveAsBlock}
              className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <BookmarkPlus className="w-3.5 h-3.5 text-blue-600" />
              <span>Save Section to Library</span>
            </button>
          </div>
        ) : (
          <div />
        )}

        <button
          type="button"
          disabled={saving}
          onClick={() => applyChanges(false)}
          className="min-h-[38px] px-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
        >
          <Save className="w-3.5 h-3.5" />
          <span>{saving ? 'Applying...' : 'Apply Visual Edit'}</span>
        </button>
      </div>
    </div>
  );
}

interface StudioLibraryAndVaultProps {
  activeHtml: string;
  onInsertBlock: (nextHtml: string, blockName: string) => Promise<void> | void;
  onAddAssetToProject: (asset: NamedBuilderImage) => void;
}

export function StudioLibraryAndVault({
  activeHtml,
  onInsertBlock,
  onAddAssetToProject,
}: StudioLibraryAndVaultProps) {
  const { data: savedBlocks = [] } = useDexieQuery(
    () => db.studioBlocks.orderBy('createdAt').reverse().toArray(),
    []
  );
  const { data: savedAssets = [] } = useDexieQuery(
    () => db.studioAssets.orderBy('createdAt').reverse().toArray(),
    []
  );

  const [tab, setTab] = useState<'blocks' | 'assets'>('blocks');
  const [blockName, setBlockName] = useState('');
  const [blockCategory, setBlockCategory] = useState<StudioBlockCategory>('custom');
  const [blockHtmlInput, setBlockHtmlInput] = useState('');
  const [assetName, setAssetName] = useState('');
  const [assetRole, setAssetRole] = useState<NamedBuilderImage['role']>('logo');
  const [assetUrl, setAssetUrl] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const handleSaveCustomBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!blockName.trim() || !blockHtmlInput.trim()) return;
    await db.studioBlocks.add({
      name: blockName.trim(),
      category: blockCategory,
      description: 'Custom saved HTML section',
      html: blockHtmlInput.trim(),
      createdAt: Date.now(),
    });
    setBlockName('');
    setBlockHtmlInput('');
    setStatusNote('Saved reusable block to Library.');
  };

  const handleAssetUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    for (const file of files) {
      const reader = new FileReader();
      await new Promise<void>((resolve) => {
        reader.onload = async () => {
          await db.studioAssets.add({
            name: assetName.trim() || file.name.replace(/\.[^.]+$/, ''),
            role: assetRole,
            dataUrl: String(reader.result || ''),
            createdAt: Date.now(),
          });
          resolve();
        };
        reader.readAsDataURL(file);
      });
    }
    e.target.value = '';
    setStatusNote(`Uploaded ${files.length} asset(s) to Vault.`);
  };

  const handleSaveAssetUrl = async () => {
    if (!assetUrl.trim()) return;
    await db.studioAssets.add({
      name: assetName.trim() || 'Client Asset',
      role: assetRole,
      dataUrl: assetUrl.trim(),
      createdAt: Date.now(),
    });
    setAssetUrl('');
    setAssetName('');
    setStatusNote('Added image URL to Vault.');
  };

  return (
    <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3.5">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
            Reusable Section Library &amp; Client Asset Vault
          </h2>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
          <button
            type="button"
            onClick={() => setTab('blocks')}
            className={`px-3.5 min-h-[32px] rounded-lg text-xs font-semibold cursor-pointer ${
              tab === 'blocks'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-500'
            }`}
          >
            Section Blocks ({STARTER_STUDIO_BLOCKS.length + savedBlocks.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('assets')}
            className={`px-3.5 min-h-[32px] rounded-lg text-xs font-semibold cursor-pointer ${
              tab === 'assets'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-500'
            }`}
          >
            Client Asset Vault ({savedAssets.length})
          </button>
        </div>
      </div>

      {statusNote && (
        <div className="px-3.5 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
          {statusNote}
        </div>
      )}

      {tab === 'blocks' ? (
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {[
              ...savedBlocks.map((b) => ({
                key: `saved-${b.id}`,
                dbId: b.id,
                name: b.name,
                category: b.category,
                description: b.description,
                html: b.html,
                custom: true,
              })),
              ...STARTER_STUDIO_BLOCKS.map((b) => ({
                key: b.id,
                dbId: undefined,
                name: b.name,
                category: b.category,
                description: b.description,
                html: b.html,
                custom: false,
              })),
            ].map((blk) => (
              <article
                key={blk.key}
                className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-slate-900 dark:text-white flex items-center justify-between gap-2">
                    <span>{blk.name}</span>
                    <span className="text-[11px] font-mono text-slate-500 capitalize">
                      {blk.category}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {blk.description}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={!activeHtml}
                      onClick={() => {
                        const next = insertSectionIntoHtml(activeHtml, blk.html, 'before_footer');
                        onInsertBlock(next, blk.name);
                        setStatusNote(`Inserted "${blk.name}" above footer.`);
                      }}
                      className="min-h-[34px] px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Insert Into Site</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(blk.html);
                        setCopiedId(blk.key);
                        setTimeout(() => setCopiedId(null), 1500);
                      }}
                      className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedId === blk.key ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedId === blk.key ? 'Copied' : 'HTML'}</span>
                    </button>
                  </div>
                  {blk.custom && blk.dbId && (
                    <button
                      type="button"
                      onClick={() => db.studioBlocks.delete(blk.dbId!)}
                      className="text-xs text-rose-600 hover:underline cursor-pointer"
                    >
                      Delete
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>

          {/* Save Custom Block Form */}
          <form
            onSubmit={handleSaveCustomBlock}
            className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3"
          >
            <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Code2 className="w-4 h-4 text-blue-600" />
              <span>Save New Reusable HTML Block</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                value={blockName}
                onChange={(e) => setBlockName(e.target.value)}
                placeholder="Block name (e.g. Sticky WhatsApp Footer)"
                className="sm:col-span-2 min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
              <select
                value={blockCategory}
                onChange={(e) => setBlockCategory(e.target.value as StudioBlockCategory)}
                className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              >
                <option value="hero">Hero</option>
                <option value="services">Services</option>
                <option value="pricing">Pricing</option>
                <option value="testimonials">Testimonials</option>
                <option value="faq">FAQ</option>
                <option value="cta">CTA</option>
                <option value="footer">Footer</option>
                <option value="custom">Custom</option>
              </select>
            </div>
            <textarea
              rows={3}
              value={blockHtmlInput}
              onChange={(e) => setBlockHtmlInput(e.target.value)}
              placeholder="<section>...</section>"
              className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs"
            />
            <div className="flex justify-end">
              <button
                type="submit"
                className="min-h-[38px] px-4 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold cursor-pointer"
              >
                Save Block
              </button>
            </div>
          </form>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
            <div className="sm:col-span-3">
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Asset Name
              </label>
              <input
                type="text"
                value={assetName}
                onChange={(e) => setAssetName(e.target.value)}
                placeholder="Client Logo"
                className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Role
              </label>
              <select
                value={assetRole}
                onChange={(e) => setAssetRole(e.target.value as NamedBuilderImage['role'])}
                className="w-full min-h-[38px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              >
                <option value="logo">Logo</option>
                <option value="hero">Hero</option>
                <option value="product">Product</option>
                <option value="team">Team</option>
                <option value="gallery">Gallery</option>
              </select>
            </div>
            <div className="sm:col-span-4">
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Image URL
              </label>
              <input
                type="url"
                value={assetUrl}
                onChange={(e) => setAssetUrl(e.target.value)}
                placeholder="https://..."
                className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
              />
            </div>
            <div className="sm:col-span-3 flex gap-1.5">
              <button
                type="button"
                onClick={handleSaveAssetUrl}
                className="flex-1 min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Save URL
              </button>
              <label className="flex-1 min-h-[38px] px-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer">
                <ImagePlus className="w-3.5 h-3.5" />
                <span>Upload</span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={handleAssetUpload}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {savedAssets.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
              Upload client logos, team photos, or brand icons once to reuse across any website project or Visual Click-to-Edit swap.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {savedAssets.map((asset) => (
                <div
                  key={asset.id}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center gap-3"
                >
                  <img
                    src={asset.dataUrl}
                    alt={asset.name}
                    className="w-12 h-12 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {asset.name}
                    </div>
                    <div className="text-[11px] text-slate-500 capitalize">{asset.role}</div>
                    <div className="flex items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          onAddAssetToProject({
                            id: `vault-${asset.id}`,
                            url: asset.dataUrl,
                            label: asset.name,
                            role: asset.role,
                          });
                          setStatusNote(`Attached "${asset.name}" to current project.`);
                        }}
                        className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                      >
                        Use in Project
                      </button>
                      <button
                        type="button"
                        onClick={() => db.studioAssets.delete(asset.id!)}
                        className="text-[11px] text-rose-600 hover:underline cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
