import { isRouteErrorResponse, Link, useRouteError } from 'react-router';
import { Button } from '@/components/ui/button';

/** Global error boundary of the router: any render/loader error below ends up here. */
export function RouteErrorPage() {
  const error = useRouteError();
  if (import.meta.env.DEV) console.error(error);
  const detail = isRouteErrorResponse(error) ? `${error.status} ${error.statusText}` : null;
  return (
    <div role="alert" className="mx-auto max-w-md space-y-4 py-24 text-center">
      <h1 className="text-2xl font-semibold">Щось пішло не так</h1>
      <p className="text-muted-foreground">
        Сторінка зламалася через неочікувану помилку. Спробуйте оновити її{detail ? ` (${detail})` : ''}.
      </p>
      <div className="flex justify-center gap-2">
        <Button onClick={() => window.location.reload()}>Оновити сторінку</Button>
        <Button variant="outline" render={<Link to="/resources" />}>
          До ресурсів
        </Button>
      </div>
    </div>
  );
}
