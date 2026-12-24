import { Component } from 'react';

export class ErrorBoundary extends Component {
    constructor(props) {
        super(props);
        this.state = { error: null };
    }

    static getDerivedStateFromError(error) {
        return { error };
    }

    componentDidCatch(error, info) {
        console.error('Unhandled portal error:', error, info?.componentStack);
    }

    render() {
        if (this.state.error) {
            return (
                <div className="portal-app">
                    <div className="portal-signed-out" role="alert">
                        <h1>Something went wrong</h1>
                        <p className="portal-muted">
                            An unexpected error interrupted this page. Reload to try again.
                        </p>
                        <button
                            type="button"
                            className="portal-button"
                            onClick={() => window.location.reload()}
                        >
                            Reload page
                        </button>
                    </div>
                </div>
            );
        }

        return this.props.children;
    }
}

export default ErrorBoundary;
