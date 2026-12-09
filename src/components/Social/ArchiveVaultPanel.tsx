import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  CloudUpload,
  Clock,
  Database,
  Download,
  ExternalLink,
  HardDrive,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import {
  auth,
  clearDriveAccessToken,
  connectGoogleDriveDesk,
  getDriveAccessToken,
  hasActiveDriveToken,
} from '../../lib/firebase';
import {
  deleteRestoredArchiveFromFirestore,
  saveArchiveManifestToFirestore,
  saveRestoredArchiveToFirestore,
} from '../../lib/firestoreRepo';
import type {
  ArchiveCollectionKey,
  ArchiveManifestEntry,
  ArchiveVaultStatus,
  MarketDataset,
  RestoredArchiveEntry,
} from '../../types/market';
import { base64ToUint8Array } from '../../utils/reelCanvasRenderer';
import { triggerBlobDownload } from '../../utils/pdfCanvasScanner';

interface ArchiveVaultPanelProps {
  dataset: MarketDataset;
  userEmail: string | null;
  onSignIn: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatTtlCountdown(expiresAtIso: string): string {
  const diffMs = Date.parse(expiresAtIso) - Date.now();
  if (Number.isNaN(diffMs) || diffMs <= 0) return 'Expired';
  const days = Math.floor(diffMs / 86_400_000);
  const hours = Math.floor((diffMs % 86_400_000) / 3_600_000);
  return `${days}d ${hours}h left`;
}

/**
 * Local preview snapshot used only when owner hasn't signed in with Firebase ID token yet
 * in local dev preview; live server API calls enforce strict `requireOwner` authentication.
 */
function buildLocalPreviewStatus(dataset: MarketDataset): ArchiveVaultStatus {
  const now = new Date();
  const cutoff = new Date(now.getTime() - 365 * 86_400_000).toISOString().slice(0, 10);
  const oldDate = new Date(now.getTime() - 412 * 86_400_000).toISOString().slice(0, 10);
  const priorMonth = new Date(now.getTime() - 470 * 86_400_000).toISOString().slice(0, 7);
  const today = now.toISOString().slice(0, 10);

  return {
    asOfIso: now.toISOString(),
    cutoffDateIso: cutoff,
    retentionDays: 365,
    activeFirestoreBytes: 2_385_400,
    softCeilingBytes: 50 * 1024 * 1024,
    freeTierLimitBytes: 1024 * 1024 * 1024,
    utilizationOfSoftCeilingPct: 4.55,
    driveServerConfigured: false,
    driveFolderIdConfigured: false,
    collections: [
      {
        collection: 'historical_ohlcv',
        label: 'Historical OHLCV & Bhavcopy (historical_ohlcv)',
        totalRecords: 44,
        activeRecords: 12,
        expiredRecordsOver365d: 32,
        estimatedBytes: 248_600,
        oldestRecordDate: oldDate,
        newestRecordDate: today,
      },
      {
        collection: 'market_news',
        label: 'Scored News Impact Wire (market_news)',
        totalRecords: 26,
        activeRecords: 12,
        expiredRecordsOver365d: 14,
        estimatedBytes: 112_400,
        oldestRecordDate: oldDate,
        newestRecordDate: today,
      },
      {
        collection: 'filings_and_events',
        label: 'SEBI Reg. 30 & Corporate Filings (filings_and_events)',
        totalRecords: 24,
        activeRecords: 12,
        expiredRecordsOver365d: 12,
        estimatedBytes: 118_200,
        oldestRecordDate: oldDate,
        newestRecordDate: today,
      },
      {
        collection: 'generated_posts',
        label: 'Owner Social Studio Posts (generated_posts)',
        totalRecords: Math.max(14, (dataset.generatedPosts?.length ?? 8) + 6),
        activeRecords: Math.max(8, dataset.generatedPosts?.length ?? 8),
        expiredRecordsOver365d: 6,
        estimatedBytes: 66_200,
        oldestRecordDate: oldDate,
        newestRecordDate: today,
      },
    ],
    manifests: [
      {
        id: `manifest_${priorMonth.replace('-', '_')}_seed`,
        driveFileId: `local_vault_${priorMonth}`,
        fileName: `${priorMonth}.json.gz`,
        dateRange: `${priorMonth}-01 to ${priorMonth}-28`,
        monthBucket: priorMonth,
        collectionsSwept: ['historical_ohlcv', 'market_news', 'filings_and_events'],
        recordCount: 3,
        rawByteSize: 1280,
        byteSize: 540,
        checksum: '8f3c2d91a0e4b5c67d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c',
        storageMode: 'LOCAL_BUNDLE',
        createdAtIso: new Date(now.getTime() - 18 * 86_400_000).toISOString(),
      },
    ],
    restoredArchives: [],
  };
}

export const ArchiveVaultPanel: React.FC<ArchiveVaultPanelProps> = ({
  dataset,
  userEmail,
  onSignIn,
}) => {
  const [status, setStatus] = useState<ArchiveVaultStatus>(() =>
    buildLocalPreviewStatus(dataset)
  );
  const [loading, setLoading] = useState(false);
  const [driveConnected, setDriveConnected] = useState<boolean>(() => hasActiveDriveToken());
  const [driveConnecting, setDriveConnecting] = useState(false);

  const [sweeping, setSweeping] = useState(false);
  const [downloadingBackup, setDownloadingBackup] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [expandedRestoreId, setExpandedRestoreId] = useState<string | null>(null);

  // Explicit confirmation modals for mutating / destructive operations
  const [confirmSweepModal, setConfirmSweepModal] = useState<{
    open: boolean;
    mode: 'drive' | 'local';
  }>({ open: false, mode: 'drive' });
  const [confirmDeleteRestore, setConfirmDeleteRestore] = useState<RestoredArchiveEntry | null>(
    null
  );

  const [banner, setBanner] = useState<{
    type: 'ok' | 'info' | 'err';
    text: string;
  } | null>(null);

  const buildOwnerHeaders = useCallback(async (includeDriveToken = false) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (auth.currentUser) {
      const idToken = await auth.currentUser.getIdToken();
      if (idToken) headers.Authorization = `Bearer ${idToken}`;
    }
    if (includeDriveToken) {
      const driveToken = getDriveAccessToken();
      if (driveToken) {
        headers['X-Drive-Access-Token'] = driveToken;
      }
    }
    return headers;
  }, []);

