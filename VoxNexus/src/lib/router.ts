import { useEffect, useState } from 'react';

/** Minimal hash router: #/section/param?x=1 */
export function parseHash() {
  const raw = window.location.hash.replace(/^#\/?/, '');
  const [path, q = ''] = raw.split('?');
  const [section = '', param = ''] = path.split('/');
  return { section, param, query: new URLSearchParams(q) };
}

export function navigate(section: string, param = '', query: Record<string, string> = {}) {
  const qs = new URLSearchParams(query).toString();
  window.location.hash = `/${section}${param ? `/${param}` : ''}${qs ? `?${qs}` : ''}`;
}

export function useRoute() {
  const [r, setR] = useState(parseHash());
  useEffect(() => {
    const on = () => setR(parseHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return r;
}
