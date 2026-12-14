import { Component } from 'react';

/**
 * Evita la pantalla en blanco si algo falla al mostrar la página. También cubre el caso de una pestaña abierta
 * antes de una actualización: sus archivos ya no existen y al recargar llega la versión nueva.
 */
export default class ErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main role="alert" style={{ maxWidth: '32rem', margin: '20vh auto', padding: '1.5rem', textAlign: 'center' }}>
        <h1 style={{ fontSize: '1.5rem' }}>No pudimos mostrar esta página</h1>
        <p style={{ margin: '1rem 0' }}>Puede que haya una versión nueva o que fallara la conexión. Lo que ya se guardó no se pierde.</p>
        <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>Recargar</button>
      </main>
    );
  }
}
