import crypto from 'node:crypto';
import type {
  NewsImpactHorizon,
  NewsImpactItem,
  NewsPlLineItem,
  NewsSourceCategory,
  StockRecord,
} from '../../src/types/market.ts';

export interface RssFeedDef {
  id: string;
  name: string;
  url: string;
  category: Exclude<NewsSourceCategory, 'AI_SCORED'>;
}

export const CURATED_NEWS_FEEDS: RssFeedDef[] = [
  // Exchanges & Regulators
  {
    id: 'sebi_circulars',
    name: 'SEBI Circulars & Orders',
    url: 'https://www.sebi.gov.in/sebirss.xml',
    category: 'EXCHANGE_REG',
  },
  {
    id: 'rbi_press',
    name: 'RBI Press Releases',
    url: 'https://rbi.org.in/pressreleases_rss.xml',
    category: 'EXCHANGE_REG',
  },
  {
    id: 'pib_finance',
    name: 'PIB Finance & Economy',
    url: 'https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=3',
    category: 'EXCHANGE_REG',
  },
  // Indian Business & Market Media
  {
    id: 'et_markets',
    name: 'Economic Times Markets',
    url: 'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms',
    category: 'INDIA_MEDIA',
  },
  {
    id: 'et_stocks',
    name: 'Economic Times Stocks & Earnings',
    url: 'https://economictimes.indiatimes.com/markets/stocks/rssfeeds/2146842.cms',
    category: 'INDIA_MEDIA',
  },
  {
    id: 'mc_markets',
    name: 'Moneycontrol Markets',
    url: 'https://www.moneycontrol.com/rss/marketreports.xml',
    category: 'INDIA_MEDIA',
  },
  {
    id: 'mc_business',
    name: 'Moneycontrol Business',
    url: 'https://www.moneycontrol.com/rss/business.xml',
    category: 'INDIA_MEDIA',
  },
  {
    id: 'mint_markets',
    name: 'LiveMint Markets',
    url: 'https://www.livemint.com/rss/markets',
    category: 'INDIA_MEDIA',
  },
  {
    id: 'mint_companies',
    name: 'LiveMint Companies',
    url: 'https://www.livemint.com/rss/companies',
    category: 'INDIA_MEDIA',
  },
  {
    id: 'bs_markets',
    name: 'Business Standard Markets',
    url: 'https://www.business-standard.com/rss/markets-106.rss',
    category: 'INDIA_MEDIA',
  },
  {
    id: 'bs_companies',
    name: 'Business Standard Companies',
    url: 'https://www.business-standard.com/rss/companies-101.rss',
    category: 'INDIA_MEDIA',
  },
  {
    id: 'cnbctv18_market',
    name: 'CNBC-TV18 Markets',
    url: 'https://www.cnbctv18.com/commonfeeds/v1/cne/rss/market.xml',
    category: 'INDIA_MEDIA',
  },
  {
    id: 'fe_market',
    name: 'Financial Express Market',
    url: 'https://www.financialexpress.com/market/feed/',
    category: 'INDIA_MEDIA',
  },
  // Global & Macro
  {
    id: 'gnews_india_biz',
    name: 'India Markets & RBI Wire',
    url: 'https://news.google.com/rss/search?q=NSE+OR+BSE+OR+RBI+OR+Nifty+when:2d&hl=en-IN&gl=IN&ceid=IN:en',
    category: 'GLOBAL_MACRO',
  },
  {
    id: 'cnbc_world_markets',
    name: 'CNBC World Markets',
    url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=10000664',
    category: 'GLOBAL_MACRO',
  },
];

const CACHE_TTL_MS = 10 * 60 * 1000;

export interface LiveNewsWireSnapshot {
  items: NewsImpactItem[];
  lastSyncedIso: string;
  activeSourcesCount: number;
  totalSourcesConfigured: number;
  sourceCounts: Record<string, number>;
}

