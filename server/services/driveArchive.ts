import crypto from 'node:crypto';
import zlib from 'node:zlib';
import type {
  ArchiveCollectionKey,
  ArchiveCollectionUsage,
  ArchiveManifestEntry,
  ArchiveVaultStatus,
  MarketDataset,
  RestoredArchiveEntry,
} from '../../src/types/market.ts';

export const ARCHIVE_RETENTION_DAYS = 365;
export const ACTIVE_FIRESTORE_SOFT_CEILING_BYTES = 50 * 1024 * 1024; // 50 MB target ceiling
export const FIRESTORE_FREE_TIER_BYTES = 1024 * 1024 * 1024; // 1 GiB Spark free tier
export const RESTORED_ARCHIVE_TTL_DAYS = 7;
export const DEFAULT_ARCHIVE_FOLDER_NAME = 'Indus_Equity_Desk_Cold_Archive';

export interface ArchivableRecord {
  id: string;
  collection: ArchiveCollectionKey;
  dateIso: string; // YYYY-MM-DD or full ISO string
  ticker?: string;
  summary: string;
  payload: Record<string, unknown>;
}

export interface ArchiveBundlePayload {
  schemaVersion: '1.0';
  app: 'indus-equity-desk';
  monthBucket: string;
  dateRange: string;
  createdAtIso: string;
  retentionCutoffIso: string;
  collectionsSwept: ArchiveCollectionKey[];
  recordCount: number;
  records: ArchivableRecord[];
}

export interface CompressedArchiveResult {
  gzBuffer: Buffer;
  rawByteSize: number;
  byteSize: number;
  checksum: string;
}

const COLLECTION_LABELS: Record<ArchiveCollectionKey, string> = {
  historical_ohlcv: 'Historical OHLCV & Bhavcopy (historical_ohlcv)',
  market_news: 'Scored News Impact Wire (market_news)',
  filings_and_events: 'SEBI Reg. 30 & Corporate Filings (filings_and_events)',
  generated_posts: 'Owner Social Studio Posts (generated_posts)',
};

const ALL_ARCHIVE_COLLECTIONS: ArchiveCollectionKey[] = [
  'historical_ohlcv',
  'market_news',
  'filings_and_events',
  'generated_posts',
];

export function computeCutoffDateIso(
  referenceIso = new Date().toISOString(),
  retentionDays = ARCHIVE_RETENTION_DAYS
): string {
  const refMs = Date.parse(referenceIso);
  const safeRefMs = Number.isNaN(refMs) ? Date.now() : refMs;
  const cutoffMs = safeRefMs - retentionDays * 24 * 60 * 60 * 1000;
  return new Date(cutoffMs).toISOString().slice(0, 10);
}

export function computeRestoredArchiveExpiryIso(
  restoredAtIso = new Date().toISOString(),
  ttlDays = RESTORED_ARCHIVE_TTL_DAYS
): string {
  const baseMs = Date.parse(restoredAtIso);
  const safeBaseMs = Number.isNaN(baseMs) ? Date.now() : baseMs;
  return new Date(safeBaseMs + ttlDays * 24 * 60 * 60 * 1000).toISOString();
}

export function filterExpiredRestoredArchives(
  entries: RestoredArchiveEntry[],
  nowIso = new Date().toISOString()
): { active: RestoredArchiveEntry[]; purgedCount: number } {
  const nowMs = Date.parse(nowIso);
  const safeNowMs = Number.isNaN(nowMs) ? Date.now() : nowMs;
  const active: RestoredArchiveEntry[] = [];
  let purgedCount = 0;

  for (const entry of entries) {
    const expMs = Date.parse(entry.expiresAtIso);
    if (!Number.isNaN(expMs) && expMs <= safeNowMs) {
      purgedCount++;
    } else {
      active.push(entry);
    }
  }
  return { active, purgedCount };
}

/**
 * Partitions records strictly by the 365-day retention boundary:
 * records with dateIso < cutoffDateIso are eligible for cold archive + active purge.
 */
export function partitionRecordsByAge(
  records: ArchivableRecord[],
  cutoffDateIso: string
): { expired: ArchivableRecord[]; active: ArchivableRecord[] } {
  const cutoffDay = cutoffDateIso.slice(0, 10);
  const expired: ArchivableRecord[] = [];
  const active: ArchivableRecord[] = [];

  for (const rec of records) {
    const recDay = (rec.dateIso || '').slice(0, 10);
    if (recDay && recDay < cutoffDay) {
      expired.push(rec);
    } else {
      active.push(rec);
    }
  }
  return { expired, active };
}

