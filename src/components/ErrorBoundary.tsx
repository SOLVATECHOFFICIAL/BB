import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { sanitizeUserErrorMessage } from '../utils/errorPopup';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message:
        sanitizeUserErrorMessage(error.message || '') ||
        'A temporary display error occurred. Refresh the page to continue.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('PHANTOM UI error boundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen w-full bg-[#0A0A0F] text-zinc-100 flex items-center justify-center px-4">
          <div className="w-full max-w-md rounded-2xl phantom-panel p-6 space-y-4 text-center">
            <div className="w-11 h-11 rounded-xl bg-rose-500/10 border border-rose-500/25 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-5 h-5 text-rose-400" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h1 className="text-lg font-semibold text-white">Unable to load this view</h1>
              <p className="text-xs text-zinc-400 leading-relaxed break-words">
                {this.state.message}
              </p>
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[42px] inline-flex items-center justify-center gap-2 px-5 py-2 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-xs font-semibold text-white transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Refresh page
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
