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
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="react-error-screen">
          <div className="react-error-card">
            <h1>Có lỗi hiển thị giao diện</h1>
            <p>{this.state.error?.message || 'Vui lòng tải lại trang.'}</p>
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
