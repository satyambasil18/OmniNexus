import { registrationForOrder } from './deviceRegistration.ts';
import type { DatabaseSync } from 'node:sqlite';
import { newId, offsetIstDate, offsetIstIso, toIstIso } from '../config.ts';
import { logAudit } from './audit.ts';
import { cleanField, inferApplianceContext, typeRow } from './catalogue.ts';
import { computeHealth, type HealthResult } from './healthScore.ts';
import { notifyCustomer } from './notifications.ts';
import { checkWarranty } from './triageEngine.ts';
import { OPEN_STATUSES } from './ticketService.ts';

export function publicCustomer(c: Record<string, unknown>) {
  const { password_hash, password_salt, ...rest } = c;
  void password_hash;
  void password_salt;
  return rest;
}

export function deviceHealth(db: DatabaseSync, order: Record<string, unknown>): HealthResult {
  const t = typeRow(db, String(order.appliance_type));
  const repairs = (db.prepare(`SELECT COUNT(*) AS c FROM tickets WHERE order_id = ? AND status IN ('RESOLVED','CLOSED') AND created_at >= ?`).get(String(order.order_id), offsetIstIso(-365 * 24 * 60)) as { c: number }).c;
  const open = (db.prepare(`SELECT COUNT(*) AS c FROM tickets WHERE order_id = ? AND status IN (${OPEN_STATUSES.map(() => '?').join(',')})`).get(String(order.order_id), ...OPEN_STATUSES) as { c: number }).c;
  return computeHealth({
    purchaseDate: String(order.purchase_date),
    expectedLifespanYears: t?.expected_lifespan_years ?? 8,
    warrantyEndDate: String(order.warranty_end_date),
    extendedWarrantyEndDate: (order.extended_warranty_end_date as string) || null,
    lastServiceDate: (order.last_service_date as string) || null,
    serviceIntervalMonths: t?.service_interval_months ?? 12,
    usageLevel: (order.usage_level as 'LIGHT' | 'MODERATE' | 'HEAVY') || 'MODERATE',
    repairsLast12Months: repairs,
    openTickets: open,
  });
}

export type EnrichedDevice = Record<string, unknown> & {
  icon: string;
  category: string;
  health: HealthResult;
  warranty_days_left: number;
  authorised_network: boolean;
  open_ticket: { ticket_id: string; status: string } | null;
};

function enrichDevice(db: DatabaseSync, o: Record<string, unknown>): EnrichedDevice {
  const health = deviceHealth(db, o);
  const t = typeRow(db, String(o.appliance_type));
  const brandRow = db.prepare('SELECT is_catalogued FROM brands WHERE LOWER(name) = LOWER(?)').get(String(o.brand)) as { is_catalogued: number } | undefined;
  const openTicket = db.prepare(`SELECT ticket_id, status FROM tickets WHERE order_id = ? AND status IN (${OPEN_STATUSES.map(() => '?').join(',')}) ORDER BY created_at DESC LIMIT 1`).get(String(o.order_id), ...OPEN_STATUSES) as { ticket_id: string; status: string } | undefined;
  return {
    ...o,
    icon: t?.icon ?? 'Package',
    category: t?.category ?? 'Appliance',
    health,
    warranty_days_left: health.warrantyDaysLeft,
    authorised_network: Boolean(brandRow?.is_catalogued),
    open_ticket: openTicket ?? null,
  };
}

