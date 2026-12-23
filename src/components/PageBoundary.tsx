/**
 * Keeps a rendering error on one page from blanking the whole window (TASK 050):
 * the sidebar stays usable and the page can be retried. Resets when the page changes.
 */
import { Component, type ReactNode } from 'react';
import { IconAlert } from './Icons';

interface Props { page: string; children: ReactNode }
interface State { error: Error | null; page: string }

export default class PageBoundary extends Component<Props, State> {
  state: State = { error: null, page: this.props.page };

  static getDerivedStateFromError(error: Error): Partial<State> { return { error }; }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.page !== state.page ? { error: null, page: props.page } : null;
  }

  componentDidCatch(error: Error): void { console.error('ATMOS page error:', error); }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="page">
        <div className="empty-state page-error" role="alert">
          <div className="empty-state-icon"><IconAlert size={26} /></div>
          <div className="empty-state-title">This page couldn’t be shown</div>
          <p className="empty-state-desc">Your wallpaper and effects keep running. Try again, or open another page from the sidebar.</p>
          <button className="btn-primary" onClick={() => this.setState({ error: null })}>Try again</button>
          <details className="page-error-detail">
            <summary>Details</summary>
            <code>{this.state.error.message || String(this.state.error)}</code>
          </details>
        </div>
      </div>
    );
  }
}
