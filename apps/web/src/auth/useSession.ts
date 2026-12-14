import { useSyncExternalStore } from 'react';
import { sessionStore, type Session } from '@/api/http';

export function useSession(): Session {
  return useSyncExternalStore(sessionStore.subscribe, sessionStore.get);
}
