import React, { useState } from 'react';
import { LogOut, ShieldAlert, Smartphone } from 'lucide-react';
import { authFetch } from '../../lib/authFetch';
import { getOrCreateDeviceId, getOrCreateSessionId } from '../../lib/deviceId';
import type { DeviceLockState } from '../../hooks/useClientTracker';

interface DeviceLockModalProps {
  lock: DeviceLockState | null;
  onClaimed: () => void;
  onSignOut: () => void;
}

export const DeviceLockModal: React.FC<DeviceLockModalProps> = ({ lock, onClaimed, onSignOut }) => {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (!lock) return null;

  const handleTakeOver = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await authFetch('/api/auth/device/claim', {
        method: 'POST',
        body: JSON.stringify({
          deviceId: getOrCreateDeviceId(),
          sessionId: getOrCreateSessionId(),
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setErr(json.error || 'Could not switch device.');
        return;
      }
      onClaimed();
    } catch {
      setErr('Network error while switching device.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Single Device Session Lock"
    >
      <div className="w-full max-w-md rounded-2xl border border-nv-border bg-nv-surface p-6 text-center space-y-4 shadow-2xl">
        <div className="mx-auto w-12 h-12 rounded-full bg-amber-500/15 border border-amber-500/40 flex items-center justify-center">
          <ShieldAlert className="w-6 h-6 text-amber-500" />
        </div>

        <div className="space-y-1.5">
          <h2 className="text-lg font-bold text-nv-ink">
            {lock.code === 'SESSION_REVOKED_OTHER_DEVICE'
              ? 'Signed Out — Active Elsewhere'
              : lock.code === 'DEVICE_COOLDOWN_LOCKED'
              ? 'Device Switch Limit Reached'
              : 'Account Active on Another Device'}
          </h2>
          <p className="text-xs text-nv-ink-muted leading-relaxed">{lock.error}</p>
        </div>

        <div className="rounded-xl border border-nv-border bg-nv-canvas p-3 text-left text-xs space-y-1">
          <div className="flex items-center gap-1.5 font-semibold text-nv-ink">
            <Smartphone className="w-3.5 h-3.5 text-nv-accent" />
            <span>
              {lock.activeDevice.os} · {lock.activeDevice.browser} ({lock.activeDevice.deviceType})
            </span>
          </div>
          <div className="text-[11px] text-nv-ink-muted font-mono">
            Location: {[lock.activeDevice.city, lock.activeDevice.country].filter(Boolean).join(', ') || 'Unknown'} · Switches (24h): {lock.activeDevice.switches24h}
          </div>
        </div>

        {err && <div className="text-xs text-rose-600 dark:text-rose-400">{err}</div>}

        <div className="flex flex-col sm:flex-row items-center justify-center gap-2 pt-1">
          {lock.allowTakeover && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleTakeOver()}
              className="w-full sm:w-auto h-9 px-4 rounded-lg bg-nv-accent text-white text-xs font-bold cursor-pointer hover:opacity-90 disabled:opacity-50"
            >
              {busy ? 'Switching...' : `Use Here (${lock.switchesRemaining24h} left today)`}
            </button>
          )}
          <button
            type="button"
            onClick={onSignOut}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-lg border border-nv-border bg-nv-canvas text-nv-ink text-xs font-semibold cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </div>
    </div>
  );
};
