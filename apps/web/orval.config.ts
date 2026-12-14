import { defineConfig } from 'orval';

/**
 * Typed API client generated from the API's OpenAPI document:
 *   pnpm --filter api openapi:export   (writes ./openapi.json)
 *   pnpm --filter web api:generate     (writes ./src/api/generated)
 * Every request goes through `apiFetch` (access token, one shared refresh on 401).
 */
export default defineConfig({
  booking: {
    input: { target: './openapi.json' },
    output: {
      mode: 'tags-split',
      target: './src/api/generated/endpoints.ts',
      schemas: './src/api/generated/model',
      client: 'react-query',
      httpClient: 'fetch',
      clean: true,
      override: {
        mutator: { path: './src/api/http.ts', name: 'apiFetch' },
        // The mutator throws ApiError on non-2xx, so functions resolve to the body itself.
        fetch: { includeHttpResponseReturnType: false },
        query: { useInfinite: true, useInfiniteQueryParam: 'cursor' },
      },
    },
  },
});
