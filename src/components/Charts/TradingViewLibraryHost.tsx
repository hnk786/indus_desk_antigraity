import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ExternalLink, Info, Loader2, RefreshCw } from 'lucide-react';
import type { ChartInterval } from '../../types/market';

interface TradingViewLibraryHostProps {
  symbol: string;
  interval: ChartInterval;
  isDark: boolean;
  onFallbackToNative: () => void;
}

declare global {
  interface Window {
    TradingView?: {
      widget: new (options: Record<string, unknown>) => {
        remove: () => void;
      };
    };
    Datafeeds?: {
      UDFCompatibleDatafeed: new (datafeedURL: string, updateFrequency?: number) => unknown;
    };
  }
}

function mapIntervalToTvResolution(interval: ChartInterval): string {
  switch (interval) {
    case '1m':
      return '1';
    case '3m':
      return '3';
    case '5m':
      return '5';
    case '15m':
      return '15';
    case '30m':
      return '30';
    case '75m':
      return '75';
    case '1h':
      return '60';
    case '2h':
      return '120';
    case '4h':
      return '240';
    case '1w':
      return '1W';
    case '1M':
      return '1M';
    default:
      return '1D';
  }
}

function loadScriptOnce(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Unable to load ${src}`));
    document.head.appendChild(script);
  });
}

export const TradingViewLibraryHost: React.FC<TradingViewLibraryHostProps> = ({
  symbol,
  interval,
  isDark,
  onFallbackToNative,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = useState<'checking' | 'ready' | 'missing' | 'error'>('checking');
  const [udfHealth, setUdfHealth] = useState<{
    resolutions: string[];
    expectedPath: string;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const checkAndBoot = async () => {
    setStatus('checking');
    setErrorMsg(null);
    try {
      const [statusResp, configResp] = await Promise.all([
        fetch('/api/tv/status'),
        fetch('/api/tv/config'),
      ]);
      const statusJson = await statusResp.json();
      const configJson = await configResp.json();
      setUdfHealth({
        resolutions: Array.isArray(configJson?.supported_resolutions)
          ? configJson.supported_resolutions
          : ['1', '5', '15', '30', '60', '1D', '1W', '1M'],
        expectedPath:
          statusJson?.expectedBundlePath ??
          'public/charting_library/charting_library.standalone.js',
      });

      if (!statusJson?.tvLibraryAvailable) {
        setStatus('missing');
        return;
      }

      await loadScriptOnce('/charting_library/charting_library.standalone.js');
      await loadScriptOnce('/charting_library/datafeeds/udf/dist/bundle.js');

      if (!window.TradingView?.widget || !window.Datafeeds?.UDFCompatibleDatafeed) {
        throw new Error('TradingView charting_library or UDF bundle did not expose global constructors.');
      }

      setStatus('ready');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to boot TradingView Library.');
      setStatus('error');
    }
  };

  useEffect(() => {
    void checkAndBoot();
  }, []);

  useEffect(() => {
    if (status !== 'ready' || !containerRef.current || !window.TradingView?.widget || !window.Datafeeds?.UDFCompatibleDatafeed) {
      return;
    }

    const widget = new window.TradingView.widget({
      symbol,
      interval: mapIntervalToTvResolution(interval),
      container: containerRef.current,
      datafeed: new window.Datafeeds.UDFCompatibleDatafeed('/api/tv', 15000),
      library_path: '/charting_library/',
      locale: 'en',
      theme: isDark ? 'dark' : 'light',
      timezone: 'Asia/Kolkata',
      autosize: true,
      enabled_features: ['study_templates', 'side_toolbar_in_fullscreen_mode', 'header_in_fullscreen_mode'],
      disabled_features: [],
    });

    return () => {
      try {
        widget.remove();
      } catch {
        // ignore cleanup errors
      }
    };
  }, [status, symbol, interval, isDark]);

  if (status === 'ready') {
    return <div ref={containerRef} className="w-full h-full min-h-[560px]" />;
  }

  return (
    <div className="h-full min-h-[520px] flex items-center justify-center p-6 bg-nv-canvas">
      <div className="max-w-xl w-full bg-nv-surface border border-nv-border rounded-lg p-5 space-y-4">
        <div className="flex items-start gap-3">
          {status === 'checking' ? (
            <Loader2 className="w-5 h-5 text-nv-accent animate-spin shrink-0 mt-0.5" />
          ) : (
            <Info className="w-5 h-5 text-nv-accent shrink-0 mt-0.5" />
          )}
          <div>
            <h3 className="text-sm font-semibold text-nv-ink">
              Official Broker TradingView Advanced Charts — Drop-In Ready
            </h3>
            <p className="text-xs text-nv-ink-muted mt-1 leading-relaxed">
              Your backend **TradingView UDF Datafeed** (`/api/tv/*`) is already live and serving real NSE OHLCV, Nifty 500 symbol search, and Bulk Deal / Reg-30 chart marks. To activate TradingView&apos;s proprietary broker library binary, place your licensed bundle into:
            </p>
          </div>
        </div>

        <div className="bg-nv-canvas border border-nv-border rounded px-3 py-2 font-mono text-[11px] text-nv-ink">
          {udfHealth?.expectedPath ?? 'public/charting_library/charting_library.standalone.js'}
        </div>

        <div className="space-y-1.5 text-xs text-nv-ink-muted">
          <div className="flex items-center gap-2 text-nv-positive">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>Live UDF Feed active: `/api/tv/config`, `/api/tv/symbols`, `/api/tv/search`, `/api/tv/history`, `/api/tv/marks`</span>
          </div>
          {udfHealth && (
            <div className="text-[11px] text-nv-ink-subtle pl-5 num">
              Supported resolutions: {udfHealth.resolutions.join(', ')} · Timezone: Asia/Kolkata
            </div>
          )}
          {errorMsg && (
            <div className="text-[11px] text-nv-negative pl-5">{errorMsg}</div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-nv-border">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onFallbackToNative}
              className="px-3.5 py-1.5 text-xs font-medium text-white bg-nv-accent hover:bg-nv-accent-hover rounded cursor-pointer whitespace-nowrap"
            >
              Use KLineCharts Pro Engine Now
            </button>
            <button
              type="button"
              onClick={() => void checkAndBoot()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-nv-ink bg-nv-canvas hover:bg-nv-surface-hover border border-nv-border rounded cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Re-check Bundle
            </button>
          </div>
          <a
            href="https://www.tradingview.com/HTML5-stock-forex-bitcoin-charting-library/"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-[11px] text-nv-accent hover:underline whitespace-nowrap"
          >
            Request Free TV Library License
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>
    </div>
  );
};
