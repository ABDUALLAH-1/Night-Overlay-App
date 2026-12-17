import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';

interface Props {
  moduleId: string;
  /** Translated module name. */
  title: string;
  failedText: string;
  closeText: string;
  /** Changing this clears the error (the module was closed or reopened). */
  resetKey: unknown;
  onClose: () => void;
  children: ReactNode;
}

interface State {
  failed: boolean;
  resetKey: unknown;
}

/**
 * One per module: a crash shows a small notice for that module only and the
 * rest of the overlay keeps running. Reopening the module tries again.
 */
export class ModuleErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, resetKey: this.props.resetKey };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    if (props.resetKey !== state.resetKey) return { failed: false, resetKey: props.resetKey };
    return null;
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[NightOS] Module "${this.props.moduleId}" crashed:`, error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="fixed bottom-6 left-6 z-[10050] pointer-events-auto flex max-w-sm items-start gap-3 rounded-xl border border-red-500/30 bg-[#0b0e14]/95 px-4 py-3 text-white shadow-2xl backdrop-blur">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-red-400" />
        <div className="min-w-0 flex-1">
          <div className="text-xs font-bold">{this.props.title}</div>
          <div className="mt-0.5 text-[11px] text-zinc-400">{this.props.failedText}</div>
        </div>
        <button
          type="button"
          onClick={() => {
            this.setState({ failed: false });
            this.props.onClose();
          }}
          className="rounded-md border border-white/10 px-2 py-1 text-[10px] text-zinc-300 hover:text-white"
        >
          {this.props.closeText}
        </button>
      </div>
    );
  }
}
