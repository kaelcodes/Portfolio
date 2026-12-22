import { Component, type ReactNode } from "react";

export class WorkspaceBoundary extends Component<
  { children: ReactNode; onBack: () => void },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return (
        <main className="container">
          <p role="alert" className="msg msg-error">The account workspace is unavailable in this build.</p>
          <button className="btn" type="button" onClick={this.props.onBack}>Return to local workspace</button>
        </main>
      );
    }
    return this.props.children;
  }
}
