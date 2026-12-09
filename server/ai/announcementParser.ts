import { Type, type GoogleGenAI } from '@google/genai';
import type {
  AnnouncementParseResult,
  InsiderTradeAction,
  KmpRole,
  MaDealStructure,
  Reg30Disclosure,
  Reg30ImpactTag,
  Reg30StreamCategory,
} from '../../src/types/market.ts';
import { detectFilingMetadataFromText } from '../../src/utils/filingsUtils.ts';

export const ANNOUNCEMENT_PARSER_MODEL = 'gemini-3.5-flash-lite';
export const ANNOUNCEMENT_PARSER_TIMEOUT_MS = 4000;

export const REG30_STREAM_CATEGORIES: Reg30StreamCategory[] = [
  'Monthly Auto Sales',
  'Store Additions & Retail',
  'Pre-Quarter Business Updates',
  'Order Wins & Capex',
  'USFDA & Regulatory',
  'M&A & Restructuring',
  'KMP & Promoter Trades',
];

function getNowIstStamp(): { timestampIst: string; dateIso: string; displayDate: string } {
  const now = new Date();
  const timestampIst =
    new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
      .format(now)
      .replace(',', '') + ' IST';
  const dateIso = now.toISOString().slice(0, 10);
  const displayDate = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(now);
  return { timestampIst, dateIso, displayDate };
}

