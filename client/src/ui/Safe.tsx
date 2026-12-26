// When a part of the screen breaks, the rest goes on. The game runs on the laptop, so seat and chips are never in danger.
import { Component, type ReactNode } from 'react';

/** `onBreak`: what to do instead of showing the message. */
export class Safe extends Component<{ children: ReactNode; onBreak?: () => void }, { broken: boolean }> {
  state = { broken: false };
  private again = 0;
  static getDerivedStateFromError(): { broken: boolean } { return { broken: true }; }
  componentDidCatch(e: unknown): void {
    console.error(e);
    // Often the next state of the game is fine again, so it tries by itself.
    if (this.props.onBreak) this.props.onBreak(); else this.again = window.setTimeout(() => this.setState({ broken: false }), 3000);
  }
  componentWillUnmount(): void { clearTimeout(this.again); }
  render(): ReactNode {
    if (!this.state.broken) return this.props.children;
    return this.props.onBreak ? null : <div className="oops" role="alert"><b>Something went wrong on this screen</b><p>Your seat and your chips are safe.</p><button className="btn gold big" onClick={() => location.reload()}>Reload</button></div>;
  }
}
