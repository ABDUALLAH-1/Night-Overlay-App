import { useCallback, useEffect, useState } from 'react';
import type { DepartmentResult } from '@/lib/department';

const POLL_MS = 5000;

/**
 * A department list, asked again every few seconds while the screen is mounted.
 * `items` is null until the first answer, and again when the server refuses.
 */
export function usePolled<T>(ask: () => Promise<DepartmentResult>, field: string) {
  const [items, setItems] = useState<T[] | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const res = await ask();
    setError(res.error);
    if (res.ok) setItems(Array.isArray(res.body[field]) ? (res.body[field] as T[]) : []);
    else if (res.status === 403) setItems(null);
  }, [ask, field]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  return { items, error, load };
}
