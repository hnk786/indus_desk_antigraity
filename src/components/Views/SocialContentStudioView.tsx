import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  BarChart2,
  BookOpen,
  Calendar,
  Check,
  Copy,
  Download,
  Edit3,
  Eye,
  FileText,
  Film,
  Layers,
  Lock,
  MessageSquare,
  Save,
  Share2,
  Smartphone,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { auth } from '../../lib/firebase';
import { SOCIAL_STYLES } from '../../data/socialStudioSeed';
import type {
  AutopilotQueueOverride,
  BrandPreset,
  CustomPdfTemplate,
  GeneratedSocialPost,
  MarketDataset,
  PublishingDay,
  ScheduledCarouselDeck,
  SocialPostStyleId,
  StockRecord,
} from '../../types/market';
import { computeMobileFoldStatus, countArticleWords } from '../../utils/ownerAccess';
import { BrandIdentityBar } from '../Social/BrandIdentityBar';
import { PdfTemplateVaultPanel } from '../Social/PdfTemplateVaultPanel';
import { SlideSlotFineTuner } from '../Social/SlideSlotFineTuner';
import { EditorialAutopilotBar } from '../Social/EditorialAutopilotBar';
import { VideoVoiceoverStudioPanel } from '../Social/VideoVoiceoverStudioPanel';
import { ArchiveVaultPanel } from '../Social/ArchiveVaultPanel';
import { AutopilotQueuePanel } from '../Social/AutopilotQueuePanel';
import { SocialChannelsPanel } from '../Social/SocialChannelsPanel';
import { BRAND } from '../../../shared/brand';

interface SocialContentStudioViewProps {
  dataset: MarketDataset;
  brandPresets: BrandPreset[];
  generatedPosts: GeneratedSocialPost[];
  customPdfTemplates: CustomPdfTemplate[];
  scheduledCarousels: ScheduledCarouselDeck[];
  autopilotQueue: AutopilotQueueOverride[];
  stocks: StockRecord[];
  userEmail: string | null;
  onSignIn: () => void;
  onSaveBrandPreset: (preset: BrandPreset) => Promise<{ ok: boolean; message?: string }>;
  onAddGeneratedPost: (post: GeneratedSocialPost) => Promise<void>;
  onUpdateGeneratedPost: (post: GeneratedSocialPost) => Promise<void>;
  onDeleteGeneratedPost: (postId: string) => Promise<void>;
  onSavePdfTemplate: (template: CustomPdfTemplate) => Promise<{ ok: boolean; message?: string }>;
  onDeletePdfTemplate: (templateId: string) => Promise<void>;
  onSaveAutopilotQueue: (queue: AutopilotQueueOverride[]) => Promise<void>;
  onRunEditorialAutopilot: (options: {
    mode: 'today' | 'day' | 'week';
    dayOfWeek?: PublishingDay;
    queueOverrides?: AutopilotQueueOverride[];
  }) => Promise<{ ok: boolean; message: string }>;
  onUpdateScheduledCarousel: (deck: ScheduledCarouselDeck) => Promise<void>;
}

const TOPIC_QUICK_PROMPTS = [
  {
    label: 'HDFCBANK Valuation Reset',
    ticker: 'HDFCBANK',
    topic: 'HDFC Bank Valuation Reset: 2.6x P/B vs. CD Ratio Normalization',
    styleId: 'bull_vs_bear_poll' as SocialPostStyleId,
  },
  {
    label: 'HINDALCO Conversion Moat',
    ticker: 'HINDALCO',
    topic: 'Hindalco Downstream Conversion Margin Moat & Capital Allocation',
    styleId: 'alex_hormozi' as SocialPostStyleId,
  },
  {
    label: 'NSE 500 RRG + Delivery System',
    ticker: '',
    topic: '5-Step Relative Rotation & NSE Delivery Breakout System',
    styleId: 'vaibhav_sisinty' as SocialPostStyleId,
  },
  {
    label: 'PERSISTENT 18Q Moat Teardown',
    ticker: 'PERSISTENT',
    topic: 'Persistent Systems: 18-Quarter Product Engineering Compounder Breakdown',
    styleId: 'carousel_companion' as SocialPostStyleId,
  },
];

/**
 * Safe institutional Markdown preview renderer (headings, tables, lists, paragraphs, hr).
 * Never uses dangerouslySetInnerHTML.
 */
