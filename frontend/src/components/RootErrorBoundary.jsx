import { Component } from 'react'

/**
 * Prevents a single render/contract error from blanking the whole app.
 */
export class RootErrorBoundary extends Component {
  state = { hasError: false, message: '' }

  static getDerivedStateFromError(err) {
    return {
      hasError: true,
      message: err?.message ? String(err.message) : String(err),
    }
  }

  componentDidCatch(err, info) {
    console.error('[RootErrorBoundary]', err, info)
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="app root-error-boundary" role="alert">
          <h1 className="section-title">UI error</h1>
          <p>The app hit an unexpected error but stayed loaded.</p>
          <pre className="root-error-boundary__pre">{this.state.message}</pre>
          <button
            type="button"
            className="btn-primary"
            onClick={() => this.setState({ hasError: false, message: '' })}
          >
            Try again
          </button>
        </div>
      )
    }
    return this.props.children
  }
}