let wireCache: { fetchedAtMs: number; snapshot: LiveNewsWireSnapshot } | null = null;
let inFlightFetch: Promise<LiveNewsWireSnapshot> | null = null;

function decodeXmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(block: string, tagNames: string[]): string {
  for (const tag of tagNames) {
    const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
    const m = block.match(re);
    if (m && m[1]) {
      return decodeXmlEntities(m[1]);
    }
  }
  return '';
}

function extractAtomLink(block: string): string {
  const hrefMatch = block.match(/<link\b[^>]*href=["']([^"']+)["'][^>]*\/?>/i);
  if (hrefMatch?.[1]) return hrefMatch[1].trim();
  return extractTag(block, ['link', 'guid']);
}

interface RawParsedEntry {
  title: string;
  link: string;
  pubDate: string;
  description: string;
}

function parseRssOrAtomXml(xml: string): RawParsedEntry[] {
  const entries: RawParsedEntry[] = [];
  const itemMatches = xml.match(/<(?:item|entry)\b[\s\S]*?<\/(?:item|entry)>/gi) ?? [];
  for (const rawBlock of itemMatches.slice(0, 15)) {
    const title = extractTag(rawBlock, ['title']);
    if (!title || title.length < 12) continue;
    const link = extractAtomLink(rawBlock);
    const pubDate =
      extractTag(rawBlock, ['pubDate', 'published', 'updated', 'dc:date']) ||
      new Date().toISOString();
    const description = extractTag(rawBlock, ['description', 'summary', 'content']);
    entries.push({
      title: title.slice(0, 240),
      link: link.startsWith('http') ? link : '',
      pubDate: pubDate.slice(0, 64),
      description: (description || title).slice(0, 480),
    });
  }
  return entries;
}

const POSITIVE_TERMS = [
  'surge',
  'rally',
  'jump',
  'gain',
  'beat',
  'beats',
  'upgrade',
  'upgraded',
  'order win',
  'wins order',
  'contract win',
  'bagged',
  'expansion',
  'record high',
  'profit rises',
  'profit jumps',
  'net profit up',
  'buyback',
  'dividend',
  'rate cut',
  'inflow',
  'fpi buying',
  'outperform',
  'approval',
  'approved',
  'strong',
  'growth',
  'bullish',
];

const NEGATIVE_TERMS = [
  'slump',
  'fall',
  'falls',
  'drop',
  'plunge',
  'downgrade',
  'downgraded',
  'miss',
  'misses',
  'penalty',
  'fine',
  'fined',
  'probe',
  'ban',
  'loss',
  'losses',
  'decline',
  'outflow',
  'selloff',
  'sell-off',
  'warning',
  'default',
  'fraud',
  'sebi action',
  'rate hike',
  'margin pressure',
  'weak',
  'bearish',
];

const SECTOR_KEYWORDS: Array<{ sector: string; terms: string[] }> = [
  { sector: 'Financial Services', terms: ['bank', 'rbi', 'nbfc', 'credit', 'loan', 'nim', 'repo rate', 'sebi', 'insur'] },
  { sector: 'Information Technology', terms: ['it ', 'software', 'ai ', 'cloud', 'infosys', 'tcs', 'wipro', 'hcl', 'tech'] },
  { sector: 'Oil, Gas & Consumable Fuels', terms: ['crude', 'oil', 'brent', 'ongc', 'refin', 'gas', 'petrol', 'diesel'] },
  { sector: 'Metals & Mining', terms: ['steel', 'copper', 'aluminium', 'zinc', 'metal', 'iron ore', 'mining'] },
  { sector: 'Automobile and Auto Components', terms: ['auto', 'ev ', 'vehicle', 'car ', 'two-wheeler', 'tractor', 'tyre'] },
  { sector: 'Healthcare', terms: ['pharma', 'usfda', 'drug', 'hospital', 'biotech', 'fda'] },
  { sector: 'Capital Goods', terms: ['defence', 'rail', 'epc', 'infra', 'order book', 'transmission', 'power', 'solar'] },
  { sector: 'Fast Moving Consumer Goods', terms: ['fmcg', 'rural', 'consumer', 'volume growth', 'staples'] },
];