function parseNumberFromRegex(text: string, regex: RegExp): number | null {
  const match = text.match(regex);
  if (!match?.[1]) return null;
  const cleaned = match[1].replace(/,/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

/**
 * Ultra-fast deterministic regex/keyword fallback parser for BSE/NSE SEBI Reg. 30
 * operational updates, M&A Annexure-A deals, and SEBI PIT Reg. 7(2) Form C insider trades.
 */
export function parseExchangeAnnouncementDeterministic(
  rawText: string,
  exchangeHint?: 'NSE' | 'BSE'
): Reg30Disclosure {
  const text = rawText.trim();
  const meta = detectFilingMetadataFromText(text);
  const { timestampIst, dateIso, displayDate } = getNowIstStamp();
  const exchange: 'NSE' | 'BSE' =
    exchangeHint ?? (/\bBSE\b/i.test(text) && !/\bNSE\b/i.test(text) ? 'BSE' : 'NSE');

  const id = `reg30_live_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const firstSentence = text.split(/(?<=[.!?])\s+|\n/)[0]?.trim() || text;
  const headline = firstSentence.slice(0, 165);

  // Detect Impact Tag
  let impact: Reg30ImpactTag = 'IN-LINE';
  if (/(record|surge|jump|beat|bags|wins|approval|eir|vai|accretive|buy\s+of|open\s+market\s+buy|acquired|demerger|highest-ever|\+\d{1,2}\.?\d*%)/i.test(text)) {
    impact = 'BEAT / POSITIVE';
  }
  if (/(miss|decline|drop|import\s+alert|oai|warning\s+letter|sells|disposal|open\s+market\s+sell|slump|-\d{1,2}\.?\d*%)/i.test(text)) {
    impact = 'MISS / CAUTIOUS';
  }

  // 1. Check SEBI PIT Reg. 7(2) Form C Insider Trade
  if (/(form\s*c|sebi\s*\(pit\)|insider\s+trad|kmp|open\s+market\s+(buy|purchase|sell|sale)|esop\s+allotment|inter-se\s+transfer|md\s*&\s*ceo.*(bought|buys|sold|sells)|cfo.*(bought|buys|sold|sells)|promoter.*(bought|buys|sold|sells))/i.test(text)) {
    let action: InsiderTradeAction = 'OPEN MARKET BUY';
    if (/esop/i.test(text)) action = 'ESOP ALLOTMENT';
    else if (/inter-se|off-market/i.test(text)) action = 'INTER-SE TRANSFER';
    else if (/(sell|sold|sale|disposal)/i.test(text)) action = 'OPEN MARKET SELL';

    let role: KmpRole = 'Whole-Time Director';
    if (/\b(md\s*&\s*ceo|managing\s+director|ceo)\b/i.test(text)) role = 'MD & CEO';
    else if (/\bcfo\b|chief\s+financial/i.test(text)) role = 'CFO';
    else if (/promoter/i.test(text)) role = 'Promoter Group';
    else if (/independent\s+director/i.test(text)) role = 'Independent Director';
    else if (/company\s+secretary/i.test(text)) role = 'Company Secretary';

    const qty = parseNumberFromRegex(text, /([\d,]+)\s*(?:equity\s+)?shares?/i) ?? 25000;
    const avgPrice = parseNumberFromRegex(text, /(?:@|at|price\s+of)\s*(?:₹|INR|Rs\.?)\s*([\d,]+(?:\.\d+)?)/i) ?? 1250;
    const explicitCr = parseNumberFromRegex(text, /(?:₹|INR|Rs\.?)\s*([\d,]+(?:\.\d+)?)\s*(?:Cr|Crore)/i);
    const dealValueCr =
      explicitCr ?? Math.round(((qty * avgPrice) / 1e7) * 100) / 100;

    const nameMatch = text.match(/(?:MD\s*&\s*CEO|CFO|Director|Promoter|Secretary)\s+([A-Z][a-z]+(?:\s+[A-Z]\.?\s*[A-Za-z]+){0,2})/);
    const insiderName = nameMatch?.[1]?.trim() || `${meta.ticker} Senior Insider`;

    return {
      id,
      timestampIst,
      dateIso,
      exchange,
      ticker: meta.ticker,
      companyName: meta.companyName,
      category: 'KMP & Promoter Trades',
      headline,
      keyMetricLabel: action,
      keyMetricValue: `₹${dealValueCr.toFixed(2)} Cr (${qty.toLocaleString('en-IN')} sh)`,
      impact: action === 'OPEN MARKET BUY' ? 'BEAT / POSITIVE' : action === 'OPEN MARKET SELL' ? 'MISS / CAUTIOUS' : 'IN-LINE',
      filingSummary: text.slice(0, 420),
      earningsReadThrough:
        action === 'OPEN MARKET BUY'
          ? `Direct ${role} open-market purchase signals internal valuation conviction under SEBI PIT Reg. 7(2).`
          : action === 'ESOP ALLOTMENT'
          ? 'Routine ESOP vesting allotment — automatically excluded from open-market insider buy/sell sentiment ratios.'
          : `${role} disposal/transfer logged in Form C ledger; monitor for follow-on supply.`,
      filingRef: `${exchange}/PIT-FORMC/${meta.ticker}/${dateIso}`,
      isCustomParsed: true,
      parserSource: 'DETERMINISTIC_FALLBACK',
      insiderTrade: {
        id: `pit_live_${Date.now()}`,
        disclosureDate: displayDate,
        disclosureDateIso: dateIso,
        ticker: meta.ticker,
        companyName: meta.companyName,
        insiderName,
        role,
        isKmpOrDirector: role !== 'Promoter Group',
        action,
        quantity: Math.round(qty),
        avgPriceInr: avgPrice,
        dealValueCr,
        preHoldingPct: 0.04,
        postHoldingPct: action === 'OPEN MARKET SELL' ? 0.03 : 0.05,
        exchange,
        formRef: 'Form C / 7(2)',
      },
    };
  }

  // 2. Check M&A & Restructuring (SEBI LODR Reg. 30 Annexure-A)
  if (/(acquir|buyout|demerger|scheme\s+of\s+arrangement|slump\s+sale|joint\s+venture|strategic\s+stake|share\s+swap|annexure-a|merger|divestment)/i.test(text)) {
    let dealStructure: MaDealStructure = '100% Buyout';
    if (/demerger|scheme/i.test(text)) dealStructure = 'Demerger / Scheme';
    else if (/slump\s+sale|divest/i.test(text)) dealStructure = 'Slump Sale';
    else if (/joint\s+venture|\bjv\b/i.test(text)) dealStructure = 'Joint Venture';
    else if (/strategic\s+stake|\b[1-4]?\d%\s+stake/i.test(text)) dealStructure = 'Strategic Stake';

    const considerationCr = parseNumberFromRegex(text, /(?:₹|INR|Rs\.?)\s*([\d,]+(?:\.\d+)?)\s*(?:Cr|Crore)/i);
    const stakePct = parseNumberFromRegex(text, /(\d{1,3}(?:\.\d+)?)\s*%\s*(?:equity\s+)?stake/i) ?? (dealStructure === '100% Buyout' ? 100 : 26);
    const paymentMode = /share\s+swap/i.test(text) ? 'Share Swap' : 'All-Cash';
    const approvals: ('CCI' | 'NCLT' | 'RBI' | 'IRDAI' | 'SEBI' | 'USFDA' | 'Shareholders')[] = [];
    if (/\bCCI\b/i.test(text)) approvals.push('CCI');
    if (/\bNCLT\b/i.test(text)) approvals.push('NCLT');
    if (/\bRBI\b/i.test(text)) approvals.push('RBI');
    if (/\bIRDAI\b/i.test(text)) approvals.push('IRDAI');
    if (approvals.length === 0) approvals.push('CCI', 'Shareholders');

    return {
      id,
      timestampIst,
      dateIso,
      exchange,
      ticker: meta.ticker,
      companyName: meta.companyName,
      category: 'M&A & Restructuring',
      headline,
      keyMetricLabel: dealStructure,
      keyMetricValue: considerationCr ? `₹${considerationCr.toLocaleString('en-IN')} Cr · ${stakePct}%` : `${stakePct}% ${dealStructure}`,
      secondaryMetrics: [
        { label: 'Payment', value: paymentMode },
        { label: 'Approvals', value: approvals.join(' · ') },
      ],
      impact,
      filingSummary: text.slice(0, 420),
      earningsReadThrough:
        'Parsed SEBI LODR Reg. 30 Annexure-A corporate action; track closing approvals, implied EV/Sales multiple, and FY28 EPS accretion.',
      filingRef: `${exchange}/LODR30-ANNX-A/${meta.ticker}/${dateIso}`,
      isCustomParsed: true,
      parserSource: 'DETERMINISTIC_FALLBACK',
      maDetails: {
        dealStructure,
        acquirerTicker: meta.ticker,
        acquirerName: meta.companyName,
        targetEntity: 'Disclosed Target Entity (See Filing)',
        targetSector: 'Strategic Expansion',
        considerationCr,
        considerationDisplay: considerationCr ? `₹${considerationCr.toLocaleString('en-IN')} Cr` : 'Scheme / Share Swap',
        paymentMode,
        stakeAcquiredPct: stakePct,
        postDealHoldingPct: Math.min(100, stakePct),
        targetTrailingRevenueCr: null,
        impliedEvSalesMultiple: 'Pending FY26 Audit',
        relatedPartyFlag: /related\s+party|\brpt\b/i.test(text)
          ? 'RPT (Audit Committee Approved)'
          : "Arm's Length Non-RPT",
        requiredApprovals: approvals,
        indicativeClosingQuarter: 'Q4 FY27',
        epsAccretionSynergyNote:
          'Strategic portfolio synergy parsed from Reg. 30 Annexure-A disclosure; verify closing multiple and funding mix.',
      },
    };
  }

  // 3. Operational Streams (Auto Sales / Store Additions / Pre-Quarter / Order Wins / USFDA)
  let category: Reg30StreamCategory = 'Order Wins & Capex';
  let keyMetricLabel = 'Operational Metric';
  let keyMetricValue = 'Disclosed in Filing';

  if (/(wholesale|retail\s+sales|units|suv|tractor|two-wheeler|pv\s+sales|auto\s+sales|dispatches)/i.test(text)) {
    category = 'Monthly Auto Sales';
    keyMetricLabel = 'Monthly Volume';
    const units = text.match(/([\d,]+)\s*units/i)?.[1];
    const yoy = text.match(/([+-]?\d+(?:\.\d+)?%\s*YoY)/i)?.[1];
    keyMetricValue = units ? `${units} units${yoy ? ` (${yoy})` : ''}` : yoy ?? 'Monthly Auto Dispatch';
  } else if (/(store|sq\.?\s*ft|sssg|zudio|westside|tanishq|caratlane|network\s+count|opened\s+\d+)/i.test(text)) {
    category = 'Store Additions & Retail';
    keyMetricLabel = 'Store Expansion';
    const stores = text.match(/(\d+)\s*(?:net\s+|new\s+)?stores?/i)?.[1];
    const sssg = text.match(/([+-]?\d+(?:\.\d+)?%\s*SSSG)/i)?.[1];
    keyMetricValue = stores ? `+${stores} Stores${sssg ? ` · ${sssg}` : ''}` : sssg ?? 'Retail Network Update';
  } else if (/(usfda|anda|eir\b|form\s*483|oai|vai|facility\s+approval|dcgi|regulatory\s+clearance)/i.test(text)) {
    category = 'USFDA & Regulatory';
    keyMetricLabel = 'Regulatory Status';
    const tam = text.match(/(\$\d+(?:\.\d+)?\s*[MB])/i)?.[1];
    keyMetricValue = /eir|vai|approval/i.test(text)
      ? `USFDA Cleared${tam ? ` · ${tam} TAM` : ''}`
      : 'USFDA Inspection Update';
  } else if (/(provisional|pre-quarter|advances|deposits|pre-sales|aum\s+grew|business\s+update|jewellery\s+growth)/i.test(text)) {
    category = 'Pre-Quarter Business Updates';
    keyMetricLabel = 'Provisional Growth';
    const yoy = text.match(/([+-]?\d+(?:\.\d+)?%\s*YoY)/i)?.[1];
    keyMetricValue = yoy ? `Provisional ${yoy}` : 'Provisional Qtr Update';
  } else {
    category = 'Order Wins & Capex';
    keyMetricLabel = 'Contract / Capex';
    const cr = parseNumberFromRegex(text, /(?:₹|INR|Rs\.?)\s*([\d,]+(?:\.\d+)?)\s*(?:Cr|Crore)/i);
    keyMetricValue = cr ? `₹${cr.toLocaleString('en-IN')} Cr Order` : 'EPC / Capex Award';
  }

  return {
    id,
    timestampIst,
    dateIso,
    exchange,
    ticker: meta.ticker,
    companyName: meta.companyName,
    category,
    headline,
    keyMetricLabel,
    keyMetricValue,
    impact,
    filingSummary: text.slice(0, 420),
    earningsReadThrough:
      impact === 'BEAT / POSITIVE'
        ? `Positive ${category.toLowerCase()} operational surprise supporting upward consensus FY27 earnings revision bias.`
        : impact === 'MISS / CAUTIOUS'
        ? `Cautious ${category.toLowerCase()} print — monitor near-term margin and volume trajectory.`
        : `Operational update tracks broadly in line with institutional desk quarterly expectations.`,
    filingRef: `${exchange}/REG30/${meta.ticker}/${dateIso}`,
    isCustomParsed: true,
    parserSource: 'DETERMINISTIC_FALLBACK',
  };
}

/**
 * Sub-Second AI Exchange Filing Parser using gemini-3.5-flash-lite with thinkingBudget: 0,
 * temperature: 0.1, JSON output, strict 4000ms Promise.race timeout, and deterministic regex fallback.
 */
export async function parseExchangeAnnouncement(
  ai: GoogleGenAI | null,
  rawText: string,
  exchangeHint?: 'NSE' | 'BSE',
  timeoutMs = ANNOUNCEMENT_PARSER_TIMEOUT_MS
): Promise<AnnouncementParseResult> {
  const startedAt = Date.now();
  const baseline = parseExchangeAnnouncementDeterministic(rawText, exchangeHint);

  if (!ai) {
    return {
      disclosure: baseline,
      parserSource: 'DETERMINISTIC_FALLBACK',
      modelUsed: 'deterministic-reg30-parser',
      latencyMs: Date.now() - startedAt,
    };
  }

  const prompt = `Classify and extract structured fields from this raw Indian NSE/BSE SEBI Reg. 30 or PIT Form C corporate exchange filing.

RAW FILING TEXT:
${rawText.slice(0, 3200)}

Return JSON strictly matching the schema. Pick exactly one category from:
- "Monthly Auto Sales"
- "Store Additions & Retail"
- "Pre-Quarter Business Updates"
- "Order Wins & Capex"
- "USFDA & Regulatory"
- "M&A & Restructuring"
- "KMP & Promoter Trades"

If category is "M&A & Restructuring", populate maDetails.
If category is "KMP & Promoter Trades", populate insiderTrade.`;

  try {
    const apiPromise = ai.models.generateContent({
      model: ANNOUNCEMENT_PARSER_MODEL,
      contents: prompt,
      config: {
        systemInstruction:
          'You are an ultra-fast institutional NSE/BSE SEBI Reg. 30 and PIT Form C structured filing parser. Be exact with tickers, INR Cr values, percentages, and impact tags.',
        temperature: 0.1,
        thinkingConfig: { thinkingBudget: 0 },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            ticker: { type: Type.STRING },
            companyName: { type: Type.STRING },
            exchange: { type: Type.STRING, enum: ['NSE', 'BSE'] },
            category: { type: Type.STRING, enum: REG30_STREAM_CATEGORIES },
            headline: { type: Type.STRING },
            keyMetricLabel: { type: Type.STRING },
            keyMetricValue: { type: Type.STRING },
            impact: { type: Type.STRING, enum: ['BEAT / POSITIVE', 'IN-LINE', 'MISS / CAUTIOUS'] },
            filingSummary: { type: Type.STRING },
            earningsReadThrough: { type: Type.STRING },
          },
          required: [
            'ticker',
            'companyName',
            'exchange',
            'category',
            'headline',
            'keyMetricLabel',
            'keyMetricValue',
            'impact',
            'filingSummary',
            'earningsReadThrough',
          ],
        },
      },
    });

    const timeoutPromise = new Promise<never>((_, reject) => {
      const timer = setTimeout(() => {
        clearTimeout(timer);
        reject(new Error(`Reg. 30 parser timed out after ${timeoutMs}ms`));
      }, timeoutMs);
    });

    const response = await Promise.race([apiPromise, timeoutPromise]);
    const parsed = JSON.parse((response.text ?? '{}').trim()) as Partial<Reg30Disclosure>;

    const category = REG30_STREAM_CATEGORIES.includes(parsed.category as Reg30StreamCategory)
      ? (parsed.category as Reg30StreamCategory)
      : baseline.category;

    const merged: Reg30Disclosure = {
      ...baseline,
      ticker: String(parsed.ticker || baseline.ticker).trim().toUpperCase().slice(0, 20),
      companyName: String(parsed.companyName || baseline.companyName).trim().slice(0, 90),
      exchange: parsed.exchange === 'BSE' ? 'BSE' : parsed.exchange === 'NSE' ? 'NSE' : baseline.exchange,
      category,
      headline: String(parsed.headline || baseline.headline).trim().slice(0, 180),
      keyMetricLabel: String(parsed.keyMetricLabel || baseline.keyMetricLabel).trim().slice(0, 42),
      keyMetricValue: String(parsed.keyMetricValue || baseline.keyMetricValue).trim().slice(0, 64),
      impact:
        parsed.impact === 'BEAT / POSITIVE' ||
        parsed.impact === 'MISS / CAUTIOUS' ||
        parsed.impact === 'IN-LINE'
          ? parsed.impact
          : baseline.impact,
      filingSummary: String(parsed.filingSummary || baseline.filingSummary).trim().slice(0, 500),
      earningsReadThrough: String(parsed.earningsReadThrough || baseline.earningsReadThrough)
        .trim()
        .slice(0, 360),
      isCustomParsed: true,
      parserSource: 'GEMINI_FLASH_LITE',
    };

    if (merged.insiderTrade) {
      merged.insiderTrade = {
        ...merged.insiderTrade,
        ticker: merged.ticker,
        companyName: merged.companyName,
        exchange: merged.exchange,
      };
    }
    if (merged.maDetails) {
      merged.maDetails = {
        ...merged.maDetails,
        acquirerTicker: merged.ticker,
        acquirerName: merged.companyName,
      };
    }

    return {
      disclosure: merged,
      parserSource: 'GEMINI_FLASH_LITE',
      modelUsed: ANNOUNCEMENT_PARSER_MODEL,
      latencyMs: Date.now() - startedAt,
    };
  } catch {
    return {
      disclosure: baseline,
      parserSource: 'DETERMINISTIC_FALLBACK',
      modelUsed: 'deterministic-reg30-parser',
      latencyMs: Date.now() - startedAt,
    };
  }
}