export function groupRecordsByMonthBucket(
  records: ArchivableRecord[]
): Map<string, ArchivableRecord[]> {
  const map = new Map<string, ArchivableRecord[]>();
  for (const rec of records) {
    const bucket = /^\d{4}-\d{2}/.test(rec.dateIso) ? rec.dateIso.slice(0, 7) : 'legacy';
    const arr = map.get(bucket) ?? [];
    arr.push(rec);
    map.set(bucket, arr);
  }
  return map;
}

export function computeDateRangeLabel(records: ArchivableRecord[]): string {
  if (records.length === 0) return 'N/A';
  const sortedDates = records
    .map((r) => r.dateIso.slice(0, 10))
    .filter(Boolean)
    .sort();
  if (sortedDates.length === 0) return 'N/A';
  return `${sortedDates[0]} to ${sortedDates[sortedDates.length - 1]}`;
}

/**
 * Serializes and gzip-compresses an archive bundle, returning the compressed bytes
 * alongside an integrity SHA-256 checksum over the gzip payload.
 */
export function compressArchiveBundle(bundle: ArchiveBundlePayload): CompressedArchiveResult {
  const jsonStr = JSON.stringify(bundle);
  const rawBuf = Buffer.from(jsonStr, 'utf8');
  const gzBuffer = zlib.gzipSync(rawBuf, { level: 9 });
  const checksum = crypto.createHash('sha256').update(gzBuffer).digest('hex');
  return {
    gzBuffer,
    rawByteSize: rawBuf.byteLength,
    byteSize: gzBuffer.byteLength,
    checksum,
  };
}

export function decompressArchiveBundle(
  gzBuffer: Buffer,
  expectedChecksum?: string
): { bundle: ArchiveBundlePayload; checksumVerified: boolean; actualChecksum: string } {
  const actualChecksum = crypto.createHash('sha256').update(gzBuffer).digest('hex');
  const checksumVerified = !expectedChecksum || expectedChecksum === actualChecksum;
  const rawBuf = zlib.gunzipSync(gzBuffer);
  const bundle = JSON.parse(rawBuf.toString('utf8')) as ArchiveBundlePayload;
  return { bundle, checksumVerified, actualChecksum };
}

function estimateRecordBytes(rec: ArchivableRecord): number {
  return Buffer.byteLength(JSON.stringify(rec), 'utf8') + 128; // Firestore document overhead
}

export function computeFirestoreStorageTelemetry(
  recordsByCollection: Record<ArchiveCollectionKey, ArchivableRecord[]>,
  cutoffDateIso: string,
  baseFatIndexBytes = 1_840_000
): {
  collections: ArchiveCollectionUsage[];
  activeFirestoreBytes: number;
  utilizationOfSoftCeilingPct: number;
} {
  let totalBytes = baseFatIndexBytes;
  const collections: ArchiveCollectionUsage[] = ALL_ARCHIVE_COLLECTIONS.map((colKey) => {
    const list = recordsByCollection[colKey] ?? [];
    const { expired, active } = partitionRecordsByAge(list, cutoffDateIso);
    const colBytes = list.reduce((acc, r) => acc + estimateRecordBytes(r), 0);
    totalBytes += colBytes;

    const sortedDates = list
      .map((r) => r.dateIso.slice(0, 10))
      .filter(Boolean)
      .sort();

    return {
      collection: colKey,
      label: COLLECTION_LABELS[colKey],
      totalRecords: list.length,
      activeRecords: active.length,
      expiredRecordsOver365d: expired.length,
      estimatedBytes: colBytes,
      oldestRecordDate: sortedDates[0] ?? '—',
      newestRecordDate: sortedDates[sortedDates.length - 1] ?? '—',
    };
  });

  const utilizationOfSoftCeilingPct = Number(
    Math.min(100, (totalBytes / ACTIVE_FIRESTORE_SOFT_CEILING_BYTES) * 100).toFixed(2)
  );

  return {
    collections,
    activeFirestoreBytes: totalBytes,
    utilizationOfSoftCeilingPct,
  };
}

/**
 * Resolves a Google Drive OAuth access token:
 * 1) Prefers the verified owner's client-side OAuth access token passed via X-Drive-Access-Token.
 * 2) Falls back to server-side refresh token exchange if GOOGLE_DRIVE_CLIENT_ID,
 *    GOOGLE_DRIVE_CLIENT_SECRET, and GOOGLE_DRIVE_REFRESH_TOKEN are configured.
 */