function scoreWireHeadline(
  title: string,
  desc: string,
  category: Exclude<NewsSourceCategory, 'AI_SCORED'>,
  stocks: StockRecord[]
): {
  sentiment: 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL';
  confidencePct: number;
  plLineItem: NewsPlLineItem;
  impactHorizon: NewsImpactHorizon;
  plTransmissionNote: string;
  affectedTickers: string[];
  affectedSectors: string[];
} {
  const combined = ` ${title} ${desc} `.toLowerCase();

  let posHits = 0;
  let negHits = 0;
  for (const t of POSITIVE_TERMS) {
    if (combined.includes(t)) posHits++;
  }
  for (const t of NEGATIVE_TERMS) {
    if (combined.includes(t)) negHits++;
  }

  let sentiment: 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL' = 'NEUTRAL';
  let confidencePct = 66;
  if (posHits > negHits) {
    sentiment = 'POSITIVE';
    confidencePct = Math.min(92, 70 + (posHits - negHits) * 7);
  } else if (negHits > posHits) {
    sentiment = 'NEGATIVE';
    confidencePct = Math.min(92, 70 + (negHits - posHits) * 7);
  } else if (category === 'EXCHANGE_REG') {
    confidencePct = 78;
  }

  let plLineItem: NewsPlLineItem = 'Revenue';
  let plTransmissionNote = 'Top-line demand & sector sentiment catalyst.';
  if (/\b(order|contract|bagged|epc|tender|backlog|award)\b/i.test(combined)) {
    plLineItem = 'Order Book';
    plTransmissionNote = 'Directly impacts multi-quarter order book visibility and execution pipeline.';
  } else if (/\b(margin|ebitda|crude|commodity|input cost|pricing|tariff|opm)\b/i.test(combined)) {
    plLineItem = 'EBITDA Margin';
    plTransmissionNote = 'Affects raw-material spreads, operating leverage, and EBITDA margin trajectory.';
  } else if (/\b(rbi|rate|repo|yield|debt|bond|liquidity|crr|nim|borrowing|cost of funds)\b/i.test(combined)) {
    plLineItem = 'Cost of Funds';
    plTransmissionNote = 'Shifts domestic liquidity, borrowing spreads, and NBFC/Bank net interest margins.';
  } else if (/\b(revenue|sales|volume|export|demand|gdp|pmi|earnings|q[1-4])\b/i.test(combined)) {
    plLineItem = 'Revenue';
    plTransmissionNote = 'Drives near-term volume growth, realization, and revenue momentum.';
  }

  const impactHorizon: NewsImpactHorizon =
    category === 'EXCHANGE_REG' ||
    /\b(policy|capex|expansion|regulation|rbi|sebi|structural|multi-year|merger|acquisition)\b/i.test(
      combined
    )
      ? 'Structural (1–4Q)'
      : 'Tactical (1–5D)';

  // Match Nifty 500 stocks
  const matchedTickers: string[] = [];
  const matchedSectors = new Set<string>();

  for (const s of stocks) {
    const tLow = s.ticker.toLowerCase();
    if (tLow.length >= 3 && new RegExp(`\\b${tLow.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(combined)) {
      matchedTickers.push(s.ticker);
      if (s.sector) matchedSectors.add(s.sector);
    } else if (s.name) {
      const cleanName = s.name
        .toLowerCase()
        .replace(/\b(ltd\.?|limited|india|industries|corp\.?|corporation|enterprises|bank)\b/g, '')
        .trim();
      if (cleanName.length >= 5 && combined.includes(cleanName)) {
        matchedTickers.push(s.ticker);
        if (s.sector) matchedSectors.add(s.sector);
      }
    }
    if (matchedTickers.length >= 5) break;
  }

  if (matchedSectors.size === 0) {
    for (const sk of SECTOR_KEYWORDS) {
      if (sk.terms.some((kw) => combined.includes(kw))) {
        matchedSectors.add(sk.sector);
      }
    }
  }
  if (matchedSectors.size === 0) {
    matchedSectors.add(category === 'GLOBAL_MACRO' ? 'Macro & Strategy' : 'Broad Market');
  }

  return {
    sentiment,
    confidencePct,
    plLineItem,
    impactHorizon,
    plTransmissionNote,
    affectedTickers: matchedTickers,
    affectedSectors: Array.from(matchedSectors).slice(0, 3),
  };
}

function normalizeTitleFingerprint(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2)
    .slice(0, 7)
    .join(' ');
}

function formatIsoOrPubDate(raw: string): string {
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return raw;
  return new Date(parsed).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }) + ' IST';
}

export async function fetchLiveNewsWire(
  stocks: StockRecord[],
  forceRefresh = false
): Promise<LiveNewsWireSnapshot> {
  if (!forceRefresh && wireCache && Date.now() - wireCache.fetchedAtMs < CACHE_TTL_MS) {
    return wireCache.snapshot;
  }
  if (!forceRefresh && inFlightFetch) {
    return inFlightFetch;
  }

  inFlightFetch = (async () => {
    const sourceCounts: Record<string, number> = {};
    let activeSourcesCount = 0;

    const results = await Promise.allSettled(
      CURATED_NEWS_FEEDS.map(async (feed) => {
        const resp = await fetch(feed.url, {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            Accept: 'application/rss+xml, application/xml, text/xml, */*',
          },
          signal: AbortSignal.timeout(6000),
        });
        if (!resp.ok) return { feed, entries: [] as RawParsedEntry[] };
        const text = await resp.text();
        const entries = parseRssOrAtomXml(text);
        return { feed, entries };
      })
    );

    const seenFingerprints = new Set<string>();
    const rawItems: Array<{ item: NewsImpactItem; ts: number }> = [];

    for (const res of results) {
      if (res.status !== 'fulfilled') continue;
      const { feed, entries } = res.value;
      if (entries.length > 0) {
        activeSourcesCount++;
        sourceCounts[feed.name] = entries.length;
      }

      for (const entry of entries) {
        const fp = normalizeTitleFingerprint(entry.title);
        if (!fp || seenFingerprints.has(fp)) continue;
        seenFingerprints.add(fp);

        const scored = scoreWireHeadline(entry.title, entry.description, feed.category, stocks);
        const docHash = crypto
          .createHash('sha1')
          .update(`${feed.id}:${entry.title}`)
          .digest('hex')
          .slice(0, 12);

        const ts = Date.parse(entry.pubDate);
        rawItems.push({
          ts: Number.isFinite(ts) ? ts : Date.now(),
          item: {
            id: `wire_${docHash}`,
            headline: entry.title,
            source: feed.name,
            sourceCategory: feed.category,
            url: entry.link || undefined,
            publishedAt: formatIsoOrPubDate(entry.pubDate),
            sentiment: scored.sentiment,
            confidencePct: scored.confidencePct,
            impactHorizon: scored.impactHorizon,
            plLineItem: scored.plLineItem,
            plTransmissionNote: scored.plTransmissionNote,
            impactSummary: entry.description,
            affectedSectors: scored.affectedSectors,
            affectedTickers: scored.affectedTickers,
            modelUsed: 'rule-wire-v2',
          },
        });
      }
    }

    rawItems.sort((a, b) => b.ts - a.ts);

    const snapshot: LiveNewsWireSnapshot = {
      items: rawItems.slice(0, 120).map((r) => r.item),
      lastSyncedIso: new Date().toISOString(),
      activeSourcesCount,
      totalSourcesConfigured: CURATED_NEWS_FEEDS.length,
      sourceCounts,
    };

    wireCache = { fetchedAtMs: Date.now(), snapshot };
    return snapshot;
  })();

  try {
    return await inFlightFetch;
  } finally {
    inFlightFetch = null;
  }
}
