import { useSession } from '@/auth/useSession';
import { browserTimeZone } from '@/lib/time';

/** The signed-in user's IANA zone (from the profile), falling back to the browser's. */
export function useUserTimeZone(): string {
  const session = useSession();
  return session.status === 'authenticated' ? session.user.timezone : browserTimeZone();
}
