import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  errorMessage: string;
}

function isStaleChunkError(message: string): boolean {
  const m = (message || '').toLowerCase();
  return (
    m.includes('failed to fetch dynamically imported module') ||
    m.includes('importing a module script failed') ||
    m.includes('error loading dynamically imported module') ||
    m.includes('chunkloaderror') ||
    m.includes('loading chunk')
  );
}

function tryAutoReloadForStaleChunk(): boolean {
  try {
    const key = 'nv_chunk_reload_at';
    const last = Number(window.sessionStorage.getItem(key) || '0');
    if (Date.now() - last > 15_000) {
      window.sessionStorage.setItem(key, String(Date.now()));
      window.location.reload();
      return true;
    }
  } catch {
    // ignore storage errors
  }
  return false;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected workstation rendering error.',
    };
  }

  override componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[Indus Equity Desk] Boundary caught error:', error, info.componentStack);
    if (isStaleChunkError(error?.message || '')) {
      tryAutoReloadForStaleChunk();
    }
  }

  override render() {
    if (this.state.hasError) {
      const chunkErr = isStaleChunkError(this.state.errorMessage);
      return (
        <div className="min-h-screen bg-nv-canvas text-nv-ink flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-nv-surface border border-nv-border rounded-lg p-6 space-y-4">
            <div className="flex items-center gap-3 text-nv-negative">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h1 className="text-base font-semibold font-display">
                {chunkErr ? 'App Update Ready' : 'Workstation Recovery Mode'}
              </h1>
            </div>
            <p className="text-sm text-nv-ink-muted leading-relaxed break-words">
              {chunkErr
                ? 'A newer version of Indus Equity Desk was deployed while this tab was open. Reload to fetch the latest modules.'
                : this.state.errorMessage}
            </p>
            <button
              type="button"
              onClick={() => {
                if (chunkErr) {
                  window.location.reload();
                } else {
                  this.setState({ hasError: false, errorMessage: '' });
                }
              }}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-nv-primary hover:bg-nv-primary-hover text-nv-on-primary rounded-md transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {chunkErr ? 'Reload Latest Version' : 'Reload Workstation View'}
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
