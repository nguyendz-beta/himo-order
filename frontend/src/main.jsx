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
if (themeMeta) themeMeta.setAttribute('content', savedTheme === 'light' ? '#F2EEE4' : '#0E0E10');

createRoot(document.getElementById('root')).render(<App />);