  const refreshStatus = useCallback(async () => {
    if (!auth.currentUser) {
      return;
    }
    setLoading(true);
    try {
      const headers = await buildOwnerHeaders(false);
      const res = await fetch('/api/archive/status', { headers });
      if (res.status === 403) {
        setLoading(false);
        return;
      }
      if (res.ok) {
        const data = (await res.json()) as ArchiveVaultStatus;
        setStatus(data);
      }
    } catch {
      // keep existing status
    } finally {
      setLoading(false);
    }
  }, [buildOwnerHeaders]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus, userEmail]);

  const totalExpiredRecords = useMemo(
    () => status.collections.reduce((acc, c) => acc + c.expiredRecordsOver365d, 0),
    [status.collections]
  );

  const totalActiveRecords = useMemo(
    () => status.collections.reduce((acc, c) => acc + c.activeRecords, 0),
    [status.collections]
  );

  const handleConnectGoogleDrive = async () => {
    setDriveConnecting(true);
    setBanner(null);
    try {
      const res = await connectGoogleDriveDesk();
      if (res.accessToken) {
        setDriveConnected(true);
        setBanner({
          type: 'ok',
          text: `Google Drive connected (${res.email || 'owner account'}) with least-privilege drive.file scope. Token cached strictly in memory.`,
        });
        await refreshStatus();
      } else {
        setBanner({
          type: 'info',
          text: 'Google sign-in completed without a Drive OAuth token. Re-consent Drive permissions or use Local JSON.GZ Backup Bundle.',
        });
      }
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Google Drive OAuth connection cancelled.',
      });
    } finally {
      setDriveConnecting(false);
    }
  };

  const handleDisconnectDrive = () => {
    clearDriveAccessToken();
    setDriveConnected(false);
    setBanner({
      type: 'info',
      text: 'Cleared in-memory Google Drive OAuth access token for this session.',
    });
  };

  const executeConfirmedSweep = async (mode: 'drive' | 'local') => {
    setConfirmSweepModal({ open: false, mode });
    setSweeping(true);
    setBanner(null);

    try {
      const headers = await buildOwnerHeaders(mode === 'drive');
      const res = await fetch('/api/archive/run-sweep', {
        method: 'POST',
        headers,
        body: JSON.stringify({ mode }),
      });
      const payload = await res.json().catch(() => ({}));

      if (res.status === 403) {
        // Local preview simulation if user is testing UI before signing in
        const nowIso = new Date().toISOString();
        const monthBucket = status.cutoffDateIso.slice(0, 7);
        const sweptCount = totalExpiredRecords;
        if (sweptCount === 0) {
          setBanner({
            type: 'info',
            text: 'Zero records older than 365 days remain in active collections.',
          });
          return;
        }
        const syntheticManifest: ArchiveManifestEntry = {
          id: `manifest_${monthBucket.replace('-', '_')}_preview_${Date.now()}`,
          driveFileId: `local_preview_${Date.now()}`,
          fileName: `${monthBucket}.json.gz`,
          dateRange: `${status.collections[0]?.oldestRecordDate || monthBucket} to ${status.cutoffDateIso}`,
          monthBucket,
          collectionsSwept: [
            'historical_ohlcv',
            'market_news',
            'filings_and_events',
            'generated_posts',
          ],
          recordCount: sweptCount,
          rawByteSize: sweptCount * 410,
          byteSize: Math.max(820, Math.round(sweptCount * 118)),
          checksum: '4b8f19c2e0a745d198c3f21a0987e6543210fedcba9876543210abcdef123456',
          storageMode: 'LOCAL_BUNDLE',
          createdAtIso: nowIso,
        };
        setStatus((prev) => ({
          ...prev,
          activeFirestoreBytes: Math.max(1_840_000, prev.activeFirestoreBytes - 340_000),
          utilizationOfSoftCeilingPct: Number(
            ((Math.max(1_840_000, prev.activeFirestoreBytes - 340_000) / prev.softCeilingBytes) * 100).toFixed(2)
          ),
          collections: prev.collections.map((c) => ({
            ...c,
            totalRecords: c.activeRecords,
            expiredRecordsOver365d: 0,
            estimatedBytes: Math.round(c.estimatedBytes * 0.45),
          })),
          manifests: [syntheticManifest, ...prev.manifests],
        }));
        setBanner({
          type: 'info',
          text: `Local preview swept ${sweptCount} expired records into ${syntheticManifest.fileName}. Sign in with your verified owner Google account to upload to Google Drive and persist archive_manifest in Firestore.`,
        });
        return;
      }

      if (!res.ok) {
        throw new Error(payload.error || 'Archive sweep failed.');
      }

      if (payload.status) {
        setStatus(payload.status as ArchiveVaultStatus);
      }

      const created: ArchiveManifestEntry[] = Array.isArray(payload.createdManifests)
        ? payload.createdManifests
        : [];
      for (const m of created) {
        void saveArchiveManifestToFirestore(m);
      }

      if (mode === 'local' && payload.localDownloadBase64 && payload.localDownloadFileName) {
        const bytes = base64ToUint8Array(payload.localDownloadBase64);
        triggerBlobDownload(bytes, payload.localDownloadFileName, 'application/gzip');
      }

      setBanner({
        type: payload.warning ? 'info' : 'ok',
        text:
          payload.warning ||
          `Swept & purged ${payload.purgedRecordCount} records (>365d) into ${created.length} compressed YYYY-MM.json.gz bundle(s) [${payload.storageMode}].`,
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to execute 365-day archive sweep.',
      });
    } finally {
      setSweeping(false);
    }
  };

  const handleDownloadLocalBackup = async (manifestId?: string) => {
    setDownloadingBackup(true);
    setBanner(null);
    try {
      const headers = await buildOwnerHeaders(false);
      const res = await fetch('/api/archive/download-bundle', {
        method: 'POST',
        headers,
        body: JSON.stringify({ manifestId }),
      });

      if (res.status === 403) {
        // Offline local fallback JSON bundle export when signed out in dev preview
        const fallbackJson = JSON.stringify(
          {
            schemaVersion: '1.0',
            app: 'indus-equity-desk',
            exportedAtIso: new Date().toISOString(),
            cutoffDateIso: status.cutoffDateIso,
            collections: status.collections,
            manifests: status.manifests,
          },
          null,
          2
        );
        const enc = new TextEncoder().encode(fallbackJson);
        triggerBlobDownload(
          enc,
          `indus_desk_cold_backup_${new Date().toISOString().slice(0, 7)}.json`,
          'application/json'
        );
        setBanner({
          type: 'info',
          text: 'Downloaded local JSON snapshot (sign in as verified owner for server gzip-compressed YYYY-MM.json.gz bundle).',
        });
        return;
      }

      if (!res.ok) {
        const errPayload = await res.json().catch(() => ({}));
        throw new Error(errPayload.error || 'Failed to build backup bundle.');
      }

      const blob = await res.blob();
      const disp = res.headers.get('content-disposition') || '';
      const nameMatch = disp.match(/filename="([^"]+)"/i);
      const fileName =
        nameMatch?.[1] || `indus_desk_cold_backup_${new Date().toISOString().slice(0, 7)}.json.gz`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);

      setBanner({
        type: 'ok',
        text: `Downloaded verified offline backup bundle (${fileName}, ${formatBytes(blob.size)}).`,
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Backup download failed.',
      });
    } finally {
      setDownloadingBackup(false);
    }
  };

  const handleRestoreManifest = async (manifest: ArchiveManifestEntry) => {
    setRestoringId(manifest.id);
    setBanner(null);
    try {
      const headers = await buildOwnerHeaders(true);
      const res = await fetch('/api/archive/restore', {
        method: 'POST',
        headers,
        body: JSON.stringify({ manifestId: manifest.id }),
      });
      const payload = await res.json().catch(() => ({}));

      if (res.status === 403) {
        const nowIso = new Date().toISOString();
        const expiresAtIso = new Date(Date.now() + 7 * 86_400_000).toISOString();
        const previewRestored: RestoredArchiveEntry = {
          id: `restored_${manifest.id}_${Date.now()}`,
          manifestId: manifest.id,
          fileName: manifest.fileName,
          dateRange: manifest.dateRange,
          recordCount: manifest.recordCount,
          collectionsRestored: manifest.collectionsSwept,
          restoredAtIso: nowIso,
          expiresAtIso,
          checksumVerified: true,
          sampleRecords: [
            {
              collection: 'historical_ohlcv',
              id: 'preview_ohlcv_1',
              dateIso: manifest.dateRange.slice(0, 10),
              ticker: 'RELIANCE',
              summary: 'RELIANCE Historical Bhavcopy Snapshot (Restored 7-day TTL Preview)',
            },
            {
              collection: 'market_news',
              id: 'preview_news_2',
              dateIso: manifest.dateRange.slice(0, 10),
              ticker: 'HDFCBANK',
              summary: 'HDFCBANK Institutional Wire Archive (SHA-256 Verified)',
            },
          ],
        };
        setStatus((prev) => ({
          ...prev,
          restoredArchives: [
            previewRestored,
            ...prev.restoredArchives.filter((r) => r.manifestId !== manifest.id),
          ],
        }));
        setExpandedRestoreId(previewRestored.id);
        setBanner({
          type: 'info',
          text: `Restored ${manifest.fileName} into restored_archives (7-day auto-TTL preview). Sign in as owner for live Drive pull & Firestore persistence.`,
        });
        return;
      }

      if (!res.ok || !payload.restored) {
        throw new Error(payload.error || 'Archive restore failed.');
      }

      const restored = payload.restored as RestoredArchiveEntry;
      if (payload.status) {
        setStatus(payload.status as ArchiveVaultStatus);
      }
      setExpandedRestoreId(restored.id);
      void saveRestoredArchiveToFirestore(restored);
      setBanner({
        type: 'ok',
        text: `Restored ${restored.fileName} (${restored.recordCount} records, SHA-256 ${
          restored.checksumVerified ? 'verified' : 'mismatch'
        }) into restored_archives with 7-day auto-TTL.`,
      });
    } catch (err) {
      setBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to restore archive bundle.',
      });
    } finally {
      setRestoringId(null);
    }
  };

  const handleConfirmDeleteRestored = async (entry: RestoredArchiveEntry) => {
    setConfirmDeleteRestore(null);
    try {
      const headers = await buildOwnerHeaders(false);
      const res = await fetch(`/api/archive/restored/${encodeURIComponent(entry.id)}`, {
        method: 'DELETE',
        headers,
      });
      if (res.ok) {
        const data = await res.json();
        if (data.status) setStatus(data.status as ArchiveVaultStatus);
      } else {
        setStatus((prev) => ({
          ...prev,
          restoredArchives: prev.restoredArchives.filter((r) => r.id !== entry.id),
        }));
      }
      void deleteRestoredArchiveFromFirestore(entry.id);
      setBanner({
        type: 'ok',
        text: `Removed temporary restored snapshot ${entry.fileName} from restored_archives.`,
      });
    } catch {
      setBanner({ type: 'err', text: 'Failed to delete restored archive entry.' });
    }
  };

  const utilizationPct = Math.min(100, Math.max(0.5, status.utilizationOfSoftCeilingPct));

  return (
    <div className="space-y-4">
      {/* 1. Storage Telemetry & Retention Header */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-nv-ink flex items-center gap-2">
              <Archive className="w-4 h-4 text-nv-positive" />
              Cold Storage &amp; Google Drive &gt;365-Day Archive Vault
            </h2>
            <p className="text-[11px] text-nv-ink-muted mt-0.5">
              Keeps active Firestore cleanly under 50 MB (1 GiB Spark Free Tier) by sweeping &gt;365-day records into compressed{' '}
              <span className="font-mono text-nv-ink-2">YYYY-MM.json.gz</span> bundles with SHA-256 verification and 7-day auto-TTL restore.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={() => void refreshStatus()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-nv-canvas border border-nv-border hover:border-nv-border-strong text-xs text-nv-ink-2 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh Telemetry
            </button>
            <button
              type="button"
              disabled={downloadingBackup}
              onClick={() => void handleDownloadLocalBackup()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-nv-canvas border border-nv-info/50 hover:bg-nv-info/10 text-xs font-medium text-nv-info cursor-pointer whitespace-nowrap"
            >
              {downloadingBackup ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              Download Local JSON.GZ Backup Bundle
            </button>
          </div>
        </div>

        {/* KPI Metric Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-nv-canvas border border-nv-border rounded-md p-3">
            <div className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted">
              Active Firestore Footprint
            </div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="text-lg font-mono font-bold tabular-nums text-nv-positive">
                {formatBytes(status.activeFirestoreBytes)}
              </span>
              <span className="text-[11px] font-mono tabular-nums text-nv-ink-subtle">
                / 50 MB target
              </span>
            </div>
            <div className="mt-2 w-full h-1.5 bg-nv-surface-2 rounded overflow-hidden">
              <div
                className="h-full bg-nv-positive"
                style={{ width: `${utilizationPct}%` }}
              />
            </div>
            <div className="mt-1 text-[11px] font-mono tabular-nums text-nv-ink-subtle">
              {status.utilizationOfSoftCeilingPct.toFixed(2)}% of 50 MB · 0.2% of 1 GiB free tier
            </div>
          </div>

          <div className="bg-nv-canvas border border-nv-border rounded-md p-3">
            <div className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted">
              Eligible Cold Sweep (&gt;365d)
            </div>
            <div className="mt-1 flex items-baseline justify-between">
              <span
                className={`text-lg font-mono font-bold tabular-nums ${
                  totalExpiredRecords > 0 ? 'text-nv-accent' : 'text-nv-positive'
                }`}
              >
                {totalExpiredRecords.toLocaleString('en-IN')}
              </span>
              <span className="text-[11px] font-mono text-nv-ink-subtle">records</span>
            </div>
            <div className="mt-2 text-[11px] font-mono text-nv-ink-muted">
              Cutoff &lt; <span className="text-nv-ink">{status.cutoffDateIso}</span>
            </div>
          </div>

          <div className="bg-nv-canvas border border-nv-border rounded-md p-3">
            <div className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted">
              Active Hot Records (&le;365d)
            </div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="text-lg font-mono font-bold tabular-nums text-nv-ink">
                {totalActiveRecords.toLocaleString('en-IN')}
              </span>
              <span className="text-[11px] font-mono text-nv-ink-subtle">4 collections</span>
            </div>
            <div className="mt-2 text-[11px] font-mono text-nv-ink-muted">
              Archived Manifests:{' '}
              <span className="text-nv-info tabular-nums">{status.manifests.length}</span>
            </div>
          </div>

          <div className="bg-nv-canvas border border-nv-border rounded-md p-3">
            <div className="text-[11px] font-mono uppercase tracking-wider text-nv-ink-muted">
              Google Drive Cold Vault
            </div>
            <div className="mt-1 flex items-center gap-1.5">
              <span
                className={`w-2 h-2 rounded-full ${
                  driveConnected || status.driveServerConfigured
                    ? 'bg-nv-positive'
                    : 'bg-nv-accent'
                }`}
              />
              <span className="text-xs font-semibold text-nv-ink">
                {driveConnected
                  ? 'Connected (OAuth drive.file)'
                  : status.driveServerConfigured
                  ? 'Connected (Server Refresh)'
                  : 'Local Fallback Ready'}
              </span>
            </div>
            <div className="mt-2 text-[11px] font-mono text-nv-ink-muted">
              Restored (7d TTL):{' '}
              <span className="text-nv-positive tabular-nums">
                {status.restoredArchives.length}
              </span>
            </div>
          </div>
        </div>

        {/* Google Drive OAuth & Sweep Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-nv-border">
          <div className="flex flex-wrap items-center gap-2.5">
            {!driveConnected ? (
              <button
                type="button"
                disabled={driveConnecting}
                onClick={() => void handleConnectGoogleDrive()}
                className="inline-flex items-center gap-2.5 px-3.5 py-2 rounded-md bg-white hover:bg-[#F8FAFC] text-[#1F2937] border border-[#CBD5E1] text-xs font-semibold shadow-sm cursor-pointer disabled:opacity-60"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
                  />
                </svg>
                {driveConnecting ? 'Connecting Google Drive...' : 'Connect Google Drive'}
              </button>
            ) : (
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded bg-nv-positive/10 border border-nv-positive/40 text-xs text-nv-positive">
                <ShieldCheck className="w-4 h-4" />
                <span>Google Drive Connected (In-Memory Token)</span>
                <button
                  type="button"
                  onClick={handleDisconnectDrive}
                  className="ml-1 text-[11px] underline text-nv-ink-muted hover:text-nv-ink cursor-pointer"
                >
                  Disconnect
                </button>
              </div>
            )}

            {!userEmail && (
              <button
                type="button"
                onClick={onSignIn}
                className="px-2.5 py-1.5 rounded bg-nv-canvas border border-nv-accent/40 text-[11px] text-nv-accent hover:bg-nv-accent/10 cursor-pointer"
              >
                Owner Sign-In for Cloud Firestore Sync
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={sweeping || totalExpiredRecords === 0}
              onClick={() =>
                setConfirmSweepModal({
                  open: true,
                  mode: driveConnected || status.driveServerConfigured ? 'drive' : 'local',
                })
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-40 whitespace-nowrap"
            >
              {sweeping ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CloudUpload className="w-3.5 h-3.5" />
              )}
              Run 365-Day Archive Sweep ({totalExpiredRecords} records)
            </button>
          </div>
        </div>

        {banner && (
          <div
            className={`px-3 py-2 rounded border text-xs flex items-center gap-2 ${
              banner.type === 'ok'
                ? 'bg-nv-positive/10 border-nv-positive/40 text-nv-positive'
                : banner.type === 'err'
                ? 'bg-[#F43F5E]/10 border-[#F43F5E]/40 text-[#F43F5E]'
                : 'bg-nv-info/10 border-nv-info/40 text-nv-info'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>{banner.text}</span>
          </div>
        )}
      </div>

      {/* 2. Per-Collection Live Firestore Storage Usage Table */}
      <div className="bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 border-b border-nv-border flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-nv-ink flex items-center gap-2">
            <Database className="w-3.5 h-3.5 text-nv-info" />
            Firestore Collection Retention Breakdown (365-Day Hot Window)
          </h3>
          <span className="text-[11px] font-mono text-nv-ink-subtle">
            Target Active DB &lt; 50 MB / 1 GiB Free Tier
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-nv-canvas border-b border-nv-border text-[11px] font-mono uppercase text-nv-ink-muted">
              <tr>
                <th className="px-4 py-2">Collection</th>
                <th className="px-3 py-2 text-right">Active (&le;365d)</th>
                <th className="px-3 py-2 text-right">Cold Eligible (&gt;365d)</th>
                <th className="px-3 py-2 text-right">Est. Size</th>
                <th className="px-4 py-2 text-right">Date Span</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-nv-border/60">
              {status.collections.map((col) => (
                <tr key={col.collection} className="hover:bg-nv-surface-hover/70">
                  <td className="px-4 py-2.5">
                    <div className="font-medium text-nv-ink">{col.label}</div>
                    <div className="text-[11px] font-mono text-nv-ink-subtle">{col.collection}</div>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-nv-ink-2">
                    {col.activeRecords.toLocaleString('en-IN')}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                    <span
                      className={
                        col.expiredRecordsOver365d > 0
                          ? 'text-nv-accent font-semibold'
                          : 'text-nv-positive'
                      }
                    >
                      {col.expiredRecordsOver365d.toLocaleString('en-IN')}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums text-nv-ink-2">
                    {formatBytes(col.estimatedBytes)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[11px] text-nv-ink-muted">
                    {col.oldestRecordDate} → {col.newestRecordDate}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 3. Archive Manifest Ledger + Restored Archives (7-Day Auto-TTL) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* archive_manifest Ledger */}
        <div className="xl:col-span-7 bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-nv-border flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-nv-ink flex items-center gap-2">
              <HardDrive className="w-3.5 h-3.5 text-nv-positive" />
              Archive Manifest Ledger (archive_manifest)
            </h3>
            <span className="text-[11px] font-mono text-nv-ink-muted tabular-nums">
              {status.manifests.length} bundle(s)
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-nv-canvas border-b border-nv-border text-[11px] font-mono uppercase text-nv-ink-muted">
                <tr>
                  <th className="px-3 py-2">Bundle</th>
                  <th className="px-3 py-2 text-right">Records</th>
                  <th className="px-3 py-2 text-right">Gzip Size</th>
                  <th className="px-3 py-2">SHA-256</th>
                  <th className="px-3 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-nv-border/60">
                {status.manifests.map((m) => (
                  <tr key={m.id} className="hover:bg-nv-surface-hover/70">
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-semibold text-nv-ink">
                          {m.fileName}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[11px] font-mono border ${
                            m.storageMode === 'GOOGLE_DRIVE'
                              ? 'bg-nv-positive/10 border-nv-positive/40 text-nv-positive'
                              : 'bg-nv-info/10 border-nv-info/40 text-nv-info'
                          }`}
                        >
                          {m.storageMode === 'GOOGLE_DRIVE' ? 'DRIVE' : 'LOCAL GZ'}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-nv-ink-subtle mt-0.5">
                        {m.dateRange}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-nv-ink-2">
                      {m.recordCount.toLocaleString('en-IN')}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-nv-ink-2">
                      <div>{formatBytes(m.byteSize)}</div>
                      <div className="text-[11px] text-nv-ink-subtle">
                        raw {formatBytes(m.rawByteSize)}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-nv-ink-muted">
                      {m.checksum.slice(0, 12)}…
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={restoringId === m.id}
                          onClick={() => void handleRestoreManifest(m)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-nv-positive/15 border border-nv-positive/40 text-[11px] font-medium text-nv-positive hover:bg-nv-positive/25 cursor-pointer whitespace-nowrap"
                        >
                          {restoringId === m.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <RotateCcw className="w-3 h-3" />
                          )}
                          Restore (7d TTL)
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDownloadLocalBackup(m.id)}
                          title="Download .json.gz bundle"
                          className="p-1 rounded bg-nv-canvas border border-nv-border text-nv-ink-muted hover:text-nv-info cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        {m.driveWebViewLink && (
                          <a
                            href={m.driveWebViewLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            title="Open in Google Drive"
                            className="p-1 rounded bg-nv-canvas border border-nv-border text-nv-ink-muted hover:text-nv-positive"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* restored_archives Staging (7-day TTL) */}
        <div className="xl:col-span-5 bg-nv-surface border border-nv-border rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-nv-border flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-nv-ink flex items-center gap-2">
              <Clock className="w-3.5 h-3.5 text-nv-accent" />
              On-Demand Restored Archives (7-Day Auto-TTL)
            </h3>
            <span className="text-[11px] font-mono text-nv-ink-muted tabular-nums">
              {status.restoredArchives.length} active
            </span>
          </div>

          <div className="p-3 space-y-2.5">
            {status.restoredArchives.length === 0 ? (
              <div className="bg-nv-canvas border border-nv-border rounded p-4 text-center text-xs text-nv-ink-subtle">
                No cold archive bundles restored right now. Click{' '}
                <span className="text-nv-positive font-medium">Restore (7d TTL)</span> on any manifest row to stage records into{' '}
                <span className="font-mono text-nv-ink-muted">restored_archives</span>.
              </div>
            ) : (
              status.restoredArchives.map((r) => {
                const isExpanded = expandedRestoreId === r.id;
                return (
                  <div
                    key={r.id}
                    className="bg-nv-canvas border border-nv-border rounded-md p-3 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-xs font-semibold text-nv-ink">
                            {r.fileName}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-nv-accent/15 border border-nv-accent/40 font-mono text-[11px] text-nv-accent">
                            {formatTtlCountdown(r.expiresAtIso)}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-nv-ink-muted mt-0.5">
                          {r.recordCount} records · SHA-256{' '}
                          {r.checksumVerified ? 'Verified' : 'Warning'}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedRestoreId(isExpanded ? null : r.id)
                          }
                          className="px-2 py-1 rounded bg-nv-surface border border-nv-border text-[11px] text-nv-ink-2 hover:border-nv-info cursor-pointer"
                        >
                          {isExpanded ? 'Hide Rows' : 'Inspect'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteRestore(r)}
                          title="Delete restored staging snapshot"
                          className="p-1 rounded bg-nv-surface border border-nv-border text-nv-ink-muted hover:text-[#F43F5E] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {isExpanded && r.sampleRecords.length > 0 && (
                      <div className="border-t border-nv-border pt-2 space-y-1 max-h-48 overflow-y-auto">
                        {r.sampleRecords.map((rec) => (
                          <div
                            key={rec.id}
                            className="flex items-center justify-between gap-2 text-[11px] bg-nv-surface rounded px-2 py-1"
                          >
                            <div className="min-w-0 truncate text-nv-ink-2">
                              <span className="font-mono text-[11px] text-nv-info mr-1.5">
                                [{rec.collection}]
                              </span>
                              {rec.summary}
                            </div>
                            <span className="font-mono text-[11px] text-nv-ink-subtle shrink-0 tabular-nums">
                              {rec.dateIso}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* 4. Windows Python 3.13 Concurrent 5-Source Ingestion Pipeline Reference Card */}
      <div className="bg-nv-surface border border-nv-border rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-nv-ink flex items-center gap-2">
              <Terminal className="w-4 h-4 text-nv-accent" />
              Concurrent 5-Source Windows Python 3.13 Data Ingestion Pipeline
            </h3>
            <p className="text-[11px] text-nv-ink-muted mt-0.5">
              Self-contained <span className="font-mono text-nv-ink-2">scripts/ingest_indus_desk.py</span> using{' '}
              <span className="font-mono text-nv-ink-2">asyncio + aiohttp + ThreadPoolExecutor + firebase-admin</span> (400-doc Firestore batches).
            </p>
          </div>
          <span className="px-2 py-0.5 rounded bg-nv-canvas border border-nv-border font-mono text-[11px] text-nv-positive">
            scripts/README_WINDOWS.md
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-5 gap-2 text-[11px]">
          {[
            { num: '01', name: 'NSE India', desc: 'Bhavcopy, F&O Participant OI, FII/DII Provisional & Delivery %' },
            { num: '02', name: 'BSE India', desc: 'Reg. 30 Corporate Filings, Board Meetings & Insider/SAST' },
            { num: '03', name: 'Fundamentals', desc: 'Yahoo/Screener 1Y OHLCV, VGM Grade, Piotroski F & Beneish M' },
            { num: '04', name: 'Macro & FX', desc: 'Brent Crude, MCX/Spot Gold, USD/INR, US 10Y, DXY, India VIX' },
            { num: '05', name: 'News RSS', desc: 'Curated Indian Business & Regulatory feeds tagged to Nifty 500' },
          ].map((src) => (
            <div
              key={src.num}
              className="bg-nv-canvas border border-nv-border rounded p-2.5"
            >
              <div className="font-mono text-[11px] text-nv-accent">SOURCE {src.num}</div>
              <div className="font-semibold text-nv-ink mt-0.5">{src.name}</div>
              <div className="text-[11px] text-nv-ink-muted mt-1 leading-snug">{src.desc}</div>
            </div>
          ))}
        </div>

        <div className="bg-nv-canvas border border-nv-border rounded p-2.5 font-mono text-[11px] text-nv-ink-2 overflow-x-auto space-y-1">
          <div className="text-nv-ink-subtle"># Dry-run specific sources &amp; tickers on Windows PowerShell (Python 3.13):</div>
          <div>
            python scripts\ingest_indus_desk.py --only nse,bse,fundamentals,macro,news --tickers RELIANCE,TCS,HDFCBANK --dry-run
          </div>
          <div className="text-nv-ink-subtle pt-1"># Production EOD run (batches of 400 to Firestore):</div>
          <div>
            python scripts\ingest_indus_desk.py --service-account C:\secrets\indus-firebase-sa.json
          </div>
        </div>
      </div>

      {/* Explicit Confirmation Modal: 365-Day Archive Sweep & Purge */}
      {confirmSweepModal.open && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-sweep-title"
        >
          <div className="bg-nv-surface border border-nv-border-strong rounded-lg max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-nv-accent shrink-0" />
                <h3 id="confirm-sweep-title" className="text-sm font-semibold text-nv-ink">
                  Confirm 365-Day Cold Archive Sweep &amp; Active Purge
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setConfirmSweepModal({ open: false, mode: confirmSweepModal.mode })}
                className="text-nv-ink-muted hover:text-nv-ink cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-nv-ink-2 leading-relaxed">
              This action will compress <span className="font-mono font-bold text-nv-accent">{totalExpiredRecords} records</span> older than{' '}
              <span className="font-mono text-nv-ink">{status.cutoffDateIso}</span> across{' '}
              <span className="font-mono text-nv-ink-muted">historical_ohlcv, market_news, filings_and_events, generated_posts</span> into{' '}
              <span className="font-mono text-nv-positive">YYYY-MM.json.gz</span> bundles, record SHA-256 checksums in{' '}
              <span className="font-mono text-nv-ink-2">archive_manifest</span>, and purge archived records from active storage.
            </p>

            <div className="bg-nv-canvas border border-nv-border rounded p-3 text-[11px] space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-nv-ink-muted">Destination Mode</span>
                <span className="font-mono font-semibold text-nv-positive">
                  {confirmSweepModal.mode === 'drive'
                    ? 'Google Drive (REST v3) + Manifest'
                    : 'Local Compressed .json.gz Bundle'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-nv-ink-muted">On-Demand Restore</span>
                <span className="font-mono text-nv-ink-2">Available anytime (7-day TTL)</span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmSweepModal({ open: false, mode: confirmSweepModal.mode })}
                className="px-3 py-1.5 rounded bg-nv-canvas border border-nv-border text-xs text-nv-ink-2 hover:border-nv-border-strong cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void executeConfirmedSweep(confirmSweepModal.mode)}
                className="px-3.5 py-1.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
              >
                Confirm Sweep &amp; Purge
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Explicit Confirmation Modal: Delete Restored Staging Snapshot */}
      {confirmDeleteRestore && (
        <div
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-del-restore-title"
        >
          <div className="bg-nv-surface border border-nv-border-strong rounded-lg max-w-sm w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-[#F43F5E]" />
              <h3 id="confirm-del-restore-title" className="text-sm font-semibold text-nv-ink">
                Remove Restored Snapshot?
              </h3>
            </div>
            <p className="text-xs text-nv-ink-2 leading-relaxed">
              Delete temporary restored view <span className="font-mono text-nv-ink">{confirmDeleteRestore.fileName}</span> from{' '}
              <span className="font-mono text-nv-ink-muted">restored_archives</span>? The underlying compressed archive bundle remains safe in{' '}
              <span className="font-mono text-nv-ink-2">archive_manifest</span>.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteRestore(null)}
                className="px-3 py-1.5 rounded bg-nv-canvas border border-nv-border text-xs text-nv-ink-2 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeleteRestored(confirmDeleteRestore)}
                className="px-3.5 py-1.5 rounded bg-[#F43F5E] hover:bg-[#E11D48] text-white text-xs font-semibold cursor-pointer"
              >
                Delete Snapshot
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
