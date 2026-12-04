/**
 * Copilot safety tests: the support copilot may only show numbers that came from the database,
 * its SQL tool is read-only and secret-free, and analytics are computed in code.
 */
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { DatabaseSync } from 'node:sqlite';
import { seedDatabase } from '../seed/seed.ts';
import { numbersGrounded, runReadonlySql, tablesFromTools, ticketBreakdown } from '../services/adminCopilot.ts';
import { findErrorCode } from '../services/ragService.ts';

let db: DatabaseSync;
before(() => {
  process.env.GEMINI_API_KEY = '';
  db = seedDatabase(path.join(os.tmpdir(), `fx-copilot-${process.pid}.db`), { quiet: true }).db;
});
after(() => db?.close());

describe('copilot grounding', () => {
  it('rejects a sentence with numbers that are not in the tool results', () => {
    const tools = [{ name: 'ticket_breakdown', result: { status: 'ok', groups: [{ group: 'Pune', tickets: 21, open: 9, sla_breached: 4 }] } }];
    assert.equal(numbersGrounded('**Pune leads with 4 breached tickets out of 21.**', 'which city?', tools), true);
    assert.equal(numbersGrounded('**Pune leads with 42 breached tickets.**', 'which city?', tools), false);
    assert.equal(numbersGrounded('Here are the top 5 cities.', 'top 5 cities', tools), true);
  });

  it('builds tables from tool rows and respects the row cap', () => {
    const r = ticketBreakdown(db, { group_by: 'city', status: 'OPEN', sort_by: 'sla_breached', limit: 15 });
    const md = tablesFromTools([{ name: 'ticket_breakdown', result: { status: 'ok', ...r } }], 5);
    const rows = md.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| ---'));
    assert.equal(rows.length, 1 + 5, 'header + 5 rows');
    assert.ok(md.includes(String(r.groups[0].group)));
  });

  it('sorts breakdowns by the requested measure', () => {
    const r = ticketBreakdown(db, { group_by: 'brand', status: 'OPEN', sort_by: 'sla_breached' });
    for (let i = 1; i < r.groups.length; i++) assert.ok(r.groups[i - 1].sla_breached >= r.groups[i].sla_breached);
  });
});

describe('read-only SQL tool', () => {
  it('answers a SELECT', () => {
    const r = runReadonlySql(db, 'SELECT customer_city, COUNT(*) AS n FROM tickets GROUP BY 1 ORDER BY n DESC LIMIT 3');
    assert.equal(r.status, 'ok');
    assert.equal(r.row_count, 3);
  });
  it('refuses writes, multiple statements and secrets', () => {
    assert.equal(runReadonlySql(db, 'DELETE FROM tickets').status, 'rejected');
    assert.equal(runReadonlySql(db, 'SELECT 1; DROP TABLE tickets').status, 'rejected');
    assert.equal(runReadonlySql(db, 'SELECT password_hash FROM customers').status, 'rejected');
    const r = runReadonlySql(db, 'SELECT c.* FROM customers c LIMIT 1');
    assert.equal(r.status, 'ok');
    assert.ok(!Object.keys((r.rows as Array<Record<string, unknown>>)[0]).some((k) => /password|salt/.test(k)));
  });
});

describe('error code detection', () => {
  it('finds letter-only codes such as LG OE', () => {
    assert.equal(findErrorCode(db, 'LG washing machine OE error, paani nahi nikal raha', 'Washing Machine (Top & Front Load)', 'LG'), 'OE');
    assert.equal(findErrorCode(db, 'Daikin AC E1 blinking', 'Air Conditioner (Split)', 'Daikin'), 'E1');
  });
});
