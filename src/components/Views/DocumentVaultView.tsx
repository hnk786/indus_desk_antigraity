import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  ChevronDown,
  ChevronUp,
  FileText,
  FolderOpen,
  Plus,
  Search,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { CompanyDocType, CompanyDocument } from '../../types/market';
import { AddFilingModal } from '../Documents/AddFilingModal';
import { FilingQaPanel } from '../Documents/FilingQaPanel';

interface DocumentVaultViewProps {
  documents: CompanyDocument[];
  onAddDocument: (doc: CompanyDocument) => void;
  onInspectStock: (ticker: string) => void;
  coveredTickers: Set<string>;
}

const DOC_TYPE_FILTERS: Array<'ALL' | CompanyDocType> = [
  'ALL',
  'Concall Transcript',
  'Investor Presentation',
  'Annual Report',
  'Credit Rating',
  'Exchange Filing',
];

function docTypeBadgeStyle(docType: CompanyDocType): string {
  switch (docType) {
    case 'Concall Transcript':
      return 'bg-nv-accent/15 text-nv-accent border-nv-accent/35';
    case 'Investor Presentation':
      return 'bg-sky-500/15 text-nv-info border-sky-500/35';
    case 'Credit Rating':
      return 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/35';
    case 'Annual Report':
      return 'bg-nv-positive/15 text-nv-positive border-nv-positive/35';
    default:
      return 'bg-nv-surface-2 text-nv-ink-2 border-nv-border-strong/50';
  }
}

