import { refreshAccessToken, sessionStore } from '@/api/http';

/** On page load the access token is gone (memory only): restore the session from the refresh cookie. */
export async function restoreSession(): Promise<void> {
  const token = await refreshAccessToken();
  if (!token && sessionStore.get().status === 'loading') sessionStore.signOut();
}
