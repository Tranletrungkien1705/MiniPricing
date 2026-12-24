import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './vinacore-ui/styles/vinacore-responsive.css';
import './styles.css';
import './dash.css';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
