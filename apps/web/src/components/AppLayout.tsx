import { useQueryClient } from '@tanstack/react-query';
import { CalendarClock, LogOut } from 'lucide-react';
import { useRef } from 'react';
import { Navigate, NavLink, Outlet, useLocation } from 'react-router';
import { authLogout } from '@/api/generated/auth/auth';
import { sessionStore } from '@/api/http';
import { useSession } from '@/auth/useSession';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

const navClass = ({ isActive }: { isActive: boolean }) =>
  cn('rounded-md px-3 py-1.5 text-sm font-medium transition-colors', isActive ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground');

/** Signed-in area: header + page. Anonymous visitors are sent to /login and come back afterwards. */
export function AppLayout() {
  const session = useSession();
  const location = useLocation();
  const queryClient = useQueryClient();
  // Explicit logout: no "come back here" for whoever signs in next (unlike an expired session).
  const loggedOut = useRef(false);

  if (session.status === 'loading') {
    return (
      <div className="mx-auto max-w-5xl space-y-4 p-6" aria-busy="true">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (session.status === 'anonymous') {
    return <Navigate to="/login" replace state={loggedOut.current ? null : { from: location.pathname + location.search }} />;
  }

  const logout = async () => {
    await authLogout().catch(() => undefined);
    loggedOut.current = true;
    sessionStore.signOut();
    queryClient.clear();
  };

  return (
    <div className="min-h-dvh bg-background">
      <header className="border-b">
        <div className="mx-auto flex max-w-5xl items-center gap-4 px-4 py-3">
          <NavLink to="/resources" className="flex items-center gap-2 font-semibold">
            <CalendarClock className="size-5" aria-hidden />
            Бронювання
          </NavLink>
          <nav className="flex gap-1">
            <NavLink to="/resources" className={navClass}>
              Ресурси
            </NavLink>
            <NavLink to="/bookings" className={navClass}>
              Мої бронювання
            </NavLink>
            {session.user.role === 'ADMIN' && (
              <NavLink to="/admin" className={navClass}>
                Адмінка
              </NavLink>
            )}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <span className="hidden text-sm text-muted-foreground sm:inline" data-testid="current-user">
              {session.user.email}
            </span>
            <Button variant="ghost" size="sm" onClick={logout}>
              <LogOut aria-hidden />
              Вийти
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}
