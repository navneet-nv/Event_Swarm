import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router/dom';
import { ErrorBoundary } from './app/ErrorBoundary';
import { createRouter } from './app/router';
import { report, startReports } from './lib/reports';
import './index.css';

const container = document.getElementById('root');
if (!container) throw new Error('index.html has no #root element');

startReports(import.meta.env['VITE_SENTRY_DSN']);
createRoot(container, { onUncaughtError: report, onCaughtError: report }).render(
  <StrictMode>
    <ErrorBoundary>
      <RouterProvider router={createRouter()} onError={report} />
    </ErrorBoundary>
  </StrictMode>,
);
