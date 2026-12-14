import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';
import './runtime.css';

const savedTheme = (() => {
  try {
    return window.localStorage.getItem('himo_theme') === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
})();
document.documentElement.dataset.theme = savedTheme;
const themeMeta = document.querySelector('meta[name="theme-color"]');
if (themeMeta) themeMeta.setAttribute('content', savedTheme === 'light' ? '#F3F2EF' : '#0E0E10');

class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null, info: '' };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error, info) {
    this.setState({ info: (info?.componentStack || '').trim().split('\n').slice(0, 3).join('\n') });
  }
  render() {
    if (this.state.error) {
      return (
        <div className="react-error-screen">
          <div className="react-error-card">
            <h1>Có lỗi hiển thị giao diện</h1>
            <p>{`${this.state.error?.name || 'Error'}: ${this.state.error?.message || 'Vui lòng tải lại trang.'}`}</p>
            {this.state.info && (
              <pre style={{ fontSize: 11, opacity: 0.75, whiteSpace: 'pre-wrap', textAlign: 'left', margin: '10px 0', overflow: 'auto', maxHeight: 120 }}>{this.state.info}</pre>
            )}
            <button type="button" onClick={() => window.location.reload()}>Tải lại trang</button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>,
);
