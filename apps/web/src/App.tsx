import { useQuery } from '@tanstack/react-query';

interface Health {
  status: 'ok';
  time: string;
}

/** Temporary landing page for step 1: proves web → /api → api wiring. Replaced by the router later. */
export function App() {
  const health = useQuery({
    queryKey: ['health'],
    queryFn: async (): Promise<Health> => {
      const res = await fetch('/api/health');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
  });

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-4 p-6">
      <h1 className="text-2xl font-semibold">Бронювання ресурсів</h1>
      <section
        data-testid="api-status"
        className="rounded-lg border border-slate-200 p-4 shadow-sm"
        aria-live="polite"
      >
        {health.isPending && <p className="text-slate-500">Перевіряємо API…</p>}
        {health.isError && (
          <p className="text-red-600">API недоступне: {health.error.message}</p>
        )}
        {health.isSuccess && (
          <p className="text-emerald-700">
            API працює · {new Date(health.data.time).toLocaleString('uk-UA')}
          </p>
        )}
      </section>
    </main>
  );
}
