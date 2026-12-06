import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import type { Row } from '../lib/types';
import { toast, toastError } from '../store/app';
import { PasswordConfirmModal } from '../components/widgets';

type Pending = { action_id: string; summary: string; action_type?: string };
interface Ctx {
  /** Create a PENDING action on the server, then ask for the password. */
  propose: (type: string, payload: Record<string, unknown>, source?: string) => Promise<void>;
  /** Show the password modal for an action the copilot already proposed. */
  confirm: (a: Pending) => void;
  /** Cancel/reject a proposed pending action on the server without applying it. */
  reject: (actionId: string) => Promise<void>;
  /** Action IDs already executed in this browser session (so their Confirm buttons show as done). */
  executed: Set<string>;
  /** Action IDs rejected in this browser session. */
  rejected: Set<string>;
}
const ActionCtx = createContext<Ctx>({ propose: async () => {}, confirm: () => {}, reject: async () => {}, executed: new Set(), rejected: new Set() });
export const useActions = () => useContext(ActionCtx);

export function ActionProvider({ children, onExecuted }: { children: ReactNode; onExecuted?: (r: Row) => void }) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [executed, setExecuted] = useState<Set<string>>(() => new Set());
  const [rejected, setRejected] = useState<Set<string>>(() => new Set());
  const propose = useCallback(async (type: string, payload: Record<string, unknown>, source = 'CONSOLE_UI') => {
    try {
      const out = await api.post<{ action: Pending }>('/admin/actions', { type, payload, source });
      setPending(out.action);
    } catch (e) {
      toastError(e, 'Action not allowed');
    }
  }, []);
  const reject = useCallback(async (actionId: string) => {
    try {
      await api.post(`/admin/actions/${actionId}/cancel`, {});
      setRejected((s) => new Set(s).add(actionId));
      setPending((p) => (p?.action_id === actionId ? null : p));
      toast('info', 'Proposal rejected', 'No changes were applied.');
    } catch (e) {
      toastError(e, 'Could not reject action');
    }
  }, []);
  return (
    <ActionCtx.Provider value={{ propose, confirm: setPending, reject, executed, rejected }}>
      {children}
      <PasswordConfirmModal action={pending} onClose={() => setPending(null)} onDone={(r) => {
        toast('success', 'Done', String(r.summary || 'Action executed'));
        if (pending) setExecuted((s) => new Set(s).add(pending.action_id));
        setPending(null);
        onExecuted?.(r);
      }} />
    </ActionCtx.Provider>
  );
}
