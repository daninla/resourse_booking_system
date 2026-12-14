import { useCallback } from 'react';
import { useSearchParams } from 'react-router';

/**
 * A string kept in the URL query (survives reloads, can be shared). Setting the default value
 * removes the parameter; updates replace the history entry instead of piling up.
 */
export function useSearchParamState<T extends string = string>(key: string, fallback: T = '' as T): [T, (value: T) => void] {
  const [params, setParams] = useSearchParams();
  const value = (params.get(key) ?? fallback) as T;
  const set = useCallback(
    (next: T) =>
      setParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          if (next === fallback || next === '') p.delete(key);
          else p.set(key, next);
          return p;
        },
        { replace: true },
      ),
    [key, fallback, setParams],
  );
  return [value, set];
}
