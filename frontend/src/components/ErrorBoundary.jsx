import React from 'react';

/** Catches render errors so one broken screen never blanks the whole app. */
export default class ErrorBoundary extends React.Component {
  state = { error: null };

  static getDerivedStateFromError(error) { return { error }; }

  componentDidCatch(error, info) {
    // eslint-disable-next-line no-console
    console.error('UI error:', error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="card" style={{ margin: 24, maxWidth: 560 }}>
          <h2>Something went wrong</h2>
          <p className="sub">This screen hit an unexpected error. Your saved data is safe.</p>
          <button className="btn" onClick={() => { this.setState({ error: null }); window.location.hash = '#/home'; }}>
            Back to home
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
