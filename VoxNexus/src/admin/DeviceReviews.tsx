import { ReceiptText, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api';
import { timeAgo } from '../lib/format';
import { useData } from '../lib/hooks';
import type { Row } from '../lib/types';
import { Badge, Empty, SectionHeader, Skeleton } from '../components/ui';
import { useActions } from './actions';

const TONE: Record<string, string> = { pass: 'text-emerald-700 bg-emerald-50', warn: 'text-amber-800 bg-amber-50', fail: 'text-rose-700 bg-rose-50', info: 'text-slate-600 bg-slate-100' };

/** Invoices the authenticity check could not clear. Approving or rejecting goes through the same password-gated action as every other change. */
export default function DeviceReviews() {
  const { propose } = useActions();
  const { data, loading } = useData(() => api.get<{ reviews: Row[] }>('/admin/device-reviews'), [], ['action_executed', 'notification']);
  const rows = data?.reviews || [];
  return (
    <div className="space-y-4">
      <SectionHeader icon={<ReceiptText className="h-4 w-4" />} title="Invoice reviews" subtitle="Devices added with an invoice that needs a human look. Free brand visits stay off until you approve." />
      {loading && !data ? <Skeleton className="h-40" /> : !rows.length ? (
        <Empty icon={<ShieldCheck className="h-6 w-6" />} title="Nothing waiting" body="Invoices that pass the checks are verified automatically." />
      ) : (
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={String(r.draft_id)} className="card p-4">
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2"><span className="mono-id text-xs text-fx-variant">{String(r.draft_id)}</span><Badge tone="amber">Risk {String(r.risk_score)}/100</Badge></div>
                  <div className="mt-1 font-display text-lg font-semibold text-fx-ink">{String(r.brand)} {String(r.appliance_type).split(' (')[0]} · <span className="font-mono text-sm">{String(r.model_number)}</span></div>
                  <div className="text-xs text-fx-variant">{String(r.customer_name)} · {String(r.city)} · invoice {String(r.invoice_no)} from {String(r.seller)} · {timeAgo(String(r.committed_at))}</div>
                </div>
                <div className="flex gap-2">
                  <button className="btn-primary btn-sm" onClick={() => propose('DEVICE_REVIEW', { draft_id: r.draft_id, decision: 'APPROVE' })}>Approve</button>
                  <button className="btn-ghost btn-sm text-rose-700" onClick={() => propose('DEVICE_REVIEW', { draft_id: r.draft_id, decision: 'REJECT' })}>Reject</button>
                </div>
              </div>
              <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
                {((r.checks as Row[]) || []).filter((c) => c.status !== 'pass').map((c) => (
                  <li key={String(c.id)} className={`rounded-lg px-2.5 py-1.5 text-xs ${TONE[String(c.status)]}`}><b>{String(c.label)}.</b> {String(c.detail)}</li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