export function customerDashboard(db: DatabaseSync, customerId: string) {
  const customer = db.prepare('SELECT * FROM customers WHERE customer_id = ?').get(customerId) as Record<string, unknown> | undefined;
  if (!customer) throw new Error('Customer not found.');
  const orders = db.prepare('SELECT * FROM orders WHERE customer_id = ? ORDER BY purchase_date DESC').all(customerId) as Array<Record<string, unknown>>;
  const devices = orders.map((o) => enrichDevice(db, o));
  const tickets = db.prepare('SELECT * FROM tickets WHERE customer_id = ? ORDER BY created_at DESC').all(customerId) as Array<Record<string, unknown>>;
  const openTickets = tickets.filter((t) => OPEN_STATUSES.includes(String(t.status) as never));
  const avgHealth = devices.length ? Math.round(devices.reduce((s, d) => s + d.health.score, 0) / devices.length) : 0;
  const expiringSoon = devices.filter((d) => d.warranty_days_left > 0 && d.warranty_days_left <= 45);
  const saved = tickets.reduce((s, t) => s + Number(t.saving_inr || 0), 0) + tickets.filter((t) => t.warranty_status === 'in_warranty' && t.provider_type === 'AUTHORISED').reduce((s, t) => s + Number(t.authorised_price_inr || 0), 0);
  const alerts = [
    ...expiringSoon.map((d) => ({ kind: 'WARRANTY', severity: d.warranty_days_left <= 21 ? 'high' : 'medium', order_id: d.order_id, title: `${d.nickname}: warranty ends in ${d.warranty_days_left} days`, action: 'Book free check-up' })),
    ...devices.filter((d) => d.health.serviceOverdueDays > 0).slice(0, 3).map((d) => ({ kind: 'SERVICE', severity: 'medium', order_id: d.order_id, title: `${d.nickname}: service overdue by ${d.health.serviceOverdueDays} days`, action: 'Schedule maintenance' })),
    ...devices.filter((d) => d.health.band === 'AT_RISK').map((d) => ({ kind: 'HEALTH', severity: 'high', order_id: d.order_id, title: `${d.nickname}: health ${d.health.score}/100`, action: 'Run diagnosis' })),
  ];
  const plan = db.prepare(`SELECT s.*, p.name AS plan_name, p.free_visits_per_year, p.priority_sla_hours FROM subscriptions s JOIN care_plans p ON p.plan_id = s.plan_id WHERE s.customer_id = ? AND s.status = 'ACTIVE' ORDER BY s.started_at DESC LIMIT 1`).get(customerId);
  const unread = (db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE customer_id = ? AND is_read = 0').get(customerId) as { c: number }).c;
  return {
    customer: publicCustomer(customer),
    devices,
    tickets: tickets.slice(0, 50),
    stats: {
      devices: devices.length,
      avgHealth,
      openTickets: openTickets.length,
      warrantiesActive: devices.filter((d) => d.warranty_days_left > 0).length,
      expiringSoon: expiringSoon.length,
      totalSavedInr: saved,
      resolvedTickets: tickets.filter((t) => ['RESOLVED', 'CLOSED'].includes(String(t.status))).length,
    },
    alerts,
    plan: plan ?? null,
    unreadNotifications: unread,
  };
}

export function deviceDetail(db: DatabaseSync, customerId: string, orderId: string) {
  const o = db.prepare('SELECT * FROM orders WHERE order_id = ? AND customer_id = ?').get(orderId, customerId) as Record<string, unknown> | undefined;
  if (!o) throw new Error('Device not found in your wallet.');
  const device = enrichDevice(db, o);
  const warranty = checkWarranty(db, { order_id: orderId });
  const tickets = db.prepare('SELECT * FROM tickets WHERE order_id = ? ORDER BY created_at DESC').all(orderId);
  const manuals = db.prepare(`SELECT * FROM manuals WHERE brand = ? AND appliance_type = ? UNION ALL SELECT * FROM manuals WHERE brand = 'FixNexus Universal' AND appliance_type = ? AND NOT EXISTS (SELECT 1 FROM manuals WHERE brand = ? AND appliance_type = ?)`).all(String(o.brand), String(o.appliance_type), String(o.appliance_type), String(o.brand), String(o.appliance_type));
  const commonFaults = db.prepare(`SELECT code, symptom, self_fixable, safety_critical FROM error_codes WHERE brand = ? AND appliance_type = ? LIMIT 8`).all(String(o.brand), String(o.appliance_type));
  const offers = db.prepare('SELECT * FROM warranty_offers WHERE appliance_type = ? ORDER BY price_inr').all(String(o.appliance_type));
  const model = db.prepare('SELECT * FROM models WHERE model_number = ?').get(String(o.model_number));
  return { device, warranty, tickets, manuals, commonFaults, offers, model: model ?? null, registration: registrationForOrder(db, orderId) };
}

export function addDevice(
  db: DatabaseSync,
  customerId: string,
  input: { brand: string; applianceType: string; modelNumber?: string; serialNumber?: string; purchaseDate?: string; purchasePrice?: number; nickname?: string; room?: string; invoiceNo?: string; seller?: string; source?: string }
) {
  const ctx = inferApplianceContext(db, `${input.brand} ${input.applianceType}`, input.brand, input.applianceType);
  if (!ctx.applianceType) throw new Error('Please choose the appliance type.');
  const t = typeRow(db, ctx.applianceType);
  const brand = ctx.brand || cleanField(input.brand) || 'Unlisted brand';
  const purchaseDate = input.purchaseDate && /^\d{4}-\d{2}-\d{2}$/.test(input.purchaseDate) ? input.purchaseDate : offsetIstDate(0);
  const policy = db.prepare('SELECT standard_months FROM warranty_policies WHERE LOWER(brand) = LOWER(?) AND appliance_type = ?').get(brand, ctx.applianceType) as { standard_months: number } | undefined;
  const end = new Date(purchaseDate + 'T00:00:00+05:30');
  end.setMonth(end.getMonth() + (policy?.standard_months ?? 12));
  let serial = cleanField(input.serialNumber) || `USR-${Date.now().toString(36).toUpperCase()}`;
  if (db.prepare('SELECT 1 FROM orders WHERE UPPER(serial_number) = UPPER(?)').get(serial)) {
    const owner = db.prepare('SELECT customer_id FROM orders WHERE UPPER(serial_number) = UPPER(?)').get(serial) as { customer_id: string };
    if (owner.customer_id === customerId) throw new Error('This serial number is already in your wallet.');
    serial = `${serial}-2`;
  }
  const id = newId('ORD');
  const model = cleanField(input.modelNumber) || 'Not confirmed';
  db.prepare(`INSERT INTO orders VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, 'MODERATE', 90, ?)`).run(
    id, customerId, ctx.applianceType, brand, model, serial, input.nickname || `${brand} ${ctx.applianceType.split(' (')[0]}`, input.room || 'Home', purchaseDate,
    input.invoiceNo || 'Self-declared', Math.max(0, Math.round(input.purchasePrice || 0)), input.seller || (input.source === 'INVOICE_SCAN' ? 'Invoice scan' : 'Self-added'), end.toISOString().slice(0, 10), input.source || 'SELF_ADDED'
  );
  const o = db.prepare('SELECT * FROM orders WHERE order_id = ?').get(id) as Record<string, unknown>;
  const h = deviceHealth(db, o);
  db.prepare('UPDATE orders SET health_score = ? WHERE order_id = ?').run(h.score, id);
  logAudit(db, { actor: 'USER', eventType: 'DEVICE_ADDED', action: `${customerId} added ${brand} ${ctx.applianceType} (${t?.type_id ?? ''})` });
  notifyCustomer(db, customerId, 'DEVICE', 'Device added', `${brand} ${ctx.applianceType} is now tracked. Warranty until ${end.toISOString().slice(0, 10)}.`, `/devices/${id}`);
  return enrichDevice(db, { ...o, health_score: h.score });
}

export function listNotifications(db: DatabaseSync, customerId: string) {
  return db.prepare('SELECT * FROM notifications WHERE customer_id = ? ORDER BY created_at DESC LIMIT 60').all(customerId);
}

export function markNotificationsRead(db: DatabaseSync, customerId: string, ids?: string[]) {
  if (ids?.length) {
    for (const id of ids) db.prepare('UPDATE notifications SET is_read = 1 WHERE notification_id = ? AND customer_id = ?').run(id, customerId);
  } else db.prepare('UPDATE notifications SET is_read = 1 WHERE customer_id = ?').run(customerId);
}

export function plansAndOffers(db: DatabaseSync, customerId: string) {
  const plans = db.prepare('SELECT * FROM care_plans ORDER BY price_yearly_inr').all();
  const current = db.prepare(`SELECT * FROM subscriptions WHERE customer_id = ? AND status = 'ACTIVE' ORDER BY started_at DESC LIMIT 1`).get(customerId);
  const devices = db.prepare('SELECT * FROM orders WHERE customer_id = ?').all(customerId) as Array<Record<string, unknown>>;
  const eligible = devices
    .map((o) => ({ device: enrichDevice(db, o), offers: db.prepare('SELECT * FROM warranty_offers WHERE appliance_type = ? ORDER BY price_inr').all(String(o.appliance_type)) }))
    .filter((x) => x.device.warranty_days_left <= 120);
  const purchases = db.prepare('SELECT * FROM warranty_purchases WHERE customer_id = ? ORDER BY created_at DESC').all(customerId);
  return { plans, current: current ?? null, eligible, purchases };
}

/** Demo checkout: no payment is taken. Records the subscription and upgrades the plan tier. */
export function subscribePlan(db: DatabaseSync, customerId: string, planId: string, billing: 'MONTHLY' | 'YEARLY') {
  const plan = db.prepare('SELECT * FROM care_plans WHERE plan_id = ?').get(planId) as Record<string, unknown> | undefined;
  if (!plan) throw new Error('Plan not found.');
  db.prepare(`UPDATE subscriptions SET status = 'CANCELLED' WHERE customer_id = ? AND status = 'ACTIVE'`).run(customerId);
  if (plan.tier !== 'FREE') {
    db.prepare(`INSERT INTO subscriptions VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?)`).run(newId('SUB'), customerId, planId, billing, toIstIso(), offsetIstIso(billing === 'YEARLY' ? 365 * 1440 : 30 * 1440));
  }
  db.prepare('UPDATE customers SET plan_tier = ? WHERE customer_id = ?').run(String(plan.tier), customerId);
  logAudit(db, { actor: 'USER', eventType: 'PLAN_CHANGED', action: `${customerId} -> ${plan.tier} (${billing})` });
  notifyCustomer(db, customerId, 'PLAN', `You are on ${plan.name}`, plan.tier === 'FREE' ? 'Plan changed to Free.' : `Priority SLA ${plan.priority_sla_hours} h and ${plan.free_visits_per_year} free visits a year are active.`, '/plans');
  return plansAndOffers(db, customerId);
}

export function buyExtendedWarranty(db: DatabaseSync, customerId: string, orderId: string, offerId: string) {
  const o = db.prepare('SELECT * FROM orders WHERE order_id = ? AND customer_id = ?').get(orderId, customerId) as Record<string, unknown> | undefined;
  if (!o) throw new Error('Device not found.');
  const offer = db.prepare('SELECT * FROM warranty_offers WHERE offer_id = ? AND appliance_type = ?').get(offerId, String(o.appliance_type)) as Record<string, unknown> | undefined;
  if (!offer) throw new Error('This offer does not apply to the device.');
  const currentEnd = String(o.extended_warranty_end_date && String(o.extended_warranty_end_date) > String(o.warranty_end_date) ? o.extended_warranty_end_date : o.warranty_end_date);
  const base = currentEnd > offsetIstDate(0) ? new Date(currentEnd + 'T00:00:00+05:30') : new Date();
  base.setMonth(base.getMonth() + Number(offer.extension_months));
  const newEnd = base.toISOString().slice(0, 10);
  db.prepare('UPDATE orders SET extended_warranty_end_date = ?, extended_warranty_provider = ? WHERE order_id = ?').run(newEnd, String(offer.partner), orderId);
  db.prepare(`INSERT INTO warranty_purchases VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(newId('EWP'), customerId, orderId, offerId, String(offer.partner), Number(offer.price_inr), newEnd, toIstIso());
  logAudit(db, { actor: 'USER', eventType: 'WARRANTY_EXTENDED', action: `${orderId} +${offer.extension_months}m via ${offer.partner}` });
  notifyCustomer(db, customerId, 'WARRANTY', 'Warranty extended', `${o.nickname} is covered by ${offer.partner} until ${newEnd}.`, `/devices/${orderId}`);
  return deviceDetail(db, customerId, orderId);
}

export function updateProfile(db: DatabaseSync, customerId: string, patch: { preferred_language?: string; address?: string }) {
  if (patch.preferred_language) db.prepare('UPDATE customers SET preferred_language = ? WHERE customer_id = ?').run(patch.preferred_language, customerId);
  if (patch.address) db.prepare('UPDATE customers SET address = ? WHERE customer_id = ?').run(patch.address.slice(0, 200), customerId);
  return publicCustomer(db.prepare('SELECT * FROM customers WHERE customer_id = ?').get(customerId) as Record<string, unknown>);
}
