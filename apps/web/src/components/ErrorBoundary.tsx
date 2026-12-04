import { Component, type ErrorInfo, type ReactNode } from 'react';
import { TriangleAlert } from 'lucide-react';
import { useI18n } from '../i18n.ts';
import { navigate } from '../lib/router.ts';

interface Props {
  children: ReactNode;
  /** What stands in for the part that broke; `retry` draws it again. */
  fallback: (error: Error, retry: () => void) => ReactNode;
  /** When this changes (another screen), whatever broke the last one is left behind. */
  resetKey?: string;
}

interface State {
  error?: Error;
  key?: string;
}

/**
 * Keeps a part of the app that fails to draw (a link someone made up, a timetable that says
 * something the screen did not expect) from taking the whole app with it: without this,
 * React takes every screen down and leaves a blank page with no way out but closing the app.
 * The part alone is replaced by `fallback`; the map, the tabs and the trip being followed
 * carry on.
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { key: this.props.resetKey };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  static getDerivedStateFromProps(props: Props, state: State): State | null {
    return props.resetKey !== state.key ? { error: undefined, key: props.resetKey } : null;
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // For whoever looks at the phone's log (chrome://inspect); nothing is sent anywhere.
    console.error('A part of the app could not be drawn:', error, info.componentStack);
  }

  private readonly retry = () => this.setState({ error: undefined });

  override render(): ReactNode {
    const { error } = this.state;
    return error ? this.props.fallback(error, this.retry) : this.props.children;
  }
}

/** A screen could not be drawn: said so, with a way to try again and a way out. */
export function ScreenError({ retry }: { retry: () => void }) {
  const t = useI18n();
  return (
    <div className="screen-error" role="alert">
      <TriangleAlert size={28} aria-hidden />
      <p className="strong">{t.t('error.title')}</p>
      <p className="muted">{t.t('error.text')}</p>
      <div className="screen-error__actions">
        <button
          type="button"
          className="button button--primary"
          onClick={() => {
            navigate('plan');
            retry();
          }}
        >
          {t.t('error.home')}
        </button>
        <button type="button" className="button" onClick={retry}>
          {t.t('retry')}
        </button>
      </div>
    </div>
  );
}

/** An address that leads nowhere (a line, a stop or a bus that is not in this timetable). */
export function NotFound() {
  const t = useI18n();
  return (
    <div className="screen-error" role="status">
      <p className="muted">{t.t('notFound')}</p>
      <div className="screen-error__actions">
        <button type="button" className="button button--primary" onClick={() => navigate('plan')}>
          {t.t('error.home')}
        </button>
      </div>
    </div>
  );
}
