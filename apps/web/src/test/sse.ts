import { http, HttpResponse } from 'msw';
import { server } from './server';

/**
 * MSW handler for GET /api/events/bookings that keeps the stream open; `push` sends an event to
 * every connected client, as the API does after a booking change.
 */
export function mockBookingEvents() {
  const clients = new Set<ReadableStreamDefaultController<Uint8Array>>();
  const encoder = new TextEncoder();
  server.use(
    http.get('/api/events/bookings', () => {
      let ctrl!: ReadableStreamDefaultController<Uint8Array>;
      const stream = new ReadableStream<Uint8Array>({
        start: (c) => {
          ctrl = c;
          clients.add(c);
          // The first chunk lets fetch() resolve with the response headers.
          c.enqueue(encoder.encode(': connected\n\n'));
        },
        cancel: () => void clients.delete(ctrl),
      });
      return new HttpResponse(stream, { headers: { 'Content-Type': 'text/event-stream' } });
    }),
  );
  return {
    connected: () => clients.size,
    push(data: object) {
      for (const c of clients) c.enqueue(encoder.encode(`event: booking\ndata: ${JSON.stringify(data)}\n\n`));
    },
  };
}
