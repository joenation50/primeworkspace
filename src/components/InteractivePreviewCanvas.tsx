import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ExternalLink,
  Maximize2,
  Monitor,
  Smartphone,
  Tablet,
  X,
} from 'lucide-react';
import { sanitizeHtmlForStudioPreview } from '../lib/preview-sanitize';
import {
  injectVisualInspectorScript,
  type InspectedElementData,
} from '../lib/studio-ide';

export type PreviewDeviceMode = 'desktop' | 'tablet' | 'mobile';

interface ScaledIframeProps {
  html: string;
  device: PreviewDeviceMode;
  title: string;
  maxHeightPx?: number;
  allowFullHeight?: boolean;
  inspectMode?: boolean;
}

const DEVICE_WIDTHS: Record<PreviewDeviceMode, number> = {
  desktop: 1280,
  tablet: 768,
  mobile: 390,
};

function ScaledIframe({
  html,
  device,
  title,
  maxHeightPx = 560,
  allowFullHeight = false,
  inspectMode = false,
}: ScaledIframeProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(
    device === 'mobile' ? 390 : 900
  );
  const [containerHeight, setContainerHeight] = useState<number>(maxHeightPx);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0) setContainerWidth(rect.width);
      if (rect.height > 0) setContainerHeight(rect.height);
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [device]);

  const targetWidth = DEVICE_WIDTHS[device];
  const scale = Math.min(1, Math.max(0.24, containerWidth / targetWidth));
  const scaledDisplayWidth = Math.round(targetWidth * scale);
  const proportionalMax =
    scale < 0.65
      ? Math.max(360, Math.min(maxHeightPx, Math.round(scaledDisplayWidth * 0.92)))
      : maxHeightPx;
  const boxHeight = allowFullHeight
    ? Math.max(360, containerHeight)
    : proportionalMax;
  const virtualHeight = Math.round(boxHeight / scale);

  const safeHtml = useMemo(() => {
    const sanitized = sanitizeHtmlForStudioPreview(html);
    return inspectMode ? injectVisualInspectorScript(sanitized) : sanitized;
  }, [html, inspectMode]);

  return (
    <div
      ref={containerRef}
      className="w-full h-full flex justify-center overflow-hidden"
      style={allowFullHeight ? { minHeight: '100%' } : { height: `${boxHeight}px` }}
    >
      <div
        className="relative bg-white rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 shadow-sm shrink-0"
        style={{
          width: `${scaledDisplayWidth}px`,
          height: `${boxHeight}px`,
        }}
      >
        <iframe
          key={`${title}-${device}-${inspectMode ? 'inspect' : 'view'}`}
          title={title}
          srcDoc={safeHtml}
          sandbox="allow-scripts allow-forms allow-modals allow-popups"
          className="border-0 bg-white block"
          style={{
            width: `${targetWidth}px`,
            height: `${virtualHeight}px`,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
          }}
        />
      </div>
    </div>
  );
}

interface InteractivePreviewCanvasProps {
  html: string;
  title?: string;
  device: PreviewDeviceMode;
  onDeviceChange: (device: PreviewDeviceMode) => void;
  liveUrl?: string;
  onOpenCode?: () => void;
  extraHeaderAction?: React.ReactNode;
  inspectMode?: boolean;
  onSelectElement?: (data: InspectedElementData) => void;
  maxHeightPx?: number;
}

export function InteractivePreviewCanvas({
  html,
  title = 'Website Preview',
  device,
  onDeviceChange,
  liveUrl,
  extraHeaderAction,
  inspectMode = false,
  onSelectElement,
  maxHeightPx = 540,
}: InteractivePreviewCanvasProps) {
  const [modalOpen, setModalOpen] = useState(false);

  useEffect(() => {
    if (!inspectMode || !onSelectElement) return;
    const onMessage = (ev: MessageEvent) => {
      if (
        ev.data &&
        typeof ev.data === 'object' &&
        ev.data.type === 'pw-inspect-select' &&
        ev.data.payload
      ) {
        onSelectElement(ev.data.payload as InspectedElementData);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [inspectMode, onSelectElement]);

  const openExternalTab = (targetUrl: string) => {
    const a = document.createElement('a');
    a.href = targetUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleOpenInTab = () => {
    if (liveUrl) {
      openExternalTab(liveUrl);
      return;
    }
    const blob = new Blob([sanitizeHtmlForStudioPreview(html)], {
      type: 'text/html;charset=utf-8',
    });
    const blobUrl = URL.createObjectURL(blob);
    openExternalTab(blobUrl);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
  };

  return (
    <>
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 overflow-hidden">
        {/* Top Interactive Preview Header */}
        <div className="px-3.5 py-2.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
              {title}
            </span>
            <span className="text-[11px] font-mono text-slate-500 tabular-nums shrink-0">
              {DEVICE_WIDTHS[device]}px
            </span>
            {inspectMode && (
              <span className="text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                Click any element to edit
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {extraHeaderAction}
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="min-h-[32px] px-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span>Full Interactive Preview</span>
            </button>
          </div>
        </div>

        {/* Scaled Viewport Frame */}
        <div className="p-2.5 sm:p-3.5">
          <ScaledIframe
            html={html}
            device={device}
            title={title}
            maxHeightPx={maxHeightPx}
            inspectMode={inspectMode}
          />
        </div>

        {/* Clickable Bottom Tap Bar for instant Interactive Fullscreen Popup */}
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="w-full px-4 py-2.5 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 hover:bg-blue-50/70 dark:hover:bg-blue-950/30 transition-colors flex items-center justify-between gap-2 text-xs font-semibold text-blue-700 dark:text-blue-300 cursor-pointer"
        >
          <span>Tap here to explore full interactive website popup (Desktop / Tablet / Mobile)</span>
          <Maximize2 className="w-3.5 h-3.5 shrink-0" />
        </button>
      </div>

      {/* Interactive Fullscreen Popup Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Interactive preview for ${title}`}
          className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-sm flex flex-col"
        >
          <header className="shrink-0 h-14 px-3 sm:px-5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <div className="min-w-0 flex items-center gap-2.5">
              <span className="font-display text-sm font-bold text-slate-900 dark:text-white truncate">
                {title}
              </span>
              <span className="hidden sm:inline text-xs font-mono text-slate-500 tabular-nums">
                {DEVICE_WIDTHS[device]}px viewport
              </span>
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
              <button
                type="button"
                onClick={() => onDeviceChange('desktop')}
                className={`min-h-[32px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                  device === 'desktop'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500'
                }`}
              >
                <Monitor className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Desktop</span>
              </button>
              <button
                type="button"
                onClick={() => onDeviceChange('tablet')}
                className={`min-h-[32px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                  device === 'tablet'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500'
                }`}
              >
                <Tablet className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Tablet</span>
              </button>
              <button
                type="button"
                onClick={() => onDeviceChange('mobile')}
                className={`min-h-[32px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                  device === 'mobile'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Mobile</span>
              </button>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleOpenInTab}
                className="min-h-[34px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Open Tab</span>
              </button>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close interactive preview"
                className="min-h-[34px] px-3 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <X className="w-4 h-4" />
                <span>Close</span>
              </button>
            </div>
          </header>

          <div className="flex-1 p-3 sm:p-5 overflow-hidden flex items-stretch justify-center">
            <div className="w-full h-full max-w-[1320px]">
              <ScaledIframe
                html={html}
                device={device}
                title={`${title} Interactive Popup`}
                allowFullHeight
                maxHeightPx={
                  typeof window !== 'undefined'
                    ? Math.max(460, window.innerHeight - 104)
                    : 680
                }
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
