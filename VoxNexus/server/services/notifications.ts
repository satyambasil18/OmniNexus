import type { DatabaseSync } from 'node:sqlite';
import { newId, toIstIso } from '../config.ts';
import { broadcastEvent } from './sseHub.ts';

export function notifyCustomer(db: DatabaseSync, customerId: string, kind: string, title: string, body: string, link: string | null = null): void {
  const id = newId('NTF');
  db.prepare(`INSERT INTO notifications VALUES (?, ?, ?, ?, ?, ?, 0, ?)`).run(id, customerId, kind, title.slice(0, 140), body.slice(0, 400), link, toIstIso());
  broadcastEvent('notification', { notification_id: id, customer_id: customerId, kind, title, body, link }, { customerId });
}
