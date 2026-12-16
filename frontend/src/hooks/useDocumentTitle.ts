import { useEffect } from 'react';

const BASE_TITLE = 'Colosseum Live';

export function useDocumentTitle(title?: string): void {
  useEffect(() => {
    document.title = title ? `${title} — ${BASE_TITLE}` : `${BASE_TITLE} — Where Legends Come Alive`;
    return () => {
      document.title = `${BASE_TITLE} — Where Legends Come Alive`;
    };
  }, [title]);
}
