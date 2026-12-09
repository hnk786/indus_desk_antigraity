import type { CompanyDocType, KmpInsiderTrade, Reg30Disclosure } from "../types/market.ts";

const KNOWN_TICKER_PATTERNS: Array<{ ticker: string; companyName: string; aliases: RegExp }> = [
  { ticker: 'HINDZINC', companyName: 'Hindustan Zinc Ltd', aliases: /\b(HINDZINC|Hindustan\s+Zinc)\b/i },
  { ticker: 'TCS', companyName: 'Tata Consultancy Services', aliases: /\b(TCS|Tata\s+Consultancy\s+Services)\b/i },
  { ticker: 'HDFCBANK', companyName: 'HDFC Bank Ltd', aliases: /\b(HDFCBANK|HDFC\s+Bank)\b/i },
  { ticker: 'ICICIBANK', companyName: 'ICICI Bank Ltd', aliases: /\b(ICICIBANK|ICICI\s+Bank)\b/i },
  { ticker: 'BAJFINANCE', companyName: 'Bajaj Finance Ltd', aliases: /\b(BAJFINANCE|Bajaj\s+Finance)\b/i },
  { ticker: 'BAJAJFINSV', companyName: 'Bajaj Finserv Ltd', aliases: /\b(BAJAJFINSV|Bajaj\s+Finserv)\b/i },
  { ticker: 'SBIN', companyName: 'State Bank of India', aliases: /\b(SBIN|State\s+Bank\s+of\s+India)\b/i },
  { ticker: 'RELIANCE', companyName: 'Reliance Industries Ltd', aliases: /\b(RELIANCE|Reliance\s+Industries|Jio\s+Financial|Reliance\s+Retail)\b/i },
  { ticker: 'MARUTI', companyName: 'Maruti Suzuki India Ltd', aliases: /\b(MARUTI|Maruti\s+Suzuki)\b/i },
  { ticker: 'TATAMOTORS', companyName: 'Tata Motors Ltd', aliases: /\b(TATAMOTORS|Tata\s+Motors|JLR)\b/i },
  { ticker: 'M&M', companyName: 'Mahindra & Mahindra Ltd', aliases: /\b(M&M|Mahindra\s*&\s*Mahindra|Mahindra\s+Auto)\b/i },
  { ticker: 'BAJAJ-AUTO', companyName: 'Bajaj Auto Ltd', aliases: /\b(BAJAJ-AUTO|Bajaj\s+Auto)\b/i },
  { ticker: 'SUNPHARMA', companyName: 'Sun Pharmaceutical Inds', aliases: /\b(SUNPHARMA|Sun\s+Pharma(?:ceutical)?)\b/i },
  { ticker: 'CIPLA', companyName: 'Cipla Ltd', aliases: /\b(CIPLA)\b/i },
  { ticker: 'DRREDDY', companyName: "Dr. Reddy's Laboratories", aliases: /\b(DRREDDY|Dr\.?\s*Reddy'?s)\b/i },
  { ticker: 'INFY', companyName: 'Infosys Ltd', aliases: /\b(INFY|Infosys)\b/i },
  { ticker: 'HCLTECH', companyName: 'HCL Technologies Ltd', aliases: /\b(HCLTECH|HCL\s+Tech(?:nologies)?)\b/i },
  { ticker: 'PERSISTENT', companyName: 'Persistent Systems Ltd', aliases: /\b(PERSISTENT|Persistent\s+Systems)\b/i },
  { ticker: 'HINDALCO', companyName: 'Hindalco Industries Ltd', aliases: /\b(HINDALCO|Hindalco|Novelis)\b/i },
  { ticker: 'NATIONALUM', companyName: 'National Aluminium Co', aliases: /\b(NATIONALUM|NALCO|National\s+Aluminium)\b/i },
  { ticker: 'VEDL', companyName: 'Vedanta Ltd', aliases: /\b(VEDL|Vedanta\s+Ltd|Vedanta\s+Limited)\b/i },
  { ticker: 'ITC', companyName: 'ITC Ltd', aliases: /\b(ITC\s+Ltd|ITC\s+Limited|ITC\s+Hotels)\b/i },
  { ticker: 'HINDUNILVR', companyName: 'Hindustan Unilever Ltd', aliases: /\b(HINDUNILVR|Hindustan\s+Unilever|HUL)\b/i },
  { ticker: 'NESTLEIND', companyName: 'Nestle India Ltd', aliases: /\b(NESTLEIND|Nestle\s+India)\b/i },
  { ticker: 'TRENT', companyName: 'Trent Ltd', aliases: /\b(TRENT|Zudio|Westside)\b/i },
  { ticker: 'TITAN', companyName: 'Titan Company Ltd', aliases: /\b(TITAN|Tanishq|CaratLane)\b/i },
  { ticker: 'LT', companyName: 'Larsen & Toubro Ltd', aliases: /\b(L&T|Larsen\s*&\s*Toubro|\bLT\b)\b/i },
  { ticker: 'BEL', companyName: 'Bharat Electronics Ltd', aliases: /\b(BEL|Bharat\s+Electronics)\b/i },
];

export interface AutoDetectedFilingMeta {
  ticker: string;
  companyName: string;
  fiscalQuarter: string;
  docType: CompanyDocType;
  wordCount: number;
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

/**
 * Auto-detects NSE ticker, company name, fiscal quarter, and document type
 * from pasted concall transcripts, investor presentations, or exchange filings.
 */
export function detectFilingMetadataFromText(
  text: string,
  fileName?: string
): AutoDetectedFilingMeta {
  const probe = `${fileName ?? ''} ${text.slice(0, 2500)}`;

  let ticker = 'TCS';
  let companyName = 'Tata Consultancy Services';
  for (const entry of KNOWN_TICKER_PATTERNS) {
    if (entry.aliases.test(probe)) {
      ticker = entry.ticker;
      companyName = entry.companyName;
      break;
    }
  }

  // Detect quarter like Q2 FY27, Q1FY26, 2QFY27, H1 FY27, FY26
  const qMatch = probe.match(/\b(Q[1-4]\s*FY\s*2[4-9]|[1-4]Q\s*FY\s*2[4-9]|H[12]\s*FY\s*2[4-9]|FY\s*2[4-9])\b/i);
  let fiscalQuarter = 'Q2 FY27';
  if (qMatch) {
    const norm = qMatch[1].toUpperCase().replace(/\s+/g, '');
    const rev = norm.match(/^([1-4])Q(FY\d{2})$/);
    if (rev) {
      fiscalQuarter = `Q${rev[1]} ${rev[2]}`;
    } else if (/^Q[1-4]FY\d{2}$/.test(norm)) {
      fiscalQuarter = `${norm.slice(0, 2)} ${norm.slice(2)}`;
    } else if (/^H[12]FY\d{2}$/.test(norm)) {
      fiscalQuarter = `${norm.slice(0, 2)} ${norm.slice(2)}`;
    } else {
      fiscalQuarter = norm;
    }
  }

  let docType: CompanyDocType = 'Concall Transcript';
  if (/credit\s+rating|crisil|icra|care\s+ratings|india\s+ratings|fitch|moody/i.test(probe)) {
    docType = 'Credit Rating';
  } else if (/annual\s+report|integrated\s+report|md&a|board'?s\s+report/i.test(probe)) {
    docType = 'Annual Report';
  } else if (/investor\s+presentation|earnings\s+deck|corporate\s+presentation|slide\s+\d/i.test(probe)) {
    docType = 'Investor Presentation';
  } else if (/regulation\s*30|sebi\s*\(lodr\)|form\s*c|pit\s+regulations|intimation\s+under/i.test(probe)) {
    docType = 'Exchange Filing';
  } else if (/moderator|analyst\s+q&a|earnings\s+call|conference\s+call|operator:/i.test(probe)) {
    docType = 'Concall Transcript';
  }

  return {
    ticker,
    companyName,
    fiscalQuarter,
    docType,
    wordCount: countWords(text),
  };
}

export interface KmpClusterBuySignal {
  ticker: string;
  companyName: string;
  distinctKmpCount: number;
  tradeCount: number;
  totalValueCr: number;
  insiders: string[];
  windowDays: number;
  latestDateIso: string;
}

/**
 * Flags tickers where 2 or more distinct KMP / Director insiders executed
 * OPEN MARKET BUY trades within a rolling 30-day window.
 * Strictly excludes ESOP allotments, inter-se transfers, and routine promoter pledges.
 */
export function detectKmpClusterBuys(
  trades: KmpInsiderTrade[],
  windowDays = 30
): Record<string, KmpClusterBuySignal> {
  const byTicker = new Map<string, KmpInsiderTrade[]>();

  for (const t of trades) {
    if (!t.isKmpOrDirector) continue;
    if (t.action !== 'OPEN MARKET BUY') continue;
    const list = byTicker.get(t.ticker) ?? [];
    list.push(t);
    byTicker.set(t.ticker, list);
  }

  const clusters: Record<string, KmpClusterBuySignal> = {};
  const maxMs = windowDays * 24 * 60 * 60 * 1000;

  for (const [ticker, list] of byTicker.entries()) {
    const sorted = [...list].sort(
      (a, b) => new Date(b.disclosureDateIso).getTime() - new Date(a.disclosureDateIso).getTime()
    );
    if (sorted.length < 2) continue;

    // Anchor on the most recent open-market KMP buy and find all KMP buys within windowDays
    const latestMs = new Date(sorted[0].disclosureDateIso).getTime();
    const inWindow = sorted.filter((t) => {
      const ms = new Date(t.disclosureDateIso).getTime();
      return Number.isFinite(ms) && latestMs - ms <= maxMs && latestMs - ms >= 0;
    });

    const distinctInsiders = Array.from(new Set(inWindow.map((t) => t.insiderName)));
    if (distinctInsiders.length >= 2) {
      const totalValueCr =
        Math.round(inWindow.reduce((sum, t) => sum + t.dealValueCr, 0) * 100) / 100;
      clusters[ticker] = {
        ticker,
        companyName: sorted[0].companyName,
        distinctKmpCount: distinctInsiders.length,
        tradeCount: inWindow.length,
        totalValueCr,
        insiders: distinctInsiders,
        windowDays,
        latestDateIso: sorted[0].disclosureDateIso,
      };
    }
  }

  return clusters;
}

export interface InsiderSentimentMetrics {
  openMarketBuyCount: number;
  openMarketSellCount: number;
  openMarketBuyValueCr: number;
  openMarketSellValueCr: number;
  buyToSellValueRatio: number | null;
  netOpenMarketValueCr: number;
  excludedEsopCount: number;
  excludedTransferCount: number;
  sentimentLabel: 'NET ACCUMULATION' | 'BALANCED' | 'NET DISTRIBUTION';
}

/**
 * Computes institutional open-market insider buy/sell sentiment ratio.
 * Explicitly EXCLUDES routine ESOP allotments and inter-se transfers so
 * option exercises never distort open-market conviction ratios.
 */
export function computeInsiderSentimentRatio(trades: KmpInsiderTrade[]): InsiderSentimentMetrics {
  let openMarketBuyCount = 0;
  let openMarketSellCount = 0;
  let openMarketBuyValueCr = 0;
  let openMarketSellValueCr = 0;
  let excludedEsopCount = 0;
  let excludedTransferCount = 0;

  for (const t of trades) {
    if (t.action === 'OPEN MARKET BUY') {
      openMarketBuyCount += 1;
      openMarketBuyValueCr += t.dealValueCr;
    } else if (t.action === 'OPEN MARKET SELL') {
      openMarketSellCount += 1;
      openMarketSellValueCr += t.dealValueCr;
    } else if (t.action === 'ESOP ALLOTMENT') {
      excludedEsopCount += 1;
    } else if (t.action === 'INTER-SE TRANSFER') {
      excludedTransferCount += 1;
    }
  }

  const buyRounded = Math.round(openMarketBuyValueCr * 100) / 100;
  const sellRounded = Math.round(openMarketSellValueCr * 100) / 100;
  const netRounded = Math.round((buyRounded - sellRounded) * 100) / 100;
  const ratio =
    sellRounded > 0
      ? Math.round((buyRounded / sellRounded) * 100) / 100
      : buyRounded > 0
      ? null
      : 0;

  let sentimentLabel: InsiderSentimentMetrics['sentimentLabel'] = 'BALANCED';
  if (buyRounded > sellRounded * 1.15) {
    sentimentLabel = 'NET ACCUMULATION';
  } else if (sellRounded > buyRounded * 1.15) {
    sentimentLabel = 'NET DISTRIBUTION';
  }

  return {
    openMarketBuyCount,
    openMarketSellCount,
    openMarketBuyValueCr: buyRounded,
    openMarketSellValueCr: sellRounded,
    buyToSellValueRatio: ratio,
    netOpenMarketValueCr: netRounded,
    excludedEsopCount,
    excludedTransferCount,
    sentimentLabel,
  };
}

/**
 * Extracts KmpInsiderTrade rows from the unified Reg30Disclosure stream.
 */
export function extractKmpTradesFromDisclosures(
  disclosures: Reg30Disclosure[]
): KmpInsiderTrade[] {
  return disclosures
    .filter((d): d is Reg30Disclosure & { insiderTrade: KmpInsiderTrade } => Boolean(d.insiderTrade))
    .map((d) => d.insiderTrade);
}

/**
 * Client-side PDF text extractor using pdfjs-dist with a clean raw text fallback
 * for plain-text or lightweight PDF payloads.
 */
export async function extractTextFromPdfFile(file: File): Promise<string> {
  const arrayBuffer = await file.arrayBuffer();
  try {
    const pdfjs = await import('pdfjs-dist');
    // Disable external worker CDN dependency so extraction works reliably inside sandboxed iframes
    if (pdfjs.GlobalWorkerOptions) {
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/build/pdf.worker.min.mjs',
        import.meta.url
      ).toString();
    }
    const loadingTask = pdfjs.getDocument({ data: new Uint8Array(arrayBuffer) });
    const pdf = await loadingTask.promise;
    const pages: string[] = [];
    const maxPages = Math.min(pdf.numPages, 40);
    for (let i = 1; i <= maxPages; i += 1) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const strings = content.items
        .map((item) => ('str' in item ? String(item.str) : ''))
        .filter(Boolean);
      if (strings.length > 0) {
        pages.push(`--- Page ${i} ---\n${strings.join(' ')}`);
      }
    }
    const combined = pages.join('\n\n').trim();
    if (combined.length >= 20) return combined;
  } catch {
    // Fallback to raw ASCII / UTF-8 text extraction for text-stream PDFs
  }

  const rawText = new TextDecoder('utf-8', { fatal: false }).decode(arrayBuffer);
  const parenTokens: string[] = [];
  const regex = /\(([^()]{3,240})\)/g;
  let match: RegExpExecArray | null = regex.exec(rawText);
  while (match !== null) {
    const cleaned = match[1].replace(/\\n/g, ' ').replace(/\\r/g, ' ').trim();
    if (/[A-Za-z0-9]{2,}/.test(cleaned)) {
      parenTokens.push(cleaned);
    }
    match = regex.exec(rawText);
  }
  if (parenTokens.length > 3) {
    return parenTokens.join(' ').slice(0, 120000);
  }
  const printable = rawText.replace(/[^\x20-\x7E\n\r\t]/g, ' ').replace(/\s{3,}/g, ' ').trim();
  return printable.slice(0, 120000);
}
