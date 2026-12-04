import { lazy, Suspense, useEffect } from 'react';
import { api, getToken, setToken } from './lib/api';
import type { AuthUser } from './lib/types';
import { useServerEvents } from './lib/hooks';
import { useApp } from './store/app';
import { Spinner, Toasts } from './components/ui';
import Login from './pages/Login';

const UserApp = lazy(() => import('./user/UserApp'));
const AdminApp = lazy(() => import('./admin/AdminApp'));

function Boot() {
  return (
    <div className="grid min-h-screen place-items-center">
      <div className="flex flex-col items-center gap-3 text-slate-600">
        <img src="/voxnexus_logo.png" alt="" className="h-12 w-12 rounded-xl" />
        <Spinner className="h-5 w-5" />
      </div>
    </div>
  );
}

export default function App() {
  const { user, booting, setUser, setBooting, loadMeta, toast } = useApp();
  useServerEvents(Boolean(user));

  useEffect(() => {
    (async () => {
      try {
        await loadMeta();
      } catch (e) {
        toast('error', 'Server not reachable', e instanceof Error ? e.message : String(e));
      }
      if (getToken()) {
        try {
          const me = await api.get<{ user: AuthUser }>('/auth/me');
          setUser(me.user);
        } catch {
          setToken(null);
        }
      }
      setBooting(false);
    })();
    const onUnauth = () => {
      setToken(null);
      setUser(null);
      toast('warning', 'Signed out', 'Your session expired. Please sign in again.');
    };
    window.addEventListener('fx:unauthorized', onUnauth);
    return () => window.removeEventListener('fx:unauthorized', onUnauth);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      {booting ? <Boot /> : !user ? <Login /> : (
        <Suspense fallback={<Boot />}>{user.role === 'USER' ? <UserApp /> : <AdminApp />}</Suspense>
      )}
      <Toasts />
    </>
  );
}
