import { useCallback, useEffect, useState } from 'react';
import { toApiError, type ApiError } from '../services/api/errors';
import { getCurrentUser, type CurrentUser } from '../services/userService';

interface CurrentUserState {
  user: CurrentUser | null;
  loading: boolean;
  error: ApiError | null;
}

/**
 * Loads the booking identity from `GET /api/users`. The service caches the
 * result for the session, so any number of components share one request.
 */
export function useCurrentUser(): CurrentUserState & { retry: () => void } {
  const [state, setState] = useState<CurrentUserState>({
    user: null,
    loading: true,
    error: null,
  });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setState((previous) => ({ ...previous, loading: true, error: null }));
    getCurrentUser()
      .then((user) => {
        if (active) setState({ user, loading: false, error: null });
      })
      .catch((error: unknown) => {
        if (active) setState({ user: null, loading: false, error: toApiError(error) });
      });
    return () => {
      active = false;
    };
  }, [attempt]);

  // A failed load is never cached, so retrying simply re-runs the effect.
  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  return { ...state, retry };
}