export const DocumentVaultView: React.FC<DocumentVaultViewProps> = ({
  documents,
  onAddDocument,
  onInspectStock,
  coveredTickers,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [tickerFilter, setTickerFilter] = useState<string>('ALL');
  const [docTypeFilter, setDocTypeFilter] = useState<'ALL' | CompanyDocType>('ALL');
  const [selectedDocId, setSelectedDocId] = useState<string>(documents[0]?.id ?? '');
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [showVaultAnalytics, setShowVaultAnalytics] = useState(true);

  const uniqueTickers = useMemo(
    () => Array.from(new Set(documents.map((d) => d.ticker))).sort(),
    [documents]
  );

  const filteredDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return documents.filter((d) => {
      if (tickerFilter !== 'ALL' && d.ticker !== tickerFilter) return false;
      if (docTypeFilter !== 'ALL' && d.docType !== docTypeFilter) return false;
      if (
        q &&
        !d.ticker.toLowerCase().includes(q) &&
        !d.companyName.toLowerCase().includes(q) &&
        !d.title.toLowerCase().includes(q) &&
        !d.fiscalQuarter.toLowerCase().includes(q) &&
        !d.extractedText.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [documents, searchQuery, tickerFilter, docTypeFilter]);

  const activeDoc = useMemo(() => {
    const exact = filteredDocs.find((d) => d.id === selectedDocId);
    return exact ?? filteredDocs[0] ?? documents[0] ?? null;
  }, [filteredDocs, selectedDocId, documents]);

  const activeTickerDocs = useMemo(
    () => (activeDoc ? documents.filter((d) => d.ticker === activeDoc.ticker) : []),
    [documents, activeDoc]
  );

  const multiQuarterCompanies = useMemo(() => {
    const byTicker = new Map<string, Set<string>>();
    for (const d of documents) {
      const set = byTicker.get(d.ticker) ?? new Set<string>();
      set.add(d.fiscalQuarter);
      byTicker.set(d.ticker, set);
    }
    return Array.from(byTicker.values()).filter((s) => s.size >= 2).length;
  }, [documents]);

  const docTypeBreakdown = useMemo(() => {
    const types: CompanyDocType[] = [
      'Concall Transcript',
      'Investor Presentation',
      'Annual Report',
      'Credit Rating',
      'Exchange Filing',
    ];
    const colorMap: Record<CompanyDocType, string> = {
      'Concall Transcript': '#F59E0B',
      'Investor Presentation': '#38BDF8',
      'Annual Report': '#10B981',
      'Credit Rating': '#A78BFA',
      'Exchange Filing': '#94A3B8',
    };
    const shortMap: Record<CompanyDocType, string> = {
      'Concall Transcript': 'Concall',
      'Investor Presentation': 'Investor Deck',
      'Annual Report': 'Annual Rep.',
      'Credit Rating': 'Credit Rating',
      'Exchange Filing': 'Exch. Filing',
    };
    return types.map((dt) => {
      const matches = filteredDocs.filter((d) => d.docType === dt);
      const totalWords = matches.reduce((s, d) => s + (d.wordCount || 0), 0);
      return {
        docType: dt,
        shortLabel: shortMap[dt],
        count: matches.length,
        kWords: Number((totalWords / 1000).toFixed(1)),
        color: colorMap[dt],
      };
    });
  }, [filteredDocs]);

  const topIndexedTickers = useMemo(() => {
    const map = new Map<string, { ticker: string; companyName: string; docCount: number; totalWords: number }>();
    for (const d of documents) {
      const prev = map.get(d.ticker) ?? {
        ticker: d.ticker,
        companyName: d.companyName,
        docCount: 0,
        totalWords: 0,
      };
      prev.docCount += 1;
      prev.totalWords += d.wordCount || 0;
      map.set(d.ticker, prev);
    }
    return Array.from(map.values())
      .map((item) => ({
        ...item,
        kWords: Number((item.totalWords / 1000).toFixed(1)),
      }))
      .sort((a, b) => b.totalWords - a.totalWords)
      .slice(0, 8);
  }, [documents]);

  const handleDocumentAdded = (doc: CompanyDocument) => {
    onAddDocument(doc);
    setSelectedDocId(doc.id);
    setTickerFilter('ALL');
    setDocTypeFilter('ALL');
  };

  return (
    <div className="space-y-3.5" data-testid="document-vault-view">
      {/* Top Institutional KPI & Ingestion Bar */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-nv-ink-muted">Archived Filings</div>
          <div className="num text-base font-bold text-nv-ink mt-0.5">{documents.length}</div>
        </div>
        <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-nv-ink-muted">Companies Indexed</div>
          <div className="num text-base font-bold text-nv-accent mt-0.5">{uniqueTickers.length}</div>
        </div>
        <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-nv-ink-muted">Concall Transcripts</div>
          <div className="num text-base font-bold text-nv-positive mt-0.5">
            {documents.filter((d) => d.docType === 'Concall Transcript').length}
          </div>
        </div>
        <div className="bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5">
          <div className="text-[11px] text-nv-ink-muted">QoQ Diff Ready</div>
          <div className="num text-base font-bold text-nv-info mt-0.5">
            {multiQuarterCompanies} Cos
          </div>
        </div>
        <div className="col-span-2 lg:col-span-1 bg-nv-surface border border-nv-border rounded-lg px-3.5 py-2.5 flex items-center justify-center">
          <button
            type="button"
            onClick={() => setAddModalOpen(true)}
            data-testid="open-add-filing-btn"
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-nv-on-primary bg-nv-primary hover:bg-nv-primary-hover rounded-md cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Filing / Transcript
          </button>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-3 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 flex-1 min-w-[240px]">
          <div className="relative flex-1 max-w-[340px]">
            <Search className="w-3.5 h-3.5 text-nv-ink-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search ticker, quarter, analyst, capex, USFDA..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-nv-canvas border border-nv-border rounded-md text-nv-ink placeholder:text-nv-ink-subtle focus:outline-none focus:border-nv-accent"
            />
          </div>

          <select
            value={tickerFilter}
            onChange={(e) => setTickerFilter(e.target.value)}
            aria-label="Filter filings by ticker"
            className="px-2.5 py-1.5 text-xs font-mono bg-nv-canvas border border-nv-border rounded-md text-nv-ink focus:outline-none focus:border-nv-accent"
          >
            <option value="ALL">All Tickers ({uniqueTickers.length})</option>
            {uniqueTickers.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {DOC_TYPE_FILTERS.map((dt) => (
            <button
              key={dt}
              type="button"
              onClick={() => setDocTypeFilter(dt)}
              className={`px-2.5 py-1 text-[11px] font-medium rounded border cursor-pointer whitespace-nowrap ${
                docTypeFilter === dt
                  ? 'bg-nv-surface-2 text-nv-ink border-nv-border-strong'
                  : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border-nv-border'
              }`}
            >
              {dt === 'ALL' ? 'All Types' : dt}
            </button>
          ))}
        </div>
      </div>

      {/* Collapsible Vault Coverage & Word-Volume Analytics Strip */}
      {documents.length > 0 && (
        <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
          <div className="px-3.5 py-2 bg-nv-chrome border-b border-nv-border flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-3.5 h-3.5 text-nv-accent" />
              <h2 className="text-xs font-semibold text-nv-ink font-display">
                Vault Coverage &amp; Filing Depth Analytics
              </h2>
              <span className="text-[11px] text-nv-ink-subtle hidden sm:inline">
                Click any document type or ticker bar to filter repository
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowVaultAnalytics((v) => !v)}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-nv-ink-muted hover:text-nv-ink bg-nv-canvas border border-nv-border rounded cursor-pointer"
            >
              {showVaultAnalytics ? (
                <>
                  <ChevronUp className="w-3 h-3" /> Hide Visuals
                </>
              ) : (
                <>
                  <ChevronDown className="w-3 h-3" /> Show Visuals
                </>
              )}
            </button>
          </div>

          {showVaultAnalytics && (
            <div className="p-3.5 grid grid-cols-1 xl:grid-cols-12 gap-3.5">
              {/* Left 5 Cols: Filings by Document Type */}
              <div className="xl:col-span-5 bg-nv-canvas border border-nv-border rounded-md p-3">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-medium text-nv-ink-2">
                    Filtered Filings by Category
                  </span>
                  <span className="num text-[11px] text-nv-ink-subtle">
                    {filteredDocs.length} matched
                  </span>
                </div>
                <div className="h-[175px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={docTypeBreakdown}
                      layout="vertical"
                      margin={{ top: 4, right: 14, left: 4, bottom: 2 }}
                    >
                      <CartesianGrid stroke="var(--nv-chart-grid)" strokeDasharray="3 3" horizontal={false} />
                      <XAxis
                        type="number"
                        allowDecimals={false}
                        tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                        axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                      />
                      <YAxis
                        type="category"
                        dataKey="shortLabel"
                        width={84}
                        tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: 'var(--nv-chart-tooltip-bg)',
                          borderColor: 'var(--nv-chart-tooltip-border)',
                          borderRadius: 6,
                          fontSize: 11,
                          fontFamily: 'JetBrains Mono, monospace',
                        }}
                        formatter={(val: unknown, _name: unknown, entry: { payload?: (typeof docTypeBreakdown)[number] }) => {
                          const p = entry?.payload;
                          return [
                            `${val} filings (${p?.kWords ?? 0}k words)`,
                            p?.docType ?? 'Category',
                          ];
                        }}
                      />
                      <Bar
                        dataKey="count"
                        radius={[0, 3, 3, 0]}
                        maxBarSize={18}
                        isAnimationActive={false}
                        onClick={(data) => {
                          const p = data as unknown as { docType?: CompanyDocType };
                          if (p?.docType) {
                            setDocTypeFilter((prev) => (prev === p.docType ? 'ALL' : p.docType!));
                          }
                        }}
                        className="cursor-pointer"
                      >
                        {docTypeBreakdown.map((item) => (
                          <Cell
                            key={item.docType}
                            fill={item.color}
                            fillOpacity={docTypeFilter === 'ALL' || docTypeFilter === item.docType ? 0.92 : 0.3}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Right 7 Cols: Top Indexed Tickers by Filing Word Depth */}
              <div className="xl:col-span-7 bg-nv-canvas border border-nv-border rounded-md p-3">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-medium text-nv-ink-2">
                    Top Indexed Equities by Corpus Depth (k words)
                  </span>
                  <span className="num text-[11px] text-nv-ink-subtle">
                    Top {topIndexedTickers.length} companies
                  </span>
                </div>
                <div className="h-[175px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={topIndexedTickers}
                      margin={{ top: 6, right: 12, left: -10, bottom: 4 }}
                    >
                      <CartesianGrid stroke="var(--nv-chart-grid)" strokeDasharray="3 3" vertical={false} />
                      <XAxis
                        dataKey="ticker"
                        tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                        axisLine={{ stroke: 'var(--nv-chart-grid)' }}
                        tickLine={false}
                        interval={0}
                      />
                      <YAxis
                        tick={{ fill: 'var(--nv-chart-axis)', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }}
                        tickFormatter={(v) => `${v}k`}
                        axisLine={false}
                        tickLine={false}
                        width={40}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: 'var(--nv-chart-tooltip-bg)',
                          borderColor: 'var(--nv-chart-tooltip-border)',
                          borderRadius: 6,
                          fontSize: 11,
                          fontFamily: 'JetBrains Mono, monospace',
                        }}
                        formatter={(val: unknown, _name: unknown, entry: { payload?: (typeof topIndexedTickers)[number] }) => {
                          const p = entry?.payload;
                          return [
                            `${val}k words · ${p?.docCount ?? 0} filings`,
                            p ? `${p.ticker} (${p.companyName})` : 'Corpus',
                          ];
                        }}
                      />
                      <Bar
                        dataKey="kWords"
                        radius={[3, 3, 0, 0]}
                        maxBarSize={28}
                        isAnimationActive={false}
                        onClick={(data) => {
                          const p = data as unknown as { ticker?: string };
                          if (p?.ticker) {
                            setTickerFilter((prev) => (prev === p.ticker ? 'ALL' : p.ticker!));
                          }
                        }}
                        className="cursor-pointer"
                      >
                        {topIndexedTickers.map((item) => (
                          <Cell
                            key={item.ticker}
                            fill={tickerFilter === item.ticker ? '#F59E0B' : '#38BDF8'}
                            fillOpacity={tickerFilter === 'ALL' || tickerFilter === item.ticker ? 0.9 : 0.35}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Split-Pane Workspace: Left Document List | Right Filing Viewer + Ask the Filings */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-start">
        {/* LEFT PANE: Filtered Repository List */}
        <div
          className="xl:col-span-4 bg-nv-surface border border-nv-border rounded-lg overflow-hidden"
          data-testid="vault-doc-list"
        >
          <div className="px-3.5 py-2.5 bg-nv-chrome border-b border-nv-border flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-nv-ink">
              <FolderOpen className="w-3.5 h-3.5 text-nv-accent" />
              Company Filings Repository
            </span>
            <span className="num text-[11px] text-nv-ink-muted">{filteredDocs.length} docs</span>
          </div>

          <div className="divide-y divide-nv-border/60 max-h-[760px] overflow-y-auto">
            {filteredDocs.length === 0 ? (
              <div className="p-6 text-center text-xs text-nv-ink-subtle">
                No archived filings match your current search or filter.
              </div>
            ) : (
              filteredDocs.map((doc) => {
                const isActive = activeDoc?.id === doc.id;
                return (
                  <button
                    key={doc.id}
                    type="button"
                    data-testid={`vault-doc-${doc.id}`}
                    onClick={() => setSelectedDocId(doc.id)}
                    className={`w-full text-left p-3 transition-colors cursor-pointer space-y-1.5 ${
                      isActive ? 'bg-nv-surface-2/90' : 'hover:bg-nv-surface-hover/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="num text-[11px] font-bold px-1.5 py-0.5 rounded bg-nv-canvas text-nv-ink border border-nv-border-strong">
                          {doc.ticker}
                        </span>
                        <span
                          className={`text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded border ${docTypeBadgeStyle(
                            doc.docType
                          )}`}
                        >
                          {doc.docType}
                        </span>
                        <span className="num text-[11px] font-mono px-1.5 py-0.5 rounded bg-nv-canvas text-nv-ink-2 border border-nv-border">
                          {doc.fiscalQuarter}
                        </span>
                      </div>
                      <span className="num text-[11px] text-nv-ink-subtle whitespace-nowrap">
                        {doc.wordCount.toLocaleString('en-IN')}w
                      </span>
                    </div>

                    <div className="text-xs font-medium text-nv-ink leading-snug line-clamp-2">
                      {doc.title}
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-nv-ink-subtle">
                      <span className="truncate">{doc.companyName}</span>
                      <span className="num shrink-0">{doc.filingDate}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* RIGHT PANE: Ask the Filings Q&A Panel + Formatted Filing Viewer */}
        <div className="xl:col-span-8 space-y-3.5 min-w-0">
          {activeDoc ? (
            <>
              {/* Grounded Q&A Panel */}
              <FilingQaPanel
                key={activeDoc.ticker}
                ticker={activeDoc.ticker}
                documents={activeTickerDocs}
                activeDocId={activeDoc.id}
                onOpenAddModal={() => setAddModalOpen(true)}
              />

              {/* Formatted Corporate Filing Viewer */}
              <div
                className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden"
                data-testid="vault-filing-viewer"
              >
                <div className="px-4 py-3 bg-nv-chrome border-b border-nv-border flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <FileText className="w-4 h-4 text-nv-accent shrink-0" />
                      {coveredTickers.has(activeDoc.ticker) ? (
                        <button
                          type="button"
                          onClick={() => onInspectStock(activeDoc.ticker)}
                          className="num text-xs font-bold px-2 py-0.5 rounded bg-nv-surface-2 hover:bg-nv-surface-hover text-nv-accent border border-nv-border-strong cursor-pointer"
                        >
                          {activeDoc.ticker} ↗
                        </button>
                      ) : (
                        <span className="num text-xs font-bold px-2 py-0.5 rounded bg-nv-surface-2 text-nv-ink border border-nv-border-strong">
                          {activeDoc.ticker}
                        </span>
                      )}
                      <span
                        className={`text-[11px] font-mono font-semibold px-2 py-0.5 rounded border ${docTypeBadgeStyle(
                          activeDoc.docType
                        )}`}
                      >
                        {activeDoc.docType}
                      </span>
                      <span className="num text-[11px] font-mono text-nv-ink-2">
                        {activeDoc.fiscalQuarter}
                      </span>
                      <span className="num text-[11px] text-nv-ink-subtle">
                        {activeDoc.filingDate} · {activeDoc.sourceExchange ?? 'NSE'} ·{' '}
                        {activeDoc.wordCount.toLocaleString('en-IN')} words
                      </span>
                    </div>
                    <h2 className="text-sm font-semibold text-nv-ink font-display">
                      {activeDoc.title}
                    </h2>
                  </div>

                  {activeTickerDocs.length > 1 && (
                    <div className="flex items-center gap-1 flex-wrap">
                      {activeTickerDocs.map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => setSelectedDocId(d.id)}
                          className={`num px-2 py-1 text-[11px] font-mono rounded border cursor-pointer whitespace-nowrap ${
                            d.id === activeDoc.id
                              ? 'bg-nv-accent/15 text-nv-accent border-nv-accent/40'
                              : 'bg-nv-canvas text-nv-ink-muted hover:text-nv-ink border-nv-border'
                          }`}
                        >
                          {d.fiscalQuarter} {d.docType.split(' ')[0]}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="p-4 max-h-[440px] overflow-y-auto bg-nv-canvas space-y-2.5">
                  {activeDoc.extractedText.split('\n').map((line, i) => {
                    const trimmed = line.trim();
                    if (!trimmed) return <div key={i} className="h-1" />;
                    const isSectionHeader =
                      /^(MANAGEMENT PREPARED REMARKS|ANALYST Q&A SESSION|KEY DISCLOSED RISKS|KEY RATING DRIVERS|Slide \d|\d+\.\s+[A-Z ]{4,})/.test(
                        trimmed
                      );
                    const isQuestionLine = /^Q\d+\s*[—–-]/.test(trimmed);

                    if (isSectionHeader) {
                      return (
                        <div
                          key={i}
                          className="pt-2 pb-1 text-[11px] font-mono font-bold uppercase tracking-wider text-nv-accent border-b border-nv-border"
                        >
                          {trimmed}
                        </div>
                      );
                    }
                    if (isQuestionLine) {
                      return (
                        <p
                          key={i}
                          className="text-xs font-semibold text-nv-info bg-nv-surface border border-nv-border rounded px-3 py-2 leading-relaxed"
                        >
                          {trimmed}
                        </p>
                      );
                    }
                    return (
                      <p key={i} className="text-xs text-nv-ink-2 leading-relaxed font-sans">
                        {trimmed}
                      </p>
                    );
                  })}
                </div>
              </div>
            </>
          ) : (
            <div className="bg-nv-surface border border-nv-border rounded-lg p-8 text-center text-xs text-nv-ink-muted">
              Select a document on the left or click &ldquo;Add Filing / Transcript&rdquo; to begin.
            </div>
          )}
        </div>
      </div>

      <AddFilingModal
        open={addModalOpen}
        defaultTicker={activeDoc?.ticker}
        onClose={() => setAddModalOpen(false)}
        onDocumentAdded={handleDocumentAdded}
      />
    </div>
  );
};
