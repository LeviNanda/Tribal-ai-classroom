import React, { Suspense, lazy } from 'react';
import { Navigate, Outlet, Route, Routes } from 'react-router-dom';
import { Sprite, useAnimations } from './art.jsx';
import { ToastProvider, ConfirmProvider } from './ui.jsx';
import { clearAuth, getToken } from './api.js';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import ConnectionStatus from './components/ConnectionStatus.jsx';
import Login from './pages/Login.jsx';

// Pages are split so the first screen loads fast on slow connections.
const Home = lazy(() => import('./pages/Home.jsx'));
const Classrooms = lazy(() => import('./pages/Classrooms.jsx'));
const Wizard = lazy(() => import('./pages/Wizard.jsx'));
const Live = lazy(() => import('./pages/Live.jsx'));
const Quiz = lazy(() => import('./pages/Quiz.jsx'));
const Reports = lazy(() => import('./pages/Reports.jsx'));
const Settings = lazy(() => import('./pages/Settings.jsx'));
const Master = lazy(() => import('./pages/Master.jsx'));
const Books = lazy(() => import('./pages/Books.jsx'));
const AiTeacher = lazy(() => import('./pages/AiTeacher.jsx'));
const TextbookLesson = lazy(() => import('./pages/TextbookLesson.jsx'));
const AddChapter = lazy(() => import('./pages/AddChapter.jsx'));

function Protected() {
  if (!getToken()) return <Navigate to="/login" replace />;
  return <Outlet />;
}

const Loading = () => (
  <div className="art-loader" role="status" aria-live="polite">
    {[0, 1, 2].map(i => (
      <svg key={i} className="art-mini-dancer" viewBox="0 0 40 64" aria-hidden="true"><use href="#w-dancer" /></svg>
    ))}
    <span>Loading…</span>
  </div>
);

export default function App() {
  useAnimations();
  // api.js dispatches 'auth:logout' on any 401 (expired/invalid token). Without
  // this listener the stale token stayed in localStorage, Protected() kept
  // passing, and every section rendered empty. Clear it and go to /login.
  React.useEffect(() => {
    const onLogout = () => { clearAuth(); window.location.hash = '#/login'; };
    window.addEventListener('auth:logout', onLogout);
    return () => window.removeEventListener('auth:logout', onLogout);
  }, []);
  return (
    <ErrorBoundary>
      <ToastProvider>
        <ConfirmProvider>
          <Sprite />
          <ConnectionStatus />
          <Suspense fallback={<Loading />}>
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route element={<Protected />}>
                <Route path="/home" element={<Home />} />
                <Route path="/classes" element={<Classrooms />} />
                <Route path="/classes/new/:step" element={<Wizard />} />
                <Route path="/live/:id" element={<Live />} />
                <Route path="/quiz" element={<Quiz />} />
                <Route path="/quiz/:mid/:cid" element={<Quiz />} />
                <Route path="/reports" element={<Reports />} />
                <Route path="/master" element={<Master />} />
                <Route path="/books" element={<Books />} />
                <Route path="/ai-teacher" element={<AiTeacher />} />
                <Route path="/textbook-lesson/:sid" element={<TextbookLesson />} />
                <Route path="/add-chapter" element={<AddChapter />} />
                <Route path="/settings" element={<Settings />} />
                <Route path="*" element={<Navigate to="/home" replace />} />
              </Route>
            </Routes>
          </Suspense>
        </ConfirmProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}
