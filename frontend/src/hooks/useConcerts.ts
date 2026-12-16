import { useCallback, useEffect, useRef, useState } from 'react';
import { concertService } from '../services/concertService';
import { toApiError, type ApiError } from '../services/api/errors';
import type { Concert } from '../types/concert';

interface AsyncState<T> {
  data: T | null;
  loading: boolean;
  error: ApiError | null;
}

export function useConcerts() {
  const [state, setState] = useState<AsyncState<Concert[]>>({
    data: null,
    loading: true,
    error: null,
  });
  const requestSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = requestSeq.current + 1;
    requestSeq.current = seq;
    setState((previous) => ({ ...previous, loading: true, error: null }));
    try {
      const data = await concertService.listConcerts();
      if (requestSeq.current !== seq) return;
      setState({ data, loading: false, error: null });
    } catch (error) {
      if (requestSeq.current !== seq) return;
      setState({ data: null, loading: false, error: toApiError(error) });
    }
  }, []);

  useEffect(() => {
    void load();
    return () => {
      requestSeq.current += 1;
    };
  }, [load]);

  return { ...state, retry: load };
}

export function useConcert(concertId: string | undefined) {
  const [state, setState] = useState<AsyncState<Concert>>({
    data: null,
    loading: true,
    error: null,
  });
  const requestSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = requestSeq.current + 1;
    requestSeq.current = seq;
    if (!concertId) {
      setState({ data: null, loading: false, error: null });
      return;
    }
    setState((previous) => ({ ...previous, loading: true, error: null }));
    try {
      const data = await concertService.getConcert(concertId);
      if (requestSeq.current !== seq) return;
      setState({ data, loading: false, error: null });
    } catch (error) {
      if (requestSeq.current !== seq) return;
      setState({ data: null, loading: false, error: toApiError(error) });
    }
  }, [concertId]);

  useEffect(() => {
    void load();
    return () => {
      requestSeq.current += 1;
    };
  }, [load]);

  return { ...state, retry: load };
}