export async function resolveDriveAccessToken(
  clientAccessToken?: string
): Promise<{ accessToken: string | null; source: 'CLIENT_OAUTH' | 'SERVER_REFRESH' | 'NONE'; error?: string }> {
  const cleanedClient = (clientAccessToken || '').trim();
  if (cleanedClient.length >= 20) {
    return { accessToken: cleanedClient, source: 'CLIENT_OAUTH' };
  }

  const clientId = (process.env.GOOGLE_DRIVE_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_DRIVE_CLIENT_SECRET || '').trim();
  const refreshToken = (process.env.GOOGLE_DRIVE_REFRESH_TOKEN || '').trim();
  if (!clientId || !clientSecret || !refreshToken) {
    return { accessToken: null, source: 'NONE' };
  }

  try {
    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    });
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const json = (await res.json()) as { access_token?: string; error_description?: string };
    if (!res.ok || !json.access_token) {
      return {
        accessToken: null,
        source: 'NONE',
        error: json.error_description || `Google OAuth refresh failed (${res.status})`,
      };
    }
    return { accessToken: json.access_token, source: 'SERVER_REFRESH' };
  } catch (err) {
    return {
      accessToken: null,
      source: 'NONE',
      error: err instanceof Error ? err.message : 'Google Drive token refresh error.',
    };
  }
}

export async function ensureDriveArchiveFolder(
  accessToken: string,
  configuredFolderId?: string
): Promise<string | undefined> {
  const explicitId = (configuredFolderId ?? process.env.GOOGLE_DRIVE_FOLDER_ID ?? '').trim();
  if (explicitId) {
    return explicitId;
  }

  // Search for app-created archive folder inside drive.file scope
  const q = encodeURIComponent(
    `mimeType='application/vnd.google-apps.folder' and name='${DEFAULT_ARCHIVE_FOLDER_NAME}' and trashed=false`
  );
  const searchRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&pageSize=1`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (searchRes.ok) {
    const data = (await searchRes.json()) as { files?: Array<{ id?: string }> };
    if (data.files?.[0]?.id) {
      return data.files[0].id;
    }
  }

  // Create folder cleanly inside Drive
  const createRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: DEFAULT_ARCHIVE_FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder',
    }),
  });
  if (createRes.ok) {
    const created = (await createRes.json()) as { id?: string };
    return created.id;
  }
  return undefined;
}

export async function uploadGzipBundleToDrive(
  accessToken: string,
  options: {
    fileName: string;
    gzBuffer: Buffer;
    folderId?: string;
    description?: string;
  }
): Promise<{ driveFileId: string; webViewLink?: string }> {
  const boundary = `indus_archive_${crypto.randomBytes(10).toString('hex')}`;
  const metadata: Record<string, unknown> = {
    name: options.fileName,
    mimeType: 'application/gzip',
    description: options.description ?? 'Indus Equity Desk >365-day Cold Archive Bundle',
  };
  if (options.folderId) {
    metadata.parents = [options.folderId];
  }

  const preamble = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(
      metadata
    )}\r\n--${boundary}\r\nContent-Type: application/gzip\r\n\r\n`,
    'utf8'
  );
  const closing = Buffer.from(`\r\n--${boundary}--`, 'utf8');
  const multipartBody = Buffer.concat([preamble, options.gzBuffer, closing]);

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink,size',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
        'Content-Length': String(multipartBody.byteLength),
      },
      body: multipartBody,
    }
  );

  const json = (await res.json().catch(() => ({}))) as {
    id?: string;
    webViewLink?: string;
    error?: { message?: string };
  };
  if (!res.ok || !json.id) {
    throw new Error(
      json.error?.message || `Google Drive upload failed (HTTP ${res.status}).`
    );
  }

  return {
    driveFileId: json.id,
    webViewLink: json.webViewLink,
  };
}

