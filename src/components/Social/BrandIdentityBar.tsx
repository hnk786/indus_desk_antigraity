import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Palette,
  Save,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type { BrandPreset } from '../../types/market';
import { sanitizeLogoDataUrl } from '../../utils/ownerAccess';

interface BrandIdentityBarProps {
  presets: BrandPreset[];
  activePresetId: string;
  onSelectPreset: (presetId: string) => void;
  onSavePreset: (updated: BrandPreset) => Promise<{ ok: boolean; message?: string }>;
  isSaving?: boolean;
}

export const BrandIdentityBar: React.FC<BrandIdentityBarProps> = ({
  presets,
  activePresetId,
  onSelectPreset,
  onSavePreset,
  isSaving = false,
}) => {
  const activePreset =
    presets.find((p) => p.id === activePresetId) ?? presets[0];

  const [editorOpen, setEditorOpen] = useState(false);
  const [draft, setDraft] = useState<BrandPreset | null>(activePreset ?? null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (activePreset) {
      setDraft(activePreset);
      setUploadError(null);
    }
  }, [activePreset]);

  if (!activePreset || !draft) return null;

  const handleLogoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setUploadError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 250 * 1024) {
      setUploadError('Logo file exceeds 250 KB limit. Use a compressed PNG or SVG.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const sanitized = sanitizeLogoDataUrl(result);
      if (!sanitized.ok) {
        setUploadError(sanitized.error);
        return;
      }
      setDraft((prev) => (prev ? { ...prev, logoDataUrl: sanitized.dataUrl } : prev));
    };
    reader.onerror = () => {
      setUploadError('Unable to read logo file.');
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async () => {
    setSaveNotice(null);
    setUploadError(null);
    const res = await onSavePreset({
      ...draft,
      updatedAtIso: new Date().toISOString(),
    });
    if (res.ok) {
      setSaveNotice(res.message || 'Brand identity saved.');
      setTimeout(() => setSaveNotice(null), 3500);
    } else {
      setUploadError(res.message || 'Unable to save brand preset.');
    }
  };

  return (
    <section
      aria-label="Brand and Channel Identity"
      className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden"
    >
      {/* Persistent Top Identity Bar */}
      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          {/* Channel Switcher Pills */}
          <div
            role="tablist"
            aria-label="Channel Brand Presets"
            className="inline-flex items-center p-0.5 rounded-md bg-nv-canvas border border-nv-border"
          >
            {presets.map((preset) => {
              const isSelected = preset.id === activePreset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => onSelectPreset(preset.id)}
                  className={`flex items-center gap-2 px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    isSelected
                      ? 'bg-nv-surface-2 text-nv-ink border border-nv-border-strong'
                      : 'text-nv-ink-muted hover:text-nv-ink border border-transparent'
                  }`}
                >
                  <span
                    className="w-5 h-5 rounded flex items-center justify-center text-[11px] font-bold font-mono shrink-0 border"
                    style={{
                      backgroundColor: preset.colors.primary,
                      borderColor: preset.colors.accent,
                      color: preset.colors.accent,
                    }}
                  >
                    {preset.monogram}
                  </span>
                  <span>{preset.brandName}</span>
                </button>
              );
            })}
          </div>

          {/* Active Identity Readout */}
          <div className="flex items-center gap-2.5 min-w-0 pl-1">
            {activePreset.logoDataUrl ? (
              <img
                src={activePreset.logoDataUrl}
                alt={`${activePreset.brandName} logo`}
                className="w-8 h-8 rounded border border-nv-border object-contain bg-nv-canvas shrink-0"
              />
            ) : (
              <div
                className="w-8 h-8 rounded flex items-center justify-center text-xs font-bold font-mono border shrink-0"
                style={{
                  backgroundColor: activePreset.colors.primary,
                  borderColor: activePreset.colors.accent,
                  color: activePreset.colors.text,
                }}
              >
                {activePreset.monogram}
              </div>
            )}
            <div className="min-w-0 leading-tight">
              <div className="flex items-center gap-2 text-xs font-semibold text-nv-ink truncate">
                <span>{activePreset.authorName}</span>
                <span className="text-nv-ink-subtle font-mono font-normal">{activePreset.handle}</span>
              </div>
              <div className="text-[11px] text-nv-ink-muted truncate">
                {activePreset.authorCredentials}
              </div>
            </div>
          </div>
        </div>

        {/* Swatches + Edit Toggle */}
        <div className="flex items-center gap-3 shrink-0">
          <div className="hidden sm:flex items-center gap-1.5" title="Active brand color tokens">
            {(['primary', 'secondary', 'accent', 'text'] as const).map((key) => (
              <span
                key={key}
                className="w-4 h-4 rounded-sm border border-nv-border-strong"
                style={{ backgroundColor: activePreset.colors[key] }}
                title={`${key}: ${activePreset.colors[key]}`}
              />
            ))}
          </div>

          <span className="hidden md:inline-flex items-center gap-1 text-[11px] font-mono text-nv-positive bg-nv-positive/10 border border-nv-positive/25 px-2 py-1 rounded whitespace-nowrap">
            <ShieldCheck className="w-3.5 h-3.5" />
            SEBI Footer Armed
          </span>

          <button
            type="button"
            onClick={() => setEditorOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-nv-surface-2 hover:bg-nv-surface-hover text-nv-ink border border-nv-border transition-colors whitespace-nowrap cursor-pointer"
          >
            <Palette className="w-3.5 h-3.5 text-nv-accent" />
            <span>{editorOpen ? 'Close Identity' : 'Edit Brand Identity'}</span>
            {editorOpen ? (
              <ChevronUp className="w-3.5 h-3.5 text-nv-ink-muted" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-nv-ink-muted" />
            )}
          </button>
        </div>
      </div>

      {/* Expandable Brand Identity Editor */}
      {editorOpen && (
        <div className="px-4 py-4 border-t border-nv-border bg-[#090E1A] space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="block space-y-1">
              <span className="text-[11px] uppercase tracking-wider text-nv-ink-muted font-mono">
                Brand Name
              </span>
              <input
                type="text"
                value={draft.brandName}
                onChange={(e) => setDraft({ ...draft, brandName: e.target.value })}
                className="w-full h-9 px-2.5 rounded bg-nv-canvas border border-nv-border text-xs text-nv-ink focus:outline-none focus:border-nv-accent"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] uppercase tracking-wider text-nv-ink-muted font-mono">
                Author Name
              </span>
              <input
                type="text"
                value={draft.authorName}
                onChange={(e) => setDraft({ ...draft, authorName: e.target.value })}
                className="w-full h-9 px-2.5 rounded bg-nv-canvas border border-nv-border text-xs text-nv-ink focus:outline-none focus:border-nv-accent"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] uppercase tracking-wider text-nv-ink-muted font-mono">
                Author Credentials
              </span>
              <input
                type="text"
                value={draft.authorCredentials}
                onChange={(e) => setDraft({ ...draft, authorCredentials: e.target.value })}
                className="w-full h-9 px-2.5 rounded bg-nv-canvas border border-nv-border text-xs text-nv-ink focus:outline-none focus:border-nv-accent"
              />
            </label>

            <div className="grid grid-cols-3 gap-2">
              <label className="block col-span-2 space-y-1">
                <span className="text-[11px] uppercase tracking-wider text-nv-ink-muted font-mono">
                  Handle
                </span>
                <input
                  type="text"
                  value={draft.handle}
                  onChange={(e) => setDraft({ ...draft, handle: e.target.value })}
                  className="w-full h-9 px-2.5 rounded bg-nv-canvas border border-nv-border text-xs font-mono text-nv-ink focus:outline-none focus:border-nv-accent"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] uppercase tracking-wider text-nv-ink-muted font-mono">
                  Badge
                </span>
                <input
                  type="text"
                  maxLength={4}
                  value={draft.monogram}
                  onChange={(e) => setDraft({ ...draft, monogram: e.target.value.toUpperCase() })}
                  className="w-full h-9 px-2 rounded bg-nv-canvas border border-nv-border text-xs font-mono text-center text-nv-ink focus:outline-none focus:border-nv-accent"
                />
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
            {/* 4 Color Pickers */}
            <div className="lg:col-span-5 grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(
                [
                  { key: 'primary', label: 'Primary' },
                  { key: 'secondary', label: 'Secondary' },
                  { key: 'accent', label: 'Accent' },
                  { key: 'text', label: 'Text' },
                ] as const
              ).map(({ key, label }) => (
                <label key={key} className="block space-y-1">
                  <span className="text-[11px] uppercase tracking-wider text-nv-ink-muted font-mono">
                    {label}
                  </span>
                  <div className="flex items-center gap-1.5 h-9 px-2 rounded bg-nv-canvas border border-nv-border">
                    <input
                      type="color"
                      value={draft.colors[key]}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          colors: { ...draft.colors, [key]: e.target.value },
                        })
                      }
                      className="w-5 h-5 bg-transparent border-0 cursor-pointer shrink-0"
                    />
                    <span className="text-[11px] font-mono text-nv-ink-2 uppercase truncate">
                      {draft.colors[key]}
                    </span>
                  </div>
                </label>
              ))}
            </div>

            {/* Logo Upload */}
            <div className="lg:col-span-4 space-y-1">
              <span className="text-[11px] uppercase tracking-wider text-nv-ink-muted font-mono block">
                Channel Logo (PNG / SVG, max 250 KB)
              </span>
              <div className="flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  onChange={handleLogoFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-9 px-3 rounded bg-nv-surface-2 hover:bg-nv-surface-hover border border-nv-border text-xs text-nv-ink inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5 text-nv-accent" />
                  Upload Logo
                </button>
                {draft.logoDataUrl && (
                  <button
                    type="button"
                    onClick={() => setDraft({ ...draft, logoDataUrl: undefined })}
                    className="h-9 px-2.5 rounded bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-[11px] text-nv-ink-muted hover:text-nv-ink whitespace-nowrap cursor-pointer"
                  >
                    Reset Monogram
                  </button>
                )}
              </div>
            </div>

            {/* Save Button */}
            <div className="lg:col-span-3 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isSaving}
                onClick={handleSave}
                className="h-9 px-4 rounded-md bg-nv-primary hover:bg-nv-primary-hover disabled:opacity-50 text-nv-on-primary font-semibold text-xs inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {isSaving ? 'Saving...' : 'Save Brand Identity'}
              </button>
            </div>
          </div>

          {/* SEBI Educational Disclaimer Footer */}
          <label className="block space-y-1">
            <span className="text-[11px] uppercase tracking-wider text-nv-ink-muted font-mono">
              SEBI Educational Disclaimer Footer (Appended to Articles & Export Templates)
            </span>
            <textarea
              rows={2}
              value={draft.sebiDisclaimerFooter}
              onChange={(e) => setDraft({ ...draft, sebiDisclaimerFooter: e.target.value })}
              className="w-full p-2.5 rounded bg-nv-canvas border border-nv-border text-xs text-nv-ink-2 focus:outline-none focus:border-nv-accent"
            />
          </label>

          {uploadError && (
            <div className="text-xs text-nv-negative bg-nv-negative/10 border border-nv-negative/30 rounded px-3 py-2">
              {uploadError}
            </div>
          )}
          {saveNotice && (
            <div className="text-xs text-nv-positive bg-nv-positive/10 border border-nv-positive/30 rounded px-3 py-2 inline-flex items-center gap-1.5">
              <Check className="w-3.5 h-3.5" />
              {saveNotice}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
