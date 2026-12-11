import { Suspense } from 'react';
import { RouterProvider } from 'react-router-dom';
import { router } from '@/app/router';
import { ConfigError } from '@/components/shared/ConfigError';
import { ErrorBoundary } from '@/components/shared/ErrorBoundary';
import { AuthProvider } from '@/features/auth/AuthProvider';
import { isSupabaseConfigured } from '@/services/supabase';

function RouteFallback() {
  return (
    <div role="status" className="grid min-h-screen place-items-center bg-background text-sm text-muted-foreground">
      Loading…
    </div>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      {isSupabaseConfigured ? (
        <AuthProvider>
          <Suspense fallback={<RouteFallback />}>
            <RouterProvider router={router} />
          </Suspense>
        </AuthProvider>
      ) : (
        <ConfigError />
      )}
    </ErrorBoundary>
  );
}
