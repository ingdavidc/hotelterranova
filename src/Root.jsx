import { lazy, Suspense } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import App from './App.jsx';
import ErrorBoundary from './ErrorBoundary.jsx';
import { SiteContentProvider } from './context/SiteContentProvider.jsx';
import { AdminProvider } from './admin/AdminProvider.jsx';

const AdminRoutes = lazy(() => import('./admin/AdminRoutes.jsx'));

export default function Root() {
  return (
    <ErrorBoundary>
    <SiteContentProvider>
      <AdminProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<App />} />
            <Route path="/admin/*" element={
              <Suspense fallback={<p role="status">Cargando el panel…</p>}>
                <AdminRoutes />
              </Suspense>
            } />
          </Routes>
        </BrowserRouter>
      </AdminProvider>
    </SiteContentProvider>
    </ErrorBoundary>
  );
}
