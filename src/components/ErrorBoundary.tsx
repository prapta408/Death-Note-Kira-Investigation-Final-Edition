import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = { hasError: false, message: '' };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Unexpected rendering error.',
    };
  }

  public componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Death Note UI error:', error, info);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleHardReset = async () => {
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
      try {
        window.localStorage.removeItem('kira_inv_active_session');
        window.localStorage.removeItem('kira_inv_last_live');
      } catch {
        // ignore storage errors
      }
    } finally {
      window.location.reload();
    }
  };

  public render() {
    if (!this.state.hasError) {
      return this.props.children;
    }
    return (
      <div className="flex min-h-[100dvh] w-full items-center justify-center bg-[#060609] p-6 text-[#E4E4E7]">
        <div className="w-full max-w-sm space-y-4 rounded-xl border border-[#C81E2B]/55 bg-[#0C0D12] p-6 text-center shadow-[0_0_40px_rgba(200,30,43,0.28)]">
          <h1 className="font-display text-2xl font-bold text-white">Death Note</h1>
          <p className="text-xs leading-relaxed text-[#CBD0DA]">
            The game hit a temporary display glitch. Tap below to reload cleanly.
          </p>
          {this.state.message && (
            <p className="truncate rounded border border-white/10 bg-black/50 px-3 py-2 font-mono text-[10px] text-[#FF9EA6]">
              {this.state.message}
            </p>
          )}
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={this.handleReload}
              className="dn-btn-crimson h-11 w-full rounded-lg text-xs font-bold uppercase tracking-wider text-white"
            >
              Reload Game
            </button>
            <button
              type="button"
              onClick={() => void this.handleHardReset()}
              className="h-10 w-full rounded-lg border border-white/15 bg-black/50 text-[11px] font-semibold uppercase tracking-wider text-[#CBD0DA] hover:text-white"
            >
              Clear Cache &amp; Reload
            </button>
          </div>
        </div>
      </div>
    );
  }
}
