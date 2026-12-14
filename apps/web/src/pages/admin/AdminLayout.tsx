import { ShieldAlert } from 'lucide-react';
import { NavLink, Outlet } from 'react-router';
import { useSession } from '@/auth/useSession';
import { cn } from '@/lib/utils';

const TABS = [
  { to: '/admin/resources', label: 'Ресурси' },
  { to: '/admin/bookings', label: 'Бронювання' },
  { to: '/admin/report', label: 'Звіт завантаження' },
  { to: '/admin/audit', label: 'Журнал дій' },
];

/**
 * Admin area, guarded at the routing level: a USER never renders (or fetches) admin pages.
 * The API checks the role again on every request (@Roles('ADMIN')).
 */
export function AdminLayout() {
  const session = useSession();
  if (session.status !== 'authenticated') return null; // AppLayout handles loading / anonymous
  if (session.user.role !== 'ADMIN') {
    return (
      <div role="alert" className="mx-auto max-w-md space-y-3 py-16 text-center">
        <ShieldAlert className="mx-auto size-10 text-muted-foreground" aria-hidden />
        <h1 className="text-2xl font-semibold">Доступ заборонено</h1>
        <p className="text-muted-foreground">Цей розділ доступний лише адміністраторам.</p>
      </div>
    );
  }
  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">Адміністрування</h1>
        <nav className="flex flex-wrap gap-1 rounded-lg bg-muted p-1" aria-label="Розділи адмінки">
          {TABS.map((t) => (
            <NavLink
              key={t.to}
              to={t.to}
              className={({ isActive }) =>
                cn('rounded-md px-3 py-1 text-sm font-medium transition-colors', isActive ? 'bg-background shadow-sm' : 'text-muted-foreground hover:text-foreground')
              }
            >
              {t.label}
            </NavLink>
          ))}
        </nav>
      </div>
      <Outlet />
    </section>
  );
}