const SafeMarkdownPreview: React.FC<{ markdown: string }> = ({ markdown }) => {
  const blocks = useMemo(() => {
    const lines = (markdown || '').replace(/\r\n/g, '\n').split('\n');
    const elements: React.ReactNode[] = [];
    let i = 0;
    let keyIdx = 0;

    const renderInline = (text: string): React.ReactNode => {
      const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g);
      return parts.map((part, idx) => {
        if (part.startsWith('**') && part.endsWith('**')) {
          return (
            <strong key={idx} className="font-semibold text-nv-ink">
              {part.slice(2, -2)}
            </strong>
          );
        }
        if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
          return (
            <em key={idx} className="italic text-nv-ink-muted">
              {part.slice(1, -1)}
            </em>
          );
        }
        return <React.Fragment key={idx}>{part}</React.Fragment>;
      });
    };

    while (i < lines.length) {
      const line = lines[i].trim();
      if (!line) {
        i++;
        continue;
      }

      if (line === '---' || line === '***') {
        elements.push(<hr key={keyIdx++} className="border-nv-border my-4" />);
        i++;
        continue;
      }

      if (line.startsWith('# ')) {
        elements.push(
          <h1 key={keyIdx++} className="text-lg font-bold text-nv-ink tracking-tight mt-2 mb-3">
            {renderInline(line.slice(2))}
          </h1>
        );
        i++;
        continue;
      }

      if (line.startsWith('## ')) {
        elements.push(
          <h2
            key={keyIdx++}
            className="text-sm font-semibold uppercase tracking-wider text-nv-accent mt-5 mb-2 pt-2 border-t border-nv-border/70"
          >
            {renderInline(line.slice(3))}
          </h2>
        );
        i++;
        continue;
      }

      if (line.startsWith('### ')) {
        elements.push(
          <h3 key={keyIdx++} className="text-[13px] font-semibold text-nv-ink mt-3 mb-1.5">
            {renderInline(line.slice(4))}
          </h3>
        );
        i++;
        continue;
      }

      // Markdown table detection
      if (line.startsWith('|') && i + 1 < lines.length && lines[i + 1].trim().startsWith('|')) {
        const tableLines: string[] = [];
        while (i < lines.length && lines[i].trim().startsWith('|')) {
          tableLines.push(lines[i].trim());
          i++;
        }
        const parseRow = (row: string) =>
          row
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((cell) => cell.trim());

        const headers = parseRow(tableLines[0]);
        const bodyRows = tableLines
          .slice(1)
          .filter((r) => !/^\|[\s:|-]+\|$/.test(r.trim()))
          .map(parseRow);

        elements.push(
          <div key={keyIdx++} className="my-4 overflow-x-auto border border-nv-border rounded-md">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-nv-canvas border-b border-nv-border">
                <tr>
                  {headers.map((h, hIdx) => (
                    <th
                      key={hIdx}
                      className="px-3 py-2 font-mono text-[11px] uppercase tracking-wider text-nv-ink-muted whitespace-nowrap"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border/60">
                {bodyRows.map((row, rIdx) => (
                  <tr key={rIdx} className="hover:bg-nv-surface-hover/60">
                    {row.map((cell, cIdx) => (
                      <td
                        key={cIdx}
                        className={`px-3 py-2 ${
                          cIdx === 0
                            ? 'font-medium text-nv-ink'
                            : 'font-mono num text-nv-ink-2'
                        }`}
                      >
                        {renderInline(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
        continue;
      }

      // Bulleted list
      if (line.startsWith('- ') || line.startsWith('* ')) {
        const items: string[] = [];
        while (
          i < lines.length &&
          (lines[i].trim().startsWith('- ') || lines[i].trim().startsWith('* '))
        ) {
          items.push(lines[i].trim().slice(2));
          i++;
        }
        elements.push(
          <ul key={keyIdx++} className="space-y-1.5 my-3 pl-4 list-disc text-xs text-nv-ink-2 leading-relaxed">
            {items.map((item, idx) => (
              <li key={idx}>{renderInline(item)}</li>
            ))}
          </ul>
        );
        continue;
      }

      elements.push(
        <p key={keyIdx++} className="text-xs text-nv-ink-2 leading-relaxed my-2.5">
          {renderInline(line)}
        </p>
      );
      i++;
    }

    return elements;
  }, [markdown]);

  return <div className="space-y-1">{blocks}</div>;
};

export const SocialContentStudioView: React.FC<SocialContentStudioViewProps> = ({
  dataset,
  brandPresets,
  generatedPosts,
  customPdfTemplates,
  scheduledCarousels,
  autopilotQueue,
  stocks,
  userEmail,
  onSignIn,
  onSaveBrandPreset,
  onAddGeneratedPost,
  onUpdateGeneratedPost,
  onDeleteGeneratedPost,
  onSavePdfTemplate,
  onDeletePdfTemplate,
  onSaveAutopilotQueue,
  onRunEditorialAutopilot,
  onUpdateScheduledCarousel,
}) => {
  const [studioTab, setStudioTab] = useState<'queue' | 'channels' | 'autopilot' | 'video' | 'vault' | 'posts' | 'archive'>('queue');
  const [selectedVideoDeckId, setSelectedVideoDeckId] = useState<string | null>(null);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    customPdfTemplates[0]?.id ?? ''
  );
  const [rawPdfBytesMap, setRawPdfBytesMap] = useState<Record<string, Uint8Array>>({});
  const [activePresetId, setActivePresetId] = useState<string>(
    brandPresets[0]?.id ?? 'indus_equity_desk'
  );
  const [selectedStyleId, setSelectedStyleId] = useState<SocialPostStyleId>('bull_vs_bear_poll');
  const [topic, setTopic] = useState<string>(
    'HDFC Bank Valuation Reset: 2.6x P/B vs. CD Ratio Normalization'
  );
  const [selectedTicker, setSelectedTicker] = useState<string>('HDFCBANK');
  const [customAngle, setCustomAngle] = useState<string>('');

  const [activePostId, setActivePostId] = useState<string>(generatedPosts[0]?.id ?? '');
  const [workbenchTab, setWorkbenchTab] = useState<'feed' | 'article'>('feed');
  const [articleViewMode, setArticleViewMode] = useState<'edit' | 'preview'>('preview');
  const [historyFilter, setHistoryFilter] = useState<'ALL' | 'BRAND'>('ALL');

  const [isGenerating, setIsGenerating] = useState(false);
  const [isSavingPreset, setIsSavingPreset] = useState(false);
  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const [studioStatus, setStudioStatus] = useState<{
    type: 'ok' | 'err' | 'auth';
    text: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showMobilePreviewModal, setShowMobilePreviewModal] = useState(false);
  const [showRepurposeModal, setShowRepurposeModal] = useState(false);


  const activePreset = useMemo(
    () => brandPresets.find((p) => p.id === activePresetId) ?? brandPresets[0],
    [brandPresets, activePresetId]
  );

  const activePost = useMemo(
    () => generatedPosts.find((p) => p.id === activePostId) ?? generatedPosts[0] ?? null,
    [generatedPosts, activePostId]
  );

  const [editablePostBody, setEditablePostBody] = useState<string>(
    activePost?.feedPostBody ?? ''
  );
  const [editableHookIndex, setEditableHookIndex] = useState<number>(
    activePost?.selectedHookIndex ?? 0
  );
  const [editableSeoHeadline, setEditableSeoHeadline] = useState<string>(
    activePost?.article.seoHeadline ?? ''
  );
  const [editableArticleBody, setEditableArticleBody] = useState<string>(
    activePost?.article.markdownBody ?? ''
  );
  const [editablePollQuestion, setEditablePollQuestion] = useState<string>(
    activePost?.pollPrompt?.question ?? ''
  );
  const [editablePollOptions, setEditablePollOptions] = useState<
    [string, string, string, string]
  >(
    activePost?.pollPrompt?.options ?? [
      'Margin & EPS beat',
      'Valuation multiple re-rate',
      'FII / MF flow surge',
      'Time correction / caution',
    ]
  );

  useEffect(() => {
    if (!activePost) return;
    setEditablePostBody(activePost.feedPostBody);
    setEditableHookIndex(activePost.selectedHookIndex ?? 0);
    setEditableSeoHeadline(activePost.article.seoHeadline);
    setEditableArticleBody(activePost.article.markdownBody);
    setSelectedStyleId(activePost.styleId);
    if (activePost.pollPrompt) {
      setEditablePollQuestion(activePost.pollPrompt.question);
      setEditablePollOptions(activePost.pollPrompt.options);
    }
  }, [activePost?.id]);

  const visibleHistory = useMemo(() => {
    if (historyFilter === 'BRAND') {
      return generatedPosts.filter((p) => p.brandPresetId === activePresetId);
    }
    return generatedPosts;
  }, [generatedPosts, historyFilter, activePresetId]);

  const foldStatus = useMemo(
    () => computeMobileFoldStatus(editablePostBody, 140),
    [editablePostBody]
  );

  const liveWordCount = useMemo(
    () => countArticleWords(editableArticleBody),
    [editableArticleBody]
  );

  const articleInTargetRange = liveWordCount >= 1200 && liveWordCount <= 2200;
  const activeStyleDef = useMemo(
    () => SOCIAL_STYLES.find((s) => s.id === (activePost?.styleId ?? selectedStyleId)) ?? SOCIAL_STYLES[0],
    [activePost?.styleId, selectedStyleId]
  );

  const copyToClipboard = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      setStudioStatus({ type: 'err', text: 'Clipboard permission denied in browser.' });
    }
  };

  const handleSelectHookVariant = (idx: number) => {
    if (!activePost) return;
    const chosen = activePost.hookVariants[idx];
    if (!chosen) return;
    setEditableHookIndex(idx);
    // Replace first paragraph (opening hook) cleanly while preserving the body below
    const normalized = editablePostBody.replace(/\r\n/g, '\n');
    const firstDoubleBreak = normalized.indexOf('\n\n');
    if (firstDoubleBreak > 0) {
      setEditablePostBody(`${chosen.text}${normalized.slice(firstDoubleBreak)}`);
    } else {
      setEditablePostBody(`${chosen.text}\n\n${normalized}`);
    }
  };

  const [repurposeTab, setRepurposeTab] = useState<'twitter' | 'reels' | 'telegram'>('twitter');

  const twitterThread = useMemo(() => {
    const lines = editablePostBody.split('\n').filter(Boolean);
    const chunks: string[] = [];
    let current = '';
    for (const l of lines) {
      if ((current + '\n' + l).length > 240) {
        if (current) chunks.push(current.trim());
        current = l;
      } else {
        current = current ? current + '\n' + l : l;
      }
    }
    if (current) chunks.push(current.trim());
    return chunks.slice(0, 5);
  }, [editablePostBody]);

  const reelsScript = useMemo(() => {
    return [
      `[0:00 - Hook] ${editablePostBody.slice(0, 120)}...`,
      `[0:15 - Core Catalyst] Breakdown of market fundamentals & equity positioning.`,
      `[0:30 - Quantitative Proof] Margin impact & valuation multiples re-rate.`,
      `[0:45 - CTA] Read the full breakdown in app. Link in bio.`,
    ];
  }, [editablePostBody]);

  const telegramBulletin = useMemo(() => {
    return `🚨 *EQUITY DESK BULLETIN* 🚨\n\n🏛 *Brand:* ${activePreset?.brandName ?? 'Equity Desk'}\n\n${editablePostBody.slice(0, 450)}...\n\n_Read full report in app._`;
  }, [activePreset?.brandName, editablePostBody]);

  const handlePresetSave = async (updated: BrandPreset) => {
    setIsSavingPreset(true);
    try {
      const res = await onSaveBrandPreset(updated);
      return res;
    } finally {
      setIsSavingPreset(false);
    }
  };

  const handleGenerate = async () => {
    setStudioStatus(null);
    if (!topic.trim() && !selectedTicker) {
      setStudioStatus({
        type: 'err',
        text: 'Enter a market topic or bind an NSE 500 ticker before generating.',
      });
      return;
    }

    setIsGenerating(true);
    try {
      const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (idToken) {
        headers.Authorization = `Bearer ${idToken}`;
      }

      const res = await fetch('/api/social/generate', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          brandPresetId: activePresetId,
          brandPreset: activePreset,
          styleId: selectedStyleId,
          topic: topic.trim(),
          ticker: selectedTicker || undefined,
          customAngle: customAngle.trim() || undefined,
        }),
      });

      const payload = await res.json().catch(() => ({}));
      if (res.status === 403) {
        setStudioStatus({
          type: 'auth',
          text: 'Server owner lock active (HTTP 403). Sign in with your verified owner Google account to run live Gemini generation and cloud persistence.',
        });
        return;
      }

      if (!res.ok || !payload.post) {
        throw new Error(payload.error || 'Failed to generate LinkedIn content package.');
      }

      const newPost = payload.post as GeneratedSocialPost;
      await onAddGeneratedPost(newPost);
      setActivePostId(newPost.id);
      setWorkbenchTab('feed');
      setStudioStatus({
        type: 'ok',
        text: `Generated ${newPost.styleLabel} (${newPost.article.wordCount.toLocaleString('en-IN')}-word article + 3 hooks) via ${newPost.modelUsed}.`,
      });
    } catch (err) {
      setStudioStatus({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to generate social content.',
      });
    } finally {
      setIsGenerating(false);
    }
  };

  const handleSaveCurrentDraft = async () => {
    if (!activePost) return;
    setIsSavingDraft(true);
    setStudioStatus(null);
    try {
      const updated: GeneratedSocialPost = {
        ...activePost,
        selectedHookIndex: editableHookIndex,
        feedPostBody: editablePostBody,
        feedPostCharCount: editablePostBody.length,
        pollPrompt:
          activePost.styleId === 'bull_vs_bear_poll' || activePost.pollPrompt
            ? {
                question: editablePollQuestion.trim(),
                options: editablePollOptions,
                durationSuggestion: activePost.pollPrompt?.durationSuggestion ?? '3 days',
              }
            : undefined,
        article: {
          ...activePost.article,
          seoHeadline: editableSeoHeadline.trim().slice(0, 100),
          seoHeadlineChars: Math.min(100, editableSeoHeadline.trim().length),
          markdownBody: editableArticleBody,
          wordCount: liveWordCount,
          readingTimeMin: Math.max(5, Math.round(liveWordCount / 220)),
        },
        updatedAtIso: new Date().toISOString(),
      };
      await onUpdateGeneratedPost(updated);
      setStudioStatus({
        type: 'ok',
        text: userEmail
          ? 'Saved edited LinkedIn Post & Article draft to owner workspace and Firestore.'
          : 'Saved edited draft in local workbench session.',
      });
    } catch (err) {
      setStudioStatus({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to save draft.',
      });
    } finally {
      setIsSavingDraft(false);
    }
  };

  const handleDownloadMarkdown = () => {
    if (!activePost) return;
    const slug = (editableSeoHeadline || activePost.topic)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64);
    const filename = `${slug || 'linkedin-article'}.md`;
    const blob = new Blob([editableArticleBody], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const showPollPanel =
    activePost?.styleId === 'bull_vs_bear_poll' || Boolean(activePost?.pollPrompt);

  const activeTemplateForFineTuner = useMemo(
    () =>
      customPdfTemplates.find((t) => t.id === selectedTemplateId) ??
      customPdfTemplates[0] ??
      null,
    [customPdfTemplates, selectedTemplateId]
  );

  const handleTemplateSaveWithBytes = async (
    tpl: CustomPdfTemplate,
    rawBytes?: Uint8Array
  ): Promise<{ ok: boolean; message?: string }> => {
    if (rawBytes && rawBytes.byteLength > 100) {
      setRawPdfBytesMap((prev) => ({ ...prev, [tpl.id]: rawBytes }));
    }
    setSelectedTemplateId(tpl.id);
    return onSavePdfTemplate(tpl);
  };

  const handleOpenSyncedPostInWorkbench = (post: GeneratedSocialPost) => {
    void onAddGeneratedPost(post);
    setActivePostId(post.id);
    setActivePresetId(post.brandPresetId);
    setStudioTab('posts');
  };

  return (
    <div className="space-y-2">
      {/* 1. Persistent Brand & Channel Identity Bar */}
      <BrandIdentityBar
        presets={brandPresets}
        activePresetId={activePresetId}
        onSelectPreset={setActivePresetId}
        onSavePreset={handlePresetSave}
        isSaving={isSavingPreset}
      />

      {/* Streamlined 4-Tab Admin Studio Switcher */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-1.5 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="studio-tab-queue"
              onClick={() => setStudioTab('queue')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                studioTab === 'queue'
                  ? 'bg-nv-primary text-nv-on-primary font-semibold'
                  : 'text-nv-ink-2 hover:bg-nv-surface-hover'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              Autopilot
            </button>
            <button
              type="button"
              data-testid="studio-tab-channels"
              onClick={() => setStudioTab('channels')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                studioTab === 'channels'
                  ? 'bg-nv-primary text-nv-on-primary font-semibold'
                  : 'text-nv-ink-2 hover:bg-nv-surface-hover'
              }`}
            >
              <Share2 className="w-3.5 h-3.5" />
              Channels
            </button>
            <button
              type="button"
              data-testid="studio-tab-create"
              onClick={() =>
                setStudioTab(
                  studioTab === 'autopilot' || studioTab === 'video' || studioTab === 'vault' || studioTab === 'posts'
                    ? studioTab
                    : 'autopilot'
                )
              }
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                studioTab === 'autopilot' || studioTab === 'video' || studioTab === 'vault' || studioTab === 'posts'
                  ? 'bg-nv-primary text-nv-on-primary font-semibold'
                  : 'text-nv-ink-2 hover:bg-nv-surface-hover'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Create &amp; Voice
            </button>
            <button
              type="button"
              data-testid="studio-tab-archive"
              onClick={() => setStudioTab('archive')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                studioTab === 'archive'
                  ? 'bg-nv-primary text-nv-on-primary font-semibold'
                  : 'text-nv-ink-2 hover:bg-nv-surface-hover'
              }`}
            >
              <Archive className="w-3.5 h-3.5" />
              Brand &amp; Archive
            </button>
          </div>
          <span className="px-2.5 py-1 text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted whitespace-nowrap">
            {BRAND.name} · Admin Studio
          </span>
        </div>

        {(studioTab === 'autopilot' || studioTab === 'video' || studioTab === 'vault' || studioTab === 'posts') && (
          <div className="flex flex-wrap items-center gap-1 pt-1.5 border-t border-nv-border/60">
            {[
              { id: 'autopilot' as const, label: 'Weekly Carousels (Mon–Sat)', icon: Calendar },
              { id: 'video' as const, label: 'Video & Voiceover', icon: Film },
              { id: 'vault' as const, label: `PDF Vault (${customPdfTemplates.length})`, icon: Layers },
              { id: 'posts' as const, label: `8-Style Posts (${generatedPosts.length})`, icon: FileText },
            ].map((p) => {
              const Icon = p.icon;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setStudioTab(p.id)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer border ${
                    studioTab === p.id
                      ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40 font-semibold'
                      : 'bg-nv-canvas text-nv-ink-muted border-transparent hover:text-nv-ink'
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  {p.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* TAB 0: Live Catalyst Autopilot Queue & 5-Platform Pack Publisher */}
      {studioTab === 'queue' && <AutopilotQueuePanel />}

      {/* TAB 0b: Telegram Direct Push + Universal Signed Social Webhook */}
      {studioTab === 'channels' && <SocialChannelsPanel />}

      {/* TAB 1: Weekly Editorial Calendar & Autopilot (Mon-Sat) */}
      {studioTab === 'autopilot' && (
        <EditorialAutopilotBar
          dataset={dataset}
          templates={customPdfTemplates}
          carousels={scheduledCarousels}
          queueOverrides={autopilotQueue}
          brandPresets={brandPresets}
          rawPdfBytesMap={rawPdfBytesMap}
          userEmail={userEmail}
          onSignIn={onSignIn}
          onSaveQueueOverrides={onSaveAutopilotQueue}
          onRunAutopilot={onRunEditorialAutopilot}
          onUpdateCarousel={onUpdateScheduledCarousel}
          onOpenSyncedPostInWorkbench={handleOpenSyncedPostInWorkbench}
          onOpenTemplateInFineTuner={(tplId) => {
            setSelectedTemplateId(tplId);
            setStudioTab('vault');
          }}
          onOpenVideoStudio={(deckId) => {
            setSelectedVideoDeckId(deckId);
            setStudioTab('video');
          }}
        />
      )}

      {/* TAB 1b: 9:16 Video & AI Voiceover Studio */}
      {studioTab === 'video' && (
        <VideoVoiceoverStudioPanel
          dataset={dataset}
          templates={customPdfTemplates}
          carousels={scheduledCarousels}
          rawPdfBytesMap={rawPdfBytesMap}
          initialDeckId={selectedVideoDeckId}
          userEmail={userEmail}
          onSignIn={onSignIn}
        />
      )}

      {/* TAB 1c: Cold Storage & Google Drive Archive Vault */}
      {studioTab === 'archive' && (
        <ArchiveVaultPanel
          dataset={dataset}
          userEmail={userEmail}
          onSignIn={onSignIn}
        />
      )}

      {/* TAB 2: Direct PDF Template Vault + Interactive Slide Slot Fine-Tuner */}
      {studioTab === 'vault' && (
        <div className="space-y-4">
          <PdfTemplateVaultPanel
            templates={customPdfTemplates}
            brandPresets={brandPresets}
            selectedTemplateId={activeTemplateForFineTuner?.id ?? ''}
            onSelectTemplate={setSelectedTemplateId}
            onOpenFineTuner={setSelectedTemplateId}
            onSaveTemplate={handleTemplateSaveWithBytes}
            onDeleteTemplate={onDeletePdfTemplate}
          />

          {activeTemplateForFineTuner && (
            <SlideSlotFineTuner
              template={activeTemplateForFineTuner}
              templates={customPdfTemplates}
              rawPdfBytes={rawPdfBytesMap[activeTemplateForFineTuner.id]}
              dataset={dataset}
              previewTicker={
                autopilotQueue.find((q) => q.dayOfWeek === activeTemplateForFineTuner.dayOfWeek)
                  ?.ticker
              }
              onSelectTemplate={setSelectedTemplateId}
              onSaveTemplate={handleTemplateSaveWithBytes}
            />
          )}
        </div>
      )}

      {/* TAB 3: 8-Style LinkedIn Post & Full Article Workbench */}
      {studioTab === 'posts' && (
        <>
      {/* Status / Owner Auth Banner */}
      {studioStatus && (
        <div
          role="status"
          className={`px-4 py-2.5 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-3 ${
            studioStatus.type === 'ok'
              ? 'bg-nv-positive/10 border-nv-positive/30 text-nv-positive'
              : studioStatus.type === 'auth'
              ? 'bg-nv-accent/10 border-nv-accent/30 text-nv-accent'
              : 'bg-nv-negative/10 border-nv-negative/30 text-nv-negative'
          }`}
        >
          <span className="inline-flex items-center gap-2">
            {studioStatus.type === 'auth' ? (
              <Lock className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{studioStatus.text}</span>
          </span>
          {studioStatus.type === 'auth' && !userEmail && (
            <button
              type="button"
              onClick={onSignIn}
              className="px-3 py-1 rounded bg-nv-primary hover:bg-nv-primary-hover text-nv-on-primary font-semibold text-xs whitespace-nowrap cursor-pointer"
            >
              Sign In as Owner
            </button>
          )}
        </div>
      )}

      {/* 2. Studio Generator Controls + 8-Style Selector */}
      <section className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-nv-ink tracking-tight">
              8-Style LinkedIn Post & Full Article Generator
            </h2>
            <p className="text-[11px] text-nv-ink-muted">
              Dual-format institutional publishing engine: 140-char mobile-fold hooks + 1,200–2,200 word Markdown articles.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {TOPIC_QUICK_PROMPTS.map((q) => (
              <button
                key={q.label}
                type="button"
                onClick={() => {
                  setTopic(q.topic);
                  setSelectedTicker(q.ticker);
                  setSelectedStyleId(q.styleId);
                }}
                className="px-2.5 py-1 rounded bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-[11px] text-nv-ink-2 transition-colors whitespace-nowrap cursor-pointer"
              >
                {q.label}
              </button>
            ))}
          </div>
        </div>

        {/* Topic, Ticker & Angle Inputs */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
          <label className="lg:col-span-5 block space-y-1">
            <span className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted">
              Editorial Topic / Research Thesis
            </span>
            <input
              type="text"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g., HDFC Bank 2.6x P/B reset vs. CD ratio normalization"
              className="w-full h-9 px-3 rounded bg-nv-canvas border border-nv-border text-xs text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
            />
          </label>

          <label className="lg:col-span-2 block space-y-1">
            <span className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted">
              Bind NSE 500 Ticker
            </span>
            <select
              value={selectedTicker}
              onChange={(e) => setSelectedTicker(e.target.value)}
              className="w-full h-9 px-2.5 rounded bg-nv-canvas border border-nv-border text-xs font-mono text-nv-ink focus:outline-none focus:border-nv-accent"
            >
              <option value="">Macro / Market-Wide</option>
              {stocks.map((s) => (
                <option key={s.ticker} value={s.ticker}>
                  {s.ticker} · {s.sector}
                </option>
              ))}
            </select>
          </label>

          <label className="lg:col-span-3 block space-y-1">
            <span className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted">
              Custom Angle / Catalyst (Optional)
            </span>
            <input
              type="text"
              value={customAngle}
              onChange={(e) => setCustomAngle(e.target.value)}
              placeholder="e.g., Focus on AMFI 4M flows & forensic cash conversion"
              className="w-full h-9 px-3 rounded bg-nv-canvas border border-nv-border text-xs text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
            />
          </label>

          <div className="lg:col-span-2 flex items-end">
            <button
              type="button"
              disabled={isGenerating}
              onClick={handleGenerate}
              className="w-full h-9 px-3 rounded-md bg-nv-primary hover:bg-nv-primary-hover disabled:opacity-50 text-nv-on-primary font-semibold text-xs inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {isGenerating ? 'Generating...' : 'Generate Package'}
            </button>
          </div>
        </div>

        {/* 8-Style Selector Grid */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted">
            <span>Select Editorial Style (8 Frameworks)</span>
            <span className="text-nv-ink-2">
              Active Brand: {activePreset?.brandName ?? BRAND.name}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            {SOCIAL_STYLES.map((style) => {
              const isSelected = selectedStyleId === style.id;
              return (
                <button
                  key={style.id}
                  type="button"
                  onClick={() => setSelectedStyleId(style.id)}
                  className={`text-left p-2.5 rounded-md border transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-nv-surface-2 border-nv-accent text-nv-ink'
                      : 'bg-nv-canvas border-nv-border text-nv-ink-2 hover:border-nv-border-strong'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5 mb-1">
                    <span className="text-xs font-semibold truncate">
                      {style.number}. {style.label}
                    </span>
                    <span
                      className={`text-[11px] font-mono px-1.5 py-0.5 rounded shrink-0 ${
                        style.includesPoll
                          ? 'bg-nv-positive/15 text-nv-positive border border-nv-positive/30'
                          : isSelected
                          ? 'bg-nv-accent/15 text-nv-accent border border-nv-accent/30'
                          : 'bg-nv-surface-2 text-nv-ink-muted border border-nv-border'
                      }`}
                    >
                      {style.badge}
                    </span>
                  </div>
                  <p className="text-[11px] text-nv-ink-muted line-clamp-2 leading-snug">
                    {style.description}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* 3. Main Split Workspace: Left Draft Library + Right Editorial Workbench */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Left Rail: Saved & Seeded Drafts */}
        <aside className="xl:col-span-3 bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-nv-border flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-nv-ink">
              Draft Vault ({visibleHistory.length})
            </span>
            <div className="inline-flex rounded bg-nv-canvas border border-nv-border p-0.5 text-[11px] font-mono">
              <button
                type="button"
                onClick={() => setHistoryFilter('ALL')}
                className={`px-2 py-0.5 rounded cursor-pointer ${
                  historyFilter === 'ALL' ? 'bg-nv-surface-2 text-nv-ink' : 'text-nv-ink-muted'
                }`}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setHistoryFilter('BRAND')}
                className={`px-2 py-0.5 rounded cursor-pointer ${
                  historyFilter === 'BRAND' ? 'bg-nv-surface-2 text-nv-ink' : 'text-nv-ink-muted'
                }`}
              >
                Brand
              </button>
            </div>
          </div>

          <div className="divide-y divide-nv-border/70 max-h-[680px] overflow-y-auto">
            {visibleHistory.length === 0 ? (
              <div className="p-4 text-xs text-nv-ink-muted text-center">
                No drafts for this filter yet.
              </div>
            ) : (
              visibleHistory.map((item) => {
                const isSelected = activePost?.id === item.id;
                return (
                  <div
                    key={item.id}
                    onClick={() => setActivePostId(item.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setActivePostId(item.id);
                      }
                    }}
                    className={`p-3 transition-colors cursor-pointer ${
                      isSelected ? 'bg-nv-surface-2' : 'hover:bg-nv-surface-hover/70'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2 mb-1">
                      <span className="text-[11px] font-mono uppercase tracking-wider text-nv-accent truncate">
                        {item.styleLabel}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        {item.ticker && (
                          <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-nv-canvas border border-nv-border text-nv-positive">
                            {item.ticker}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void onDeleteGeneratedPost(item.id);
                          }}
                          aria-label={`Delete ${item.topic}`}
                          className="p-0.5 text-nv-ink-subtle hover:text-nv-negative cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                    <div className="text-xs font-medium text-nv-ink line-clamp-2 mb-1.5">
                      {item.topic}
                    </div>
                    <div className="flex items-center justify-between text-[11px] font-mono text-nv-ink-muted">
                      <span>{item.brandName}</span>
                      <span className="num">{item.article.wordCount.toLocaleString('en-IN')}w</span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Main Workbench */}
        <section className="xl:col-span-9 bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
          {!activePost ? (
            <div className="p-10 text-center text-xs text-nv-ink-muted">
              Select a draft or generate a new LinkedIn Post & Article package above.
            </div>
          ) : (
            <>
              {/* Workbench Tabs & Metadata Header */}
              <div className="px-4 py-3 border-b border-nv-border flex flex-wrap items-center justify-between gap-3 bg-nv-chrome">
                <div
                  role="tablist"
                  aria-label="Editorial Output Formats"
                  className="inline-flex items-center p-0.5 rounded-md bg-nv-canvas border border-nv-border"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={workbenchTab === 'feed'}
                    onClick={() => setWorkbenchTab('feed')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium whitespace-nowrap cursor-pointer ${
                      workbenchTab === 'feed'
                        ? 'bg-nv-surface-2 text-nv-ink border border-nv-border-strong'
                        : 'text-nv-ink-muted hover:text-nv-ink border border-transparent'
                    }`}
                  >
                    <MessageSquare className="w-3.5 h-3.5 text-nv-accent" />
                    <span>LinkedIn Feed Post</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={workbenchTab === 'article'}
                    onClick={() => setWorkbenchTab('article')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium whitespace-nowrap cursor-pointer ${
                      workbenchTab === 'article'
                        ? 'bg-nv-surface-2 text-nv-ink border border-nv-border-strong'
                        : 'text-nv-ink-muted hover:text-nv-ink border border-transparent'
                    }`}
                  >
                    <BookOpen className="w-3.5 h-3.5 text-nv-positive" />
                    <span>Full LinkedIn Article</span>
                    <span className="num text-[11px] font-mono px-1.5 py-0.2 rounded bg-nv-canvas text-nv-ink-2">
                      {liveWordCount.toLocaleString('en-IN')}w
                    </span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-mono text-nv-ink-muted px-2 py-1 rounded bg-nv-canvas border border-nv-border">
                    {activeStyleDef.label}
                  </span>
                  <button
                    type="button"
                    disabled={isSavingDraft}
                    onClick={handleSaveCurrentDraft}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-nv-surface-2 hover:bg-nv-surface-hover border border-nv-border text-xs font-medium text-nv-ink whitespace-nowrap cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5 text-nv-positive" />
                    {isSavingDraft ? 'Saving...' : 'Save Draft'}
                  </button>
                </div>
              </div>

              {/* TAB 1: LINKEDIN FEED POST */}
              {workbenchTab === 'feed' && (
                <div className="p-4 space-y-4">
                  {/* 3 Hook Variants Strip */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted">
                        3 Hook Variants (Click to Swap Opening Line)
                      </span>
                      <span className="text-[11px] font-mono text-nv-ink-subtle">
                        Mobile "…see more" fold threshold: 140 chars
                      </span>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                      {activePost.hookVariants.map((hook, idx) => {
                        const isSelected = editableHookIndex === idx;
                        const fits = hook.text.length <= 140;
                        return (
                          <button
                            key={hook.id}
                            type="button"
                            onClick={() => handleSelectHookVariant(idx)}
                            className={`text-left p-3 rounded-md border transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-nv-surface-2 border-nv-accent'
                                : 'bg-nv-canvas border-nv-border hover:border-nv-border-strong'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 mb-1.5">
                              <span className="text-[11px] font-semibold text-nv-ink truncate">
                                {hook.label}
                              </span>
                              <span
                                className={`num text-[11px] font-mono px-1.5 py-0.5 rounded shrink-0 ${
                                  fits
                                    ? 'bg-nv-positive/15 text-nv-positive'
                                    : 'bg-nv-accent/15 text-nv-accent'
                                }`}
                              >
                                {hook.text.length}/140c
                              </span>
                            </div>
                            <p className="text-xs text-nv-ink-2 leading-snug mb-1.5">
                              {hook.text}
                            </p>
                            <div className="text-[11px] text-nv-ink-subtle truncate">
                              {hook.angle}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Live 140-Char Mobile Fold Indicator */}
                  <div className="p-3 rounded-md bg-nv-canvas border border-nv-border space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted">
                          Live 140-Char Mobile Fold Meter
                        </span>
                        <span
                          className={`text-[11px] font-mono font-semibold px-2 py-0.5 rounded ${
                            foldStatus.withinFold
                              ? 'bg-nv-positive/15 text-nv-positive border border-nv-positive/30'
                              : 'bg-nv-accent/15 text-nv-accent border border-nv-accent/30'
                          }`}
                        >
                          {foldStatus.withinFold
                            ? `CLEAN FOLD · ${foldStatus.charCount} / 140 CHARS`
                            : `OVER FOLD (+${foldStatus.overflowChars} CHARS)`}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-[11px] font-mono text-nv-ink-muted">
                        <span className="num">
                          Total Post: {editablePostBody.length.toLocaleString('en-IN')} chars
                        </span>
                        {activePost.styleId === 'carousel_companion' && (
                          <span
                            className={`num ${
                              editablePostBody.length >= 900 && editablePostBody.length <= 1200
                                ? 'text-nv-positive'
                                : 'text-nv-accent'
                            }`}
                          >
                            Carousel Target: 900–1,200c
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Visual Fold Progress Bar */}
                    <div className="h-1.5 rounded-full bg-nv-surface-2 overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          foldStatus.withinFold ? 'bg-nv-positive' : 'bg-nv-accent'
                        }`}
                        style={{
                          width: `${Math.min(100, Math.round((foldStatus.charCount / 140) * 100))}%`,
                        }}
                      />
                    </div>

                    <div className="text-[11px] text-nv-ink-2 font-mono bg-nv-surface px-2.5 py-1.5 rounded border border-nv-border/70">
                      <span className="text-nv-ink-subtle mr-1.5">Mobile preview:</span>
                      <span>{foldStatus.firstSegment.slice(0, 140)}</span>
                      {foldStatus.overflowChars > 0 && (
                        <span className="text-nv-negative line-through">
                          {foldStatus.firstSegment.slice(140)}
                        </span>
                      )}
                      <span className="text-nv-ink-muted ml-1">…see more</span>
                    </div>
                  </div>

                  {/* Editable Feed Post Textarea */}
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted">
                        LinkedIn Feed Post Editor
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setShowMobilePreviewModal(true)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-xs font-medium text-nv-ink whitespace-nowrap cursor-pointer"
                        >
                          <Smartphone className="w-3.5 h-3.5 text-nv-accent" />
                          Mobile Preview
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowRepurposeModal(true)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border text-xs font-medium text-nv-ink whitespace-nowrap cursor-pointer"
                        >
                          <Share2 className="w-3.5 h-3.5 text-nv-positive" />
                          Repurpose
                        </button>
                        <button
                          type="button"
                          onClick={() => copyToClipboard('feed_post', editablePostBody)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-nv-primary hover:bg-nv-primary-hover text-nv-on-primary font-semibold text-xs whitespace-nowrap cursor-pointer"
                        >
                          {copiedKey === 'feed_post' ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              Copied Post
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              Copy Post
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                    <textarea
                      rows={15}
                      value={editablePostBody}
                      onChange={(e) => setEditablePostBody(e.target.value)}
                      aria-label="LinkedIn Feed Post body"
                      className="w-full p-3.5 rounded-md bg-nv-canvas border border-nv-border text-[13px] text-nv-ink leading-relaxed font-sans focus:outline-none focus:border-nv-accent"
                    />
                  </div>

                  {/* Style 6 Copy-Ready 4-Option LinkedIn Poll Card */}
                  {showPollPanel && (
                    <div className="p-4 rounded-md bg-[#091220] border border-nv-positive/35 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <BarChart2 className="w-4 h-4 text-nv-positive" />
                          <h3 className="text-xs font-semibold text-nv-ink">
                            Style 6 · Copy-Ready 4-Option LinkedIn Poll Prompt
                          </h3>
                          <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-nv-positive/15 text-nv-positive">
                            Max 30 chars / option
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            copyToClipboard(
                              'poll_all',
                              `Poll Question: ${editablePollQuestion}\n1. ${editablePollOptions[0]}\n2. ${editablePollOptions[1]}\n3. ${editablePollOptions[2]}\n4. ${editablePollOptions[3]}`
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-nv-positive/15 hover:bg-nv-positive/25 border border-nv-positive/35 text-nv-positive text-xs font-medium whitespace-nowrap cursor-pointer"
                        >
                          {copiedKey === 'poll_all' ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              Copied Poll
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              Copy Full Poll
                            </>
                          )}
                        </button>
                      </div>

                      <label className="block space-y-1">
                        <span className="text-[11px] font-mono uppercase text-nv-ink-muted">
                          Poll Question ({editablePollQuestion.length}/140 chars)
                        </span>
                        <input
                          type="text"
                          value={editablePollQuestion}
                          onChange={(e) => setEditablePollQuestion(e.target.value)}
                          className="w-full h-9 px-3 rounded bg-nv-canvas border border-nv-border text-xs text-nv-ink focus:outline-none focus:border-nv-positive"
                        />
                      </label>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {editablePollOptions.map((opt, idx) => (
                          <div
                            key={idx}
                            className="flex items-center gap-2 bg-nv-canvas border border-nv-border rounded px-2.5 py-1.5"
                          >
                            <span className="text-[11px] font-mono text-nv-positive shrink-0">
                              OPT {idx + 1}
                            </span>
                            <input
                              type="text"
                              maxLength={30}
                              value={opt}
                              onChange={(e) => {
                                const next = [...editablePollOptions] as [
                                  string,
                                  string,
                                  string,
                                  string,
                                ];
                                next[idx] = e.target.value;
                                setEditablePollOptions(next);
                              }}
                              className="flex-1 bg-transparent text-xs text-nv-ink focus:outline-none min-w-0"
                            />
                            <span className="num text-[11px] font-mono text-nv-ink-subtle shrink-0">
                              {opt.length}/30
                            </span>
                            <button
                              type="button"
                              onClick={() => copyToClipboard(`poll_opt_${idx}`, opt)}
                              title="Copy poll option"
                              className="text-nv-ink-muted hover:text-nv-ink cursor-pointer shrink-0"
                            >
                              {copiedKey === `poll_opt_${idx}` ? (
                                <Check className="w-3.5 h-3.5 text-nv-positive" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: FULL LINKEDIN ARTICLE */}
              {workbenchTab === 'article' && (
                <div className="p-4 space-y-4">
                  {/* SEO Headline + Word Count Bar */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
                    <label className="lg:col-span-7 block space-y-1">
                      <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted">
                        <span>SEO LinkedIn Article Headline</span>
                        <span
                          className={`num ${
                            editableSeoHeadline.length <= 100
                              ? 'text-nv-positive'
                              : 'text-nv-negative'
                          }`}
                        >
                          {editableSeoHeadline.length} / 100 chars
                        </span>
                      </div>
                      <input
                        type="text"
                        maxLength={100}
                        value={editableSeoHeadline}
                        onChange={(e) => setEditableSeoHeadline(e.target.value)}
                        className="w-full h-9 px-3 rounded bg-nv-canvas border border-nv-border text-xs font-semibold text-nv-ink focus:outline-none focus:border-nv-accent"
                      />
                    </label>

                    <div className="lg:col-span-5 flex flex-wrap items-center justify-end gap-2">
                      <span
                        className={`num text-[11px] font-mono px-2.5 py-1.5 rounded border whitespace-nowrap ${
                          articleInTargetRange
                            ? 'bg-nv-positive/10 border-nv-positive/30 text-nv-positive'
                            : 'bg-nv-accent/10 border-nv-accent/30 text-nv-accent'
                        }`}
                      >
                        {liveWordCount.toLocaleString('en-IN')} words · Target 1,200–2,200
                      </span>

                      <div className="inline-flex rounded bg-nv-canvas border border-nv-border p-0.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setArticleViewMode('preview')}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded cursor-pointer ${
                            articleViewMode === 'preview'
                              ? 'bg-nv-surface-2 text-nv-ink'
                              : 'text-nv-ink-muted'
                          }`}
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Preview
                        </button>
                        <button
                          type="button"
                          onClick={() => setArticleViewMode('edit')}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded cursor-pointer ${
                            articleViewMode === 'edit'
                              ? 'bg-nv-surface-2 text-nv-ink'
                              : 'text-nv-ink-muted'
                          }`}
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Markdown
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Export Action Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded bg-nv-canvas border border-nv-border">
                    <div className="flex items-center gap-2 text-[11px] text-nv-ink-muted">
                      <FileText className="w-3.5 h-3.5 text-nv-accent" />
                      <span>
                        Includes H2 subheadings, Markdown valuation/metric table, bulleted takeaways & SEBI disclaimer.
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          copyToClipboard(
                            'article_md',
                            `${editableSeoHeadline}\n\n${editableArticleBody}`
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-nv-primary hover:bg-nv-primary-hover text-nv-on-primary font-semibold text-xs whitespace-nowrap cursor-pointer"
                      >
                        {copiedKey === 'article_md' ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            Copied Article
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            Copy Formatted Article
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadMarkdown}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-nv-surface-2 hover:bg-nv-surface-hover border border-nv-border text-xs font-medium text-nv-ink whitespace-nowrap cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5 text-nv-positive" />
                        Download Article (.md)
                      </button>
                    </div>
                  </div>

                  {/* Markdown Editor OR Institutional Rendered Preview */}
                  {articleViewMode === 'edit' ? (
                    <textarea
                      rows={22}
                      value={editableArticleBody}
                      onChange={(e) => setEditableArticleBody(e.target.value)}
                      aria-label="Full LinkedIn Article Markdown editor"
                      className="w-full p-4 rounded-md bg-nv-canvas border border-nv-border text-xs font-mono text-nv-ink leading-relaxed focus:outline-none focus:border-nv-accent"
                    />
                  ) : (
                    <div className="p-5 rounded-md bg-nv-canvas border border-nv-border max-h-[620px] overflow-y-auto">
                      <SafeMarkdownPreview markdown={editableArticleBody} />
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </section>
      </div>
        </>
      )}

      {/* Mobile Feed Preview Modal */}
      {showMobilePreviewModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#121620] border border-nv-border rounded-2xl w-full max-w-sm overflow-hidden shadow-2xl space-y-4 p-4 text-nv-ink">
            <div className="flex items-center justify-between border-b border-nv-border pb-3">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-nv-accent" />
                <h3 className="text-sm font-bold">LinkedIn Mobile Viewport Simulation</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowMobilePreviewModal(false)}
                className="text-xs text-nv-ink-muted hover:text-nv-ink cursor-pointer"
              >
                Close
              </button>
            </div>

            {/* iPhone Frame Simulator */}
            <div className="bg-[#0D111A] border-4 border-neutral-700 rounded-3xl p-3.5 space-y-3 font-sans shadow-inner max-h-[480px] overflow-y-auto">
              <div className="flex items-center justify-between text-[10px] text-nv-ink-muted border-b border-nv-border/60 pb-2">
                <span className="font-bold text-nv-ink">LinkedIn Feed</span>
                <span className="font-mono">9:41 AM</span>
              </div>
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-nv-accent/20 border border-nv-accent/40 flex items-center justify-center text-xs font-bold text-nv-accent">
                  {(activePreset?.brandName ?? 'ID').slice(0, 2).toUpperCase()}
                </div>
                <div>
                  <div className="text-xs font-bold text-nv-ink">{activePreset?.brandName ?? BRAND.name}</div>
                  <div className="text-[10px] text-nv-ink-muted">Published 2h ago · 🌐</div>
                </div>
              </div>
              <div className="text-xs text-nv-ink leading-relaxed whitespace-pre-wrap bg-nv-surface p-3 rounded-xl border border-nv-border">
                {editablePostBody}
              </div>
              <div className="flex items-center justify-around text-[11px] text-nv-ink-muted border-t border-nv-border/60 pt-2 font-mono">
                <span>👍 Like</span>
                <span>💬 Comment</span>
                <span>🔄 Repost</span>
                <span>↗ Send</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                void copyToClipboard('feed_post_mobile', editablePostBody);
                setShowMobilePreviewModal(false);
              }}
              className="w-full py-2 bg-nv-primary text-nv-on-primary font-semibold rounded-lg text-xs cursor-pointer"
            >
              Copy Post & Close
            </button>
          </div>
        </div>
      )}

      {/* Multi-Platform Repurposing Modal */}
      {showRepurposeModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-nv-surface border border-nv-border rounded-2xl w-full max-w-xl overflow-hidden shadow-2xl space-y-4 p-5 text-nv-ink">
            <div className="flex items-center justify-between border-b border-nv-border pb-3">
              <div className="flex items-center gap-2">
                <Share2 className="w-4 h-4 text-nv-positive" />
                <h3 className="text-sm font-bold">Multi-Platform Content Repurposer</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowRepurposeModal(false)}
                className="text-xs text-nv-ink-muted hover:text-nv-ink cursor-pointer"
              >
                Close
              </button>
            </div>

            {/* Repurpose Tabs */}
            <div className="flex items-center gap-1 bg-nv-canvas p-1 rounded-lg border border-nv-border text-xs">
              <button
                type="button"
                onClick={() => setRepurposeTab('twitter')}
                className={`flex-1 py-1.5 rounded font-medium cursor-pointer ${repurposeTab === 'twitter' ? 'bg-nv-surface-2 text-nv-ink font-semibold' : 'text-nv-ink-muted'}`}
              >
                Twitter / X Thread ({twitterThread.length} tweets)
              </button>
              <button
                type="button"
                onClick={() => setRepurposeTab('reels')}
                className={`flex-1 py-1.5 rounded font-medium cursor-pointer ${repurposeTab === 'reels' ? 'bg-nv-surface-2 text-nv-ink font-semibold' : 'text-nv-ink-muted'}`}
              >
                Reels / Shorts Script
              </button>
              <button
                type="button"
                onClick={() => setRepurposeTab('telegram')}
                className={`flex-1 py-1.5 rounded font-medium cursor-pointer ${repurposeTab === 'telegram' ? 'bg-nv-surface-2 text-nv-ink font-semibold' : 'text-nv-ink-muted'}`}
              >
                Telegram Bulletin
              </button>
            </div>

            <div className="bg-nv-canvas border border-nv-border rounded-xl p-4 max-h-[360px] overflow-y-auto space-y-3 text-xs">
              {repurposeTab === 'twitter' && (
                <div className="space-y-3">
                  {twitterThread.map((t, idx) => (
                    <div key={idx} className="bg-nv-surface border border-nv-border p-3 rounded-lg space-y-1.5">
                      <div className="flex items-center justify-between text-[10px] font-mono text-nv-ink-muted">
                        <span>Tweet {idx + 1} / {twitterThread.length}</span>
                        <span>{t.length} / 280c</span>
                      </div>
                      <p className="text-nv-ink whitespace-pre-wrap">{t}</p>
                    </div>
                  ))}
                </div>
              )}

              {repurposeTab === 'reels' && (
                <div className="space-y-2.5 font-mono">
                  {reelsScript.map((s, idx) => (
                    <div key={idx} className="bg-nv-surface border border-nv-border p-2.5 rounded-lg text-[11px] text-nv-ink">
                      {s}
                    </div>
                  ))}
                </div>
              )}

              {repurposeTab === 'telegram' && (
                <div className="bg-nv-surface border border-nv-border p-3 rounded-lg whitespace-pre-wrap font-mono text-[11px] text-nv-ink">
                  {telegramBulletin}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  const content =
                    repurposeTab === 'twitter'
                      ? twitterThread.join('\n\n---\n\n')
                      : repurposeTab === 'reels'
                      ? reelsScript.join('\n')
                      : telegramBulletin;
                  void copyToClipboard(`repurpose_${repurposeTab}`, content);
                }}
                className="px-4 py-2 bg-nv-primary text-nv-on-primary font-semibold rounded-lg text-xs cursor-pointer inline-flex items-center gap-1.5"
              >
                <Copy className="w-3.5 h-3.5" />
                Copy Repurposed Content
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
