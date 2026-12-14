import { EventStreamContentType, fetchEventSource } from '@microsoft/fetch-event-source';
import { useEffect, useRef, useState } from 'react';
import { refreshAccessToken, sessionStore } from '@/api/http';

export interface BookingEvent {
  type: 'created' | 'cancelled' | 'rescheduled';
  bookingId: string;
  resourceId: string;
  startAt: string;
  endAt: string;
  previous?: { startAt: string; endAt: string };
}

class FatalStreamError extends Error {}

/** fetch with the current access token; one refresh + retry on 401 (same rule as apiFetch). */
async function authorizedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const withToken = (token: string | null) => {
    const headers = new Headers(init?.headers);
    if (token) headers.set('Authorization', `Bearer ${token}`);
    return fetch(input, { ...init, headers, credentials: 'same-origin' });
  };
  const res = await withToken(sessionStore.accessToken());
  if (res.status !== 401) return res;
  const token = await refreshAccessToken();
  return token ? withToken(token) : res;
}

/**
 * Live booking changes of one resource over SSE. EventSource cannot send an Authorization
 * header, so this uses a fetch-based client. On every (re)connect `onEvent(null)` is called:
 * events may have been missed while disconnected, so the caller should refetch.
 */
export function useBookingEvents(resourceId: string | undefined, onEvent: (event: BookingEvent | null) => void): boolean {
  const [live, setLive] = useState(false);
  const handler = useRef(onEvent);
  handler.current = onEvent;

  useEffect(() => {
    if (!resourceId) return;
    const ctrl = new AbortController();
    void fetchEventSource(`/api/events/bookings?resourceId=${encodeURIComponent(resourceId)}`, {
      signal: ctrl.signal,
      openWhenHidden: true,
      fetch: authorizedFetch,
      async onopen(res) {
        if (res.ok && res.headers.get('content-type')?.includes(EventStreamContentType)) {
          setLive(true);
          handler.current(null);
          return;
        }
        // 4xx other than a transient 429: retrying will not help
        if (res.status >= 400 && res.status < 500 && res.status !== 429) throw new FatalStreamError(`SSE ${res.status}`);
        throw new Error(`SSE ${res.status}`);
      },
      onmessage(msg) {
        if (msg.event === 'booking') handler.current(JSON.parse(msg.data) as BookingEvent);
      },
      onclose() {
        setLive(false);
        throw new Error('SSE closed'); // reconnect
      },
      onerror(err) {
        setLive(false);
        if (err instanceof FatalStreamError) throw err;
        return 5000; // retry in 5 s
      },
    }).catch(() => setLive(false));
    return () => {
      ctrl.abort();
      setLive(false);
    };
  }, [resourceId]);

  return live;
}