export async function downloadGzipBundleFromDrive(
  accessToken: string,
  driveFileId: string
): Promise<Buffer> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?alt=media`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!res.ok) {
    throw new Error(`Google Drive download failed (HTTP ${res.status}).`);
  }
  const arr = await res.arrayBuffer();
  return Buffer.from(arr);
}

/**
 * Seeds realistic active (<365d) and cold-eligible (>365d) ledger records across all 4
 * lifecycle-managed collections plus one prior archived manifest so the Cold Archive Vault
 * immediately reflects true Firestore capacity, >365-day sweepable rows, and 7-day TTL restore.
 */
export function buildInitialArchiveVaultStore(dataset: MarketDataset) {
  const nowIso = new Date().toISOString();
  const nowDate = new Date(nowIso);
  const shiftDays = (daysAgo: number) =>
    new Date(nowDate.getTime() - daysAgo * 86_400_000).toISOString().slice(0, 10);

  const recordsByCollection: Record<ArchiveCollectionKey, ArchivableRecord[]> = {
    historical_ohlcv: [],
    market_news: [],
    filings_and_events: [],
    generated_posts: [],
  };

  // 1. historical_ohlcv: 18 active recent snapshots + 32 >365d historical sessions (2 monthly buckets)
  const sampleTickers = dataset.stocks.slice(0, 12);
  sampleTickers.forEach((s, idx) => {
    recordsByCollection.historical_ohlcv.push({
      id: `ohlcv_active_${s.ticker}_${idx}`,
      collection: 'historical_ohlcv',
      dateIso: shiftDays(idx * 5 + 2),
      ticker: s.ticker,
      summary: `${s.ticker} EOD Close ₹${s.cmp} · Delivery ${s.deliveryPct}%`,
      payload: {
        ticker: s.ticker,
        close: s.cmp,
        deliveryPct: s.deliveryPct,
        fwdPe: s.fwdPe,
        vgmScore: s.vgmScore,
      },
    });
  });

  for (let i = 0; i < 32; i++) {
    const s = sampleTickers[i % sampleTickers.length];
    const daysAgo = i < 16 ? 395 + (i % 14) : 430 + (i % 14);
    const oldClose = Number((s.cmp * (0.84 + (i % 7) * 0.02)).toFixed(2));
    recordsByCollection.historical_ohlcv.push({
      id: `ohlcv_cold_${s.ticker}_${daysAgo}_${i}`,
      collection: 'historical_ohlcv',
      dateIso: shiftDays(daysAgo),
      ticker: s.ticker,
      summary: `${s.ticker} Historical Bhavcopy Close ₹${oldClose} · Vol ${(1.4 + (i % 5) * 0.4).toFixed(1)}M`,
      payload: {
        ticker: s.ticker,
        open: Number((oldClose * 0.992).toFixed(2)),
        high: Number((oldClose * 1.015).toFixed(2)),
        low: Number((oldClose * 0.985).toFixed(2)),
        close: oldClose,
        deliveryPct: Number((42 + (i % 24)).toFixed(1)),
      },
    });
  }

  // 2. market_news: active items from dataset + 14 expired (>365d) news records
  dataset.news.slice(0, 12).forEach((n, idx) => {
    recordsByCollection.market_news.push({
      id: `news_active_${n.id}`,
      collection: 'market_news',
      dateIso: shiftDays(idx * 3 + 1),
      ticker: n.affectedTickers[0],
      summary: n.headline,
      payload: {
        headline: n.headline,
        source: n.source,
        sentiment: n.sentiment,
        confidencePct: n.confidencePct,
        affectedTickers: n.affectedTickers,
      },
    });
  });

  const coldHeadlines = [
    'RBI Monetary Policy Committee holds repo rate steady; liquidity stance calibrated to neutral',
    'SEBI introduces T+0 optional settlement framework across top 25 NSE large-cap counters',
    'Domestic steel spreads expand 140 bps YoY on coking coal softening and infra demand',
    'Nifty IT Q3 constant-currency guidance beats consensus on BFSI North America recovery',
    'Power grid transmission capex pipeline crosses Rs 2.4 lakh cr across green corridors',
    'Indian private banks maintain sub-1.9% GNPA cycle despite unsecured retail moderation',
    'Domestic mutual fund monthly SIP inflows cross Rs 20,000 cr milestone for first time',
  ];
  for (let i = 0; i < 14; i++) {
    const s = sampleTickers[i % sampleTickers.length];
    const daysAgo = i < 7 ? 398 + i : 434 + (i - 7);
    recordsByCollection.market_news.push({
      id: `news_cold_${daysAgo}_${i}`,
      collection: 'market_news',
      dateIso: shiftDays(daysAgo),
      ticker: s.ticker,
      summary: `${coldHeadlines[i % coldHeadlines.length]} (${s.ticker})`,
      payload: {
        headline: coldHeadlines[i % coldHeadlines.length],
        source: 'NSE / Institutional Wire Archive',
        sentiment: i % 3 === 0 ? 'BULLISH' : i % 3 === 1 ? 'NEUTRAL' : 'BEARISH',
        ticker: s.ticker,
      },
    });
  }

  // 3. filings_and_events: active Reg.30 disclosures + 12 expired (>365d) filings
  dataset.reg30Disclosures.slice(0, 12).forEach((d, idx) => {
    recordsByCollection.filings_and_events.push({
      id: `filing_active_${d.id}`,
      collection: 'filings_and_events',
      dateIso: shiftDays(idx * 4 + 1),
      ticker: d.ticker,
      summary: `${d.ticker} · ${d.category}: ${d.headline}`,
      payload: {
        ticker: d.ticker,
        category: d.category,
        exchange: d.exchange,
        headline: d.headline,
        impact: d.impact,
      },
    });
  });

  for (let i = 0; i < 12; i++) {
    const s = sampleTickers[i % sampleTickers.length];
    const daysAgo = i < 6 ? 401 + i : 436 + (i - 6);
    recordsByCollection.filings_and_events.push({
      id: `filing_cold_${s.ticker}_${daysAgo}_${i}`,
      collection: 'filings_and_events',
      dateIso: shiftDays(daysAgo),
      ticker: s.ticker,
      summary: `${s.ticker} · Reg. 30 Outcome of Board Meeting & Q${(i % 4) + 1} Earnings Filing`,
      payload: {
        ticker: s.ticker,
        exchange: i % 2 === 0 ? 'NSE' : 'BSE',
        category: 'Board Meeting / Earnings',
        regulation: 'SEBI LODR Reg. 30',
      },
    });
  }

  // 4. generated_posts: active studio posts + 6 expired (>365d) posts
  dataset.generatedPosts.slice(0, 8).forEach((p, idx) => {
    recordsByCollection.generated_posts.push({
      id: `post_active_${p.id}`,
      collection: 'generated_posts',
      dateIso: shiftDays(idx * 6 + 1),
      ticker: p.ticker,
      summary: `${p.styleLabel}: ${p.topic}`,
      payload: {
        brandName: p.brandName,
        styleLabel: p.styleLabel,
        topic: p.topic,
        wordCount: p.article.wordCount,
      },
    });
  });

  for (let i = 0; i < 6; i++) {
    const s = sampleTickers[i % sampleTickers.length];
    const daysAgo = i < 3 ? 403 + i * 2 : 438 + (i - 3) * 2;
    recordsByCollection.generated_posts.push({
      id: `post_cold_${daysAgo}_${i}`,
      collection: 'generated_posts',
      dateIso: shiftDays(daysAgo),
      ticker: s.ticker,
      summary: `Archived LinkedIn Note: ${s.ticker} Valuation & Institutional Flow Review`,
      payload: {
        brandName: 'Indus Equity Desk',
        styleLabel: 'Institutional Research Note',
        topic: `${s.ticker} Historical Thesis Review`,
      },
    });
  }

  // Seed one historical already-archived monthly bundle in the manifest so Restore (7d TTL) can also be tested immediately
  const priorMonthDate = shiftDays(470);
  const priorMonthBucket = priorMonthDate.slice(0, 7);
  const priorRecords: ArchivableRecord[] = [
    {
      id: `seed_arch_ohlcv_1`,
      collection: 'historical_ohlcv',
      dateIso: priorMonthDate,
      ticker: 'RELIANCE',
      summary: 'RELIANCE Historical Bhavcopy Snapshot (Pre-Archived Cold Bundle)',
      payload: { ticker: 'RELIANCE', close: 1218.4, deliveryPct: 58.2 },
    },
    {
      id: `seed_arch_news_2`,
      collection: 'market_news',
      dateIso: priorMonthDate,
      ticker: 'HDFCBANK',
      summary: 'HDFCBANK Deposit Mobilization & Margin Guidance Archive',
      payload: { ticker: 'HDFCBANK', sentiment: 'BULLISH', source: 'Institutional Wire' },
    },
    {
      id: `seed_arch_filing_3`,
      collection: 'filings_and_events',
      dateIso: priorMonthDate,
      ticker: 'TCS',
      summary: 'TCS SEBI Reg. 30 Buyback & Dividend Record Date Intimation',
      payload: { ticker: 'TCS', exchange: 'NSE', regulation: 'SEBI LODR Reg. 30' },
    },
  ];
  const priorBundle: ArchiveBundlePayload = {
    schemaVersion: '1.0',
    app: 'indus-equity-desk',
    monthBucket: priorMonthBucket,
    dateRange: `${priorMonthDate} to ${priorMonthDate}`,
    createdAtIso: new Date(nowDate.getTime() - 18 * 86_400_000).toISOString(),
    retentionCutoffIso: computeCutoffDateIso(nowIso),
    collectionsSwept: ['historical_ohlcv', 'market_news', 'filings_and_events'],
    recordCount: priorRecords.length,
    records: priorRecords,
  };
  const compressedPrior = compressArchiveBundle(priorBundle);
  const priorManifestId = `manifest_${priorMonthBucket.replace('-', '_')}_seed`;
  const priorManifest: ArchiveManifestEntry = {
    id: priorManifestId,
    driveFileId: `local_vault_${priorMonthBucket}`,
    fileName: `${priorMonthBucket}.json.gz`,
    dateRange: priorBundle.dateRange,
    monthBucket: priorMonthBucket,
    collectionsSwept: priorBundle.collectionsSwept,
    recordCount: priorBundle.recordCount,
    rawByteSize: compressedPrior.rawByteSize,
    byteSize: compressedPrior.byteSize,
    checksum: compressedPrior.checksum,
    storageMode: 'LOCAL_BUNDLE',
    createdAtIso: priorBundle.createdAtIso,
  };

  const bundleBuffers = new Map<string, Buffer>();
  bundleBuffers.set(priorManifestId, compressedPrior.gzBuffer);

  return {
    recordsByCollection,
    manifests: [priorManifest] as ArchiveManifestEntry[],
    restoredArchives: [] as RestoredArchiveEntry[],
    bundleBuffers,
  };
}

export type ArchiveVaultStore = ReturnType<typeof buildInitialArchiveVaultStore>;

export function getArchiveVaultStatusSnapshot(store: ArchiveVaultStore): ArchiveVaultStatus {
  const nowIso = new Date().toISOString();
  const cutoffDateIso = computeCutoffDateIso(nowIso, ARCHIVE_RETENTION_DAYS);

  // Auto-prune expired 7-day TTL restored archives
  const cleanedRestores = filterExpiredRestoredArchives(store.restoredArchives, nowIso);
  store.restoredArchives = cleanedRestores.active;

  const telemetry = computeFirestoreStorageTelemetry(
    store.recordsByCollection,
    cutoffDateIso
  );

  const driveServerConfigured = Boolean(
    (process.env.GOOGLE_DRIVE_CLIENT_ID || '').trim() &&
      (process.env.GOOGLE_DRIVE_CLIENT_SECRET || '').trim() &&
      (process.env.GOOGLE_DRIVE_REFRESH_TOKEN || '').trim()
  );

  return {
    asOfIso: nowIso,
    cutoffDateIso,
    retentionDays: ARCHIVE_RETENTION_DAYS,
    activeFirestoreBytes: telemetry.activeFirestoreBytes,
    softCeilingBytes: ACTIVE_FIRESTORE_SOFT_CEILING_BYTES,
    freeTierLimitBytes: FIRESTORE_FREE_TIER_BYTES,
    utilizationOfSoftCeilingPct: telemetry.utilizationOfSoftCeilingPct,
    driveServerConfigured,
    driveFolderIdConfigured: Boolean((process.env.GOOGLE_DRIVE_FOLDER_ID || '').trim()),
    collections: telemetry.collections,
    manifests: [...store.manifests].sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso)),
    restoredArchives: [...store.restoredArchives].sort((a, b) =>
      b.restoredAtIso.localeCompare(a.restoredAtIso)
    ),
  };
}

export interface SweepExecutionOptions {
  mode: 'drive' | 'local';
  clientDriveAccessToken?: string;
  collections?: ArchiveCollectionKey[];
  dryRun?: boolean;
}

export interface SweepExecutionResult {
  ok: boolean;
  dryRun: boolean;
  storageMode: 'GOOGLE_DRIVE' | 'LOCAL_BUNDLE';
  sweptRecordCount: number;
  purgedRecordCount: number;
  createdManifests: ArchiveManifestEntry[];
  localDownloadBase64?: string;
  localDownloadFileName?: string;
  warning?: string;
  status: ArchiveVaultStatus;
}

/**
 * Executes the >365-day Cold Archive Sweep:
 * 1. Collects all records older than 365 days across the selected collections.
 * 2. Groups them into `YYYY-MM.json.gz` monthly compressed bundles with SHA-256 checksums.
 * 3. Uploads to Google Drive (via client OAuth or server refresh token) OR creates a local
 *    downloadable `.json.gz` bundle fallback.
 * 4. Logs every bundle in `archive_manifest` and purges swept records from active store.
 */
export async function executeArchiveSweep(
  store: ArchiveVaultStore,
  options: SweepExecutionOptions
): Promise<SweepExecutionResult> {
  const nowIso = new Date().toISOString();
  const cutoffDateIso = computeCutoffDateIso(nowIso, ARCHIVE_RETENTION_DAYS);
  const selectedCollections =
    options.collections && options.collections.length > 0
      ? options.collections.filter((c) => ALL_ARCHIVE_COLLECTIONS.includes(c))
      : ALL_ARCHIVE_COLLECTIONS;

  const allExpired: ArchivableRecord[] = [];
  const remainingByCollection: Partial<Record<ArchiveCollectionKey, ArchivableRecord[]>> = {};

  for (const colKey of selectedCollections) {
    const { expired, active } = partitionRecordsByAge(
      store.recordsByCollection[colKey] ?? [],
      cutoffDateIso
    );
    allExpired.push(...expired);
    remainingByCollection[colKey] = active;
  }

  if (allExpired.length === 0) {
    return {
      ok: true,
      dryRun: Boolean(options.dryRun),
      storageMode: options.mode === 'drive' ? 'GOOGLE_DRIVE' : 'LOCAL_BUNDLE',
      sweptRecordCount: 0,
      purgedRecordCount: 0,
      createdManifests: [],
      warning: `No records older than ${ARCHIVE_RETENTION_DAYS} days (before ${cutoffDateIso}) remain in active Firestore collections.`,
      status: getArchiveVaultStatusSnapshot(store),
    };
  }

  const buckets = groupRecordsByMonthBucket(allExpired);
  let driveToken: string | null = null;
  let driveFolderId: string | undefined;
  let warning: string | undefined;
  let effectiveMode: 'GOOGLE_DRIVE' | 'LOCAL_BUNDLE' =
    options.mode === 'drive' ? 'GOOGLE_DRIVE' : 'LOCAL_BUNDLE';

  if (effectiveMode === 'GOOGLE_DRIVE' && !options.dryRun) {
    const tokenRes = await resolveDriveAccessToken(options.clientDriveAccessToken);
    if (tokenRes.accessToken) {
      driveToken = tokenRes.accessToken;
      try {
        driveFolderId = await ensureDriveArchiveFolder(driveToken);
      } catch (err) {
        warning = `Google Drive folder check fell back to Drive root (${err instanceof Error ? err.message : 'network error'}).`;
      }
    } else {
      effectiveMode = 'LOCAL_BUNDLE';
      warning =
        tokenRes.error ||
        'Google Drive OAuth token not active — generated verified local YYYY-MM.json.gz archive bundle instead.';
    }
  }

  const createdManifests: ArchiveManifestEntry[] = [];
  let combinedLocalBase64: string | undefined;
  let combinedLocalFileName: string | undefined;

  for (const [monthBucket, bucketRecords] of Array.from(buckets.entries()).sort(([a], [b]) =>
    a.localeCompare(b)
  )) {
    const fileName = `${monthBucket}.json.gz`;
    const dateRange = computeDateRangeLabel(bucketRecords);
    const collectionsSwept = Array.from(new Set(bucketRecords.map((r) => r.collection)));
    const bundle: ArchiveBundlePayload = {
      schemaVersion: '1.0',
      app: 'indus-equity-desk',
      monthBucket,
      dateRange,
      createdAtIso: nowIso,
      retentionCutoffIso: cutoffDateIso,
      collectionsSwept,
      recordCount: bucketRecords.length,
      records: bucketRecords,
    };

    const compressed = compressArchiveBundle(bundle);
    const manifestId = `manifest_${monthBucket.replace(/[^a-z0-9]/gi, '_')}_${Date.now()}_${crypto
      .randomBytes(2)
      .toString('hex')}`;

    let driveFileId = `local_bundle_${manifestId}`;
    let driveWebViewLink: string | undefined;
    let bucketStorageMode: 'GOOGLE_DRIVE' | 'LOCAL_BUNDLE' = effectiveMode;

    if (!options.dryRun && effectiveMode === 'GOOGLE_DRIVE' && driveToken) {
      try {
        const uploaded = await uploadGzipBundleToDrive(driveToken, {
          fileName,
          gzBuffer: compressed.gzBuffer,
          folderId: driveFolderId,
          description: `Indus Equity Desk cold archive (${dateRange}, ${bucketRecords.length} records, SHA-256 ${compressed.checksum.slice(0, 16)})`,
        });
        driveFileId = uploaded.driveFileId;
        driveWebViewLink = uploaded.webViewLink;
      } catch (err) {
        bucketStorageMode = 'LOCAL_BUNDLE';
        warning = `Drive upload for ${fileName} fell back to local bundle (${err instanceof Error ? err.message : 'upload error'}).`;
      }
    }

    const manifest: ArchiveManifestEntry = {
      id: manifestId,
      driveFileId,
      fileName,
      dateRange,
      monthBucket,
      collectionsSwept,
      recordCount: bucketRecords.length,
      rawByteSize: compressed.rawByteSize,
      byteSize: compressed.byteSize,
      checksum: compressed.checksum,
      storageMode: bucketStorageMode,
      driveWebViewLink,
      createdAtIso: nowIso,
    };

    createdManifests.push(manifest);
    if (!options.dryRun) {
      store.bundleBuffers.set(manifestId, compressed.gzBuffer);
      store.manifests.unshift(manifest);
    }

    if (!combinedLocalBase64) {
      combinedLocalBase64 = compressed.gzBuffer.toString('base64');
      combinedLocalFileName = fileName;
    }
  }

  // Purge swept records from active store only after every bundle is safely archived
  let purgedRecordCount = 0;
  if (!options.dryRun) {
    for (const colKey of selectedCollections) {
      const prevCount = (store.recordsByCollection[colKey] ?? []).length;
      const nextActive = remainingByCollection[colKey] ?? [];
      store.recordsByCollection[colKey] = nextActive;
      purgedRecordCount += Math.max(0, prevCount - nextActive.length);
    }
  }

  return {
    ok: true,
    dryRun: Boolean(options.dryRun),
    storageMode: effectiveMode,
    sweptRecordCount: allExpired.length,
    purgedRecordCount,
    createdManifests,
    localDownloadBase64: combinedLocalBase64,
    localDownloadFileName: combinedLocalFileName,
    warning,
    status: getArchiveVaultStatusSnapshot(store),
  };
}

/**
 * Generates an on-demand offline `.json.gz` backup bundle containing either a specific
 * manifest or all current >365-day cold records (without purging unless swept).
 */
export function buildLocalBackupBundle(
  store: ArchiveVaultStore,
  manifestId?: string
): { fileName: string; gzBuffer: Buffer; checksum: string; recordCount: number } {
  if (manifestId) {
    const manifest = store.manifests.find((m) => m.id === manifestId);
    const cached = store.bundleBuffers.get(manifestId);
    if (manifest && cached) {
      return {
        fileName: manifest.fileName,
        gzBuffer: cached,
        checksum: manifest.checksum,
        recordCount: manifest.recordCount,
      };
    }
  }

  const nowIso = new Date().toISOString();
  const cutoffDateIso = computeCutoffDateIso(nowIso, ARCHIVE_RETENTION_DAYS);
  const allRecords = ALL_ARCHIVE_COLLECTIONS.flatMap(
    (k) => store.recordsByCollection[k] ?? []
  );
  const { expired } = partitionRecordsByAge(allRecords, cutoffDateIso);
  const target = expired.length > 0 ? expired : allRecords;
  const monthBucket = nowIso.slice(0, 7);

  const bundle: ArchiveBundlePayload = {
    schemaVersion: '1.0',
    app: 'indus-equity-desk',
    monthBucket,
    dateRange: computeDateRangeLabel(target),
    createdAtIso: nowIso,
    retentionCutoffIso: cutoffDateIso,
    collectionsSwept: Array.from(new Set(target.map((r) => r.collection))),
    recordCount: target.length,
    records: target,
  };
  const compressed = compressArchiveBundle(bundle);
  return {
    fileName: `indus_desk_cold_backup_${monthBucket}.json.gz`,
    gzBuffer: compressed.gzBuffer,
    checksum: compressed.checksum,
    recordCount: target.length,
  };
}

/**
 * Restores an archived `.json.gz` bundle on-demand into `restored_archives` with a
 * 7-day auto-TTL expiration timestamp and SHA-256 integrity verification.
 */
export async function restoreArchiveManifest(
  store: ArchiveVaultStore,
  manifestId: string,
  clientDriveAccessToken?: string
): Promise<{ restored: RestoredArchiveEntry; status: ArchiveVaultStatus }> {
  const manifest = store.manifests.find((m) => m.id === manifestId);
  if (!manifest) {
    throw new Error('Archive manifest entry not found.');
  }

  let gzBuffer = store.bundleBuffers.get(manifest.id);
  if (!gzBuffer && manifest.storageMode === 'GOOGLE_DRIVE') {
    const tokenRes = await resolveDriveAccessToken(clientDriveAccessToken);
    if (!tokenRes.accessToken) {
      throw new Error(
        'Connect Google Drive to download this remote archive bundle for restoration.'
      );
    }
    gzBuffer = await downloadGzipBundleFromDrive(tokenRes.accessToken, manifest.driveFileId);
    store.bundleBuffers.set(manifest.id, gzBuffer);
  }

  if (!gzBuffer) {
    throw new Error('Compressed archive payload is unavailable for this manifest entry.');
  }

  const { bundle, checksumVerified } = decompressArchiveBundle(gzBuffer, manifest.checksum);
  const nowIso = new Date().toISOString();
  const expiresAtIso = computeRestoredArchiveExpiryIso(nowIso, RESTORED_ARCHIVE_TTL_DAYS);

  const restored: RestoredArchiveEntry = {
    id: `restored_${manifest.id}_${Date.now()}`,
    manifestId: manifest.id,
    fileName: manifest.fileName,
    dateRange: manifest.dateRange,
    recordCount: bundle.recordCount,
    collectionsRestored: bundle.collectionsSwept,
    restoredAtIso: nowIso,
    expiresAtIso,
    checksumVerified,
    sampleRecords: bundle.records.slice(0, 20).map((r) => ({
      collection: r.collection,
      id: r.id,
      dateIso: r.dateIso,
      ticker: r.ticker,
      summary: r.summary,
    })),
  };

  store.restoredArchives = [
    restored,
    ...store.restoredArchives.filter((r) => r.manifestId !== manifest.id),
  ];

  return {
    restored,
    status: getArchiveVaultStatusSnapshot(store),
  };
}
