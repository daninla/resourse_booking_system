import { setupServer } from 'msw/node';

/** MSW server; each test registers the handlers it needs with server.use(...). */
export const server = setupServer();
