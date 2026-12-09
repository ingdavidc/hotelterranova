import { useEffect, useState } from 'react';
import { staffRequest } from './staffApi.js';

export function useStaffResource(path) {
  const [snapshot, setSnapshot] = useState(null);
  const [sequence, setSequence] = useState(0);
  const refresh = () => setSequence(value => value + 1);

  useEffect(() => {
    if (!path) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    staffRequest(path, { signal })
      .then(data => {
        if (!signal.aborted) setSnapshot({ path, sequence, data, error: '' });
      })
      .catch(error => {
        if (!signal.aborted) setSnapshot({ path, sequence, data: null, error: error.message });
      });
    return () => controller.abort();
  }, [path, sequence]);

  const current = snapshot?.path === path ? snapshot : null;
  return {
    data: current?.data ?? null,
    error: current?.sequence === sequence ? current.error : '',
    loading: Boolean(path && current?.sequence !== sequence),
    refresh,
  };
}
