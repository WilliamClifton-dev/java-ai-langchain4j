import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useEffect, useState, type PropsWithChildren } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';

import { AuthProvider, useAuth } from './auth/AuthContext';
import { ProtectedRoute } from './auth/ProtectedRoute';
import { AppShell } from './components/AppShell';
import { AuthPage } from './pages/AuthPage';
import { HomePage } from './pages/HomePage';
import { ProfilePage } from './pages/ProfilePage';
import { AssessmentPage } from './pages/AssessmentPage';
import { PlanPage } from './pages/PlanPage';
import { TrackingPage } from './pages/TrackingPage';
import { WeeklyReviewPage } from './pages/WeeklyReviewPage';
import { CoachPage } from './pages/CoachPage';
import { AdminLayout } from './admin/AdminLayout';
import { FoodsPage } from './admin/FoodsPage';

export function App() {
  return <BrowserRouter><AuthProvider><AccountRoutes /></AuthProvider></BrowserRouter>;
}

function SessionQueries({ children }: PropsWithChildren) {
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: { queries: { staleTime: 30_000, retry: false } },
  }));
  useEffect(() => () => { queryClient.clear(); }, [queryClient]);
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

function AccountRoutes() {
  const { session } = useAuth();

  return (
    <SessionQueries key={session?.user.id ?? 'anonymous'}>
        <Routes>
          <Route path="/login" element={<AuthPage mode="login" />} />
          <Route path="/register" element={<AuthPage mode="register" />} />
          <Route element={<ProtectedRoute />}>
            <Route path="admin" element={<AdminLayout />}>
              <Route path="foods" element={<FoodsPage />} />
            </Route>
            <Route element={<AppShell />}>
              <Route index element={<HomePage />} />
              <Route path="profile" element={<ProfilePage />} />
              <Route path="assessment" element={<AssessmentPage />} />
              <Route path="plan" element={<PlanPage />} />
              <Route path="tracking" element={<TrackingPage />} />
              <Route path="review" element={<WeeklyReviewPage />} />
              <Route path="coach" element={<CoachPage />} />
            </Route>
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
    </SessionQueries>
  );
}
