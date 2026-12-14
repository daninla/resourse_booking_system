import { Link } from 'react-router';

export function NotFoundPage() {
  return (
    <div className="py-16 text-center">
      <h1 className="text-2xl font-semibold">Сторінку не знайдено</h1>
      <Link to="/resources" className="mt-4 inline-block underline underline-offset-4">
        До ресурсів
      </Link>
    </div>
  );
}
