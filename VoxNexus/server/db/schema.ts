import type { DatabaseSync } from 'node:sqlite';

/**
 * FixNexus AI v2 schema.
 * All tables hold synthetic demo data only (no real customers, manuals or prices).
 */
export const TICKET_STATUSES = [
  'NEW',
  'BOOKED',
  'ASSIGNED',
  'ON_THE_WAY',
  'IN_PROGRESS',
  'AWAITING_PARTS',
  'RESOLVED',
  'CLOSED',
  'CANCELLED',
  'ESCALATED',
] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];


/** Guided "add a device" flow: scan -> confirm product -> invoice authenticity check -> wallet. Idempotent, also run at boot for older databases. */
export const DEVICE_REGISTRATION_SQL = `
  CREATE TABLE IF NOT EXISTS device_registrations (
    draft_id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('DRAFT','PRODUCT_CONFIRMED','INVOICE_CHECKED','COMMITTED','CANCELLED')),
    source TEXT NOT NULL,
    detected_json TEXT NOT NULL DEFAULT '{}',
    confirmed_json TEXT NOT NULL DEFAULT '{}',
    invoice_json TEXT NULL,
    invoice_sha256 TEXT NULL,
    authenticity_json TEXT NULL,
    risk_score INTEGER NULL,
    verdict TEXT NOT NULL DEFAULT 'NONE' CHECK(verdict IN ('NONE','VERIFIED','REVIEW','REJECTED')),
    warranty_basis TEXT NOT NULL DEFAULT 'SELF_DECLARED' CHECK(warranty_basis IN ('VERIFIED_INVOICE','PROVISIONAL','SELF_DECLARED')),
    review_status TEXT NOT NULL DEFAULT 'NOT_NEEDED' CHECK(review_status IN ('NOT_NEEDED','PENDING','APPROVED','REJECTED')),
    review_note TEXT NULL,
    request_id TEXT NULL,
    order_id TEXT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    committed_at TEXT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_devreg_customer ON device_registrations(customer_id, status);
  CREATE INDEX IF NOT EXISTS idx_devreg_hash ON device_registrations(invoice_sha256);
  CREATE INDEX IF NOT EXISTS idx_devreg_order ON device_registrations(order_id);
`;

export function initSchema(db: DatabaseSync): void {
  db.exec(`PRAGMA foreign_keys = ON;`);
  const statusList = TICKET_STATUSES.map((s) => `'${s}'`).join(',');

  db.exec(`
    CREATE TABLE IF NOT EXISTS appliance_types (
      type_id TEXT PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      category TEXT NOT NULL,
      icon TEXT NOT NULL,
      expected_lifespan_years INTEGER NOT NULL,
      avg_repair_mins INTEGER NOT NULL,
      service_interval_months INTEGER NOT NULL,
      app_name TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS brands (
      brand_id TEXT PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      is_catalogued INTEGER NOT NULL DEFAULT 1,
      price_multiplier REAL NOT NULL DEFAULT 1.0,
      origin TEXT NOT NULL,
      segments_json TEXT NOT NULL,
      support_note TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS models (
      model_id TEXT PRIMARY KEY,
      brand TEXT NOT NULL,
      appliance_type TEXT NOT NULL,
      model_number TEXT UNIQUE NOT NULL,
      series TEXT NOT NULL,
      sticker_format TEXT NOT NULL,
      launch_year INTEGER NOT NULL,
      mrp_inr INTEGER NOT NULL,
      spare_parts_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS parts_inventory (
      sku TEXT PRIMARY KEY,
      part_code TEXT NOT NULL,
      part_name TEXT NOT NULL,
      brand TEXT NOT NULL,
      appliance_type TEXT NOT NULL,
      compatible_models_json TEXT NOT NULL,
      unit_price_inr INTEGER NOT NULL,
      stock_qty INTEGER NOT NULL,
      reorder_threshold INTEGER NOT NULL,
      warehouse_city TEXT NOT NULL,
      supplier_name TEXT NOT NULL,
      lead_time_days INTEGER NOT NULL,
      stock_status TEXT NOT NULL CHECK(stock_status IN ('IN_STOCK','LOW_STOCK','NEEDS_ORDER')),
      pending_po_qty INTEGER NOT NULL DEFAULT 0,
      last_restock_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS manuals (
      doc_id TEXT PRIMARY KEY,
      brand TEXT NOT NULL,
      appliance_type TEXT NOT NULL,
      domain_kind TEXT NOT NULL CHECK(domain_kind IN ('DEVICE','APPLICATION')),
      title TEXT NOT NULL,
      version TEXT NOT NULL,
      pages INTEGER NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS manual_chunks (
      chunk_id TEXT PRIMARY KEY,
      doc_id TEXT NOT NULL,
      brand TEXT NOT NULL,
      appliance_type TEXT NOT NULL,
      domain_kind TEXT NOT NULL CHECK(domain_kind IN ('DEVICE','APPLICATION')),
      page INTEGER NOT NULL,
      clause_id TEXT NOT NULL,
      section TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      tags TEXT NOT NULL,
      synthetic_notice TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS error_codes (
      error_id TEXT PRIMARY KEY,
      appliance_type TEXT NOT NULL,
      brand TEXT NOT NULL,
      code TEXT NOT NULL,
      symptom TEXT NOT NULL,
      meaning TEXT NOT NULL,
      probable_part_code TEXT NOT NULL,
      probable_sku TEXT NOT NULL,
      self_fixable INTEGER NOT NULL,
      safety_critical INTEGER NOT NULL,
      est_repair_mins INTEGER NOT NULL,
      tat_hours INTEGER NOT NULL,
      manual_doc_id TEXT NOT NULL,
      manual_page INTEGER NOT NULL,
      manual_clause_id TEXT NOT NULL,
      steps_json TEXT NOT NULL,
      sop_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS warranty_policies (
      policy_id TEXT PRIMARY KEY,
      brand TEXT NOT NULL,
      appliance_type TEXT NOT NULL,
      standard_months INTEGER NOT NULL,
      extended_months INTEGER NOT NULL,
      covered_json TEXT NOT NULL,
      excluded_json TEXT NOT NULL,
      proof_rule TEXT NOT NULL,
      onsite_free_in_warranty INTEGER NOT NULL,
      visit_fee_inr INTEGER NOT NULL,
      guarantee_days INTEGER NOT NULL,
      clause_id TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pricing_rules (
      pricing_id TEXT PRIMARY KEY,
      appliance_type TEXT NOT NULL,
      service_type TEXT NOT NULL,
      base_price_inr INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS customers (
      customer_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      username TEXT UNIQUE,
      password_hash TEXT,
      password_salt TEXT,
      email TEXT NOT NULL,
      phone_masked TEXT NOT NULL,
      city TEXT NOT NULL,
      pincode TEXT NOT NULL,
      address TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      preferred_language TEXT NOT NULL,
      avatar_color TEXT NOT NULL,
      plan_tier TEXT NOT NULL DEFAULT 'FREE' CHECK(plan_tier IN ('FREE','CARE_PLUS','CARE_MAX')),
      is_persona INTEGER NOT NULL DEFAULT 0,
      persona_tagline TEXT,
      member_since TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS staff_users (
      staff_id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('ADMIN','AGENT')),
      password_hash TEXT NOT NULL,
      password_salt TEXT NOT NULL,
      languages_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS auth_sessions (
      token TEXT PRIMARY KEY,
      role TEXT NOT NULL CHECK(role IN ('USER','ADMIN','AGENT')),
      subject_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS orders (
      order_id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL REFERENCES customers(customer_id),
      appliance_type TEXT NOT NULL,
      brand TEXT NOT NULL,
      model_number TEXT NOT NULL,
      serial_number TEXT UNIQUE NOT NULL,
      nickname TEXT NOT NULL,
      room TEXT NOT NULL,
      purchase_date TEXT NOT NULL,
      invoice_no TEXT NOT NULL,
      purchase_price_inr INTEGER NOT NULL,
      seller TEXT NOT NULL,
      warranty_end_date TEXT NOT NULL,
      extended_warranty_end_date TEXT NULL,
      extended_warranty_provider TEXT NULL,
      last_service_date TEXT NULL,
      usage_level TEXT NOT NULL CHECK(usage_level IN ('LIGHT','MODERATE','HEAVY')),
      health_score INTEGER NOT NULL,
      source TEXT NOT NULL DEFAULT 'ORDER_HISTORY'
    );

    CREATE TABLE IF NOT EXISTS technicians (
      tech_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      provider_type TEXT NOT NULL CHECK(provider_type IN ('FIXNEXUS','AUTHORISED')),
      brand_auth TEXT NULL,
      city TEXT NOT NULL,
      pincode TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      skills_json TEXT NOT NULL,
      languages_json TEXT NOT NULL,
      rating REAL NOT NULL,
      experience_years INTEGER NOT NULL,
      completed_jobs INTEGER NOT NULL,
      phone_masked TEXT NOT NULL,
      active_load INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','ON_LEAVE'))
    );

    CREATE TABLE IF NOT EXISTS tech_slots (
      slot_id TEXT PRIMARY KEY,
      tech_id TEXT NOT NULL REFERENCES technicians(tech_id),
      slot_date TEXT NOT NULL,
      slot_window TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('AVAILABLE','HELD','BOOKED')),
      held_session_id TEXT NULL,
      ticket_id TEXT NULL,
      UNIQUE(tech_id, slot_date, slot_window)
    );

    CREATE TABLE IF NOT EXISTS triage_sessions (
      session_id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL,
      order_id TEXT NULL,
      appliance_type TEXT NULL,
      brand TEXT NULL,
      model_number TEXT NULL,
      serial_number TEXT NULL,
      error_code TEXT NULL,
      issue_summary TEXT NULL,
      channel TEXT NOT NULL DEFAULT 'VOICE',
      customer_language TEXT NOT NULL DEFAULT 'Auto',
      detected_language TEXT NULL,
      tech_language TEXT NOT NULL DEFAULT 'Hindi',
      current_step_index INTEGER NOT NULL DEFAULT 0,
      steps_completed_json TEXT NOT NULL DEFAULT '[]',
      steps_failed INTEGER NOT NULL DEFAULT 0,
      safety_triggered INTEGER NOT NULL DEFAULT 0,
      triage_decision TEXT NULL,
      rule_triggered TEXT NULL,
      manual_citation_json TEXT NULL,
      warranty_json TEXT NULL,
      quote_json TEXT NULL,
      sticker_verified INTEGER NOT NULL DEFAULT 0,
      evidence_photos_json TEXT NOT NULL DEFAULT '[]',
      held_slot_id TEXT NULL,
      ticket_id TEXT NULL,
      failed_tool_calls INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tickets (
      ticket_id TEXT PRIMARY KEY,
      session_id TEXT NULL,
      customer_id TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      customer_city TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      order_id TEXT NULL,
      appliance_type TEXT NOT NULL,
      brand TEXT NOT NULL,
      model_number TEXT NOT NULL,
      serial_number TEXT NOT NULL,
      error_code TEXT NULL,
      issue_summary TEXT NOT NULL,
      channel TEXT NOT NULL,
      priority TEXT NOT NULL CHECK(priority IN ('P1','P2','P3','P4')),
      triage_decision TEXT NOT NULL,
      rule_triggered TEXT NOT NULL,
      warranty_status TEXT NOT NULL,
      warranty_clause TEXT NOT NULL,
      manual_citation TEXT NOT NULL,
      provider_type TEXT NOT NULL CHECK(provider_type IN ('FIXNEXUS','AUTHORISED')),
      tech_id TEXT NULL,
      tech_name TEXT NULL,
      assignment_reason TEXT NOT NULL,
      distance_km REAL NOT NULL DEFAULT 0,
      slot_date TEXT NULL,
      slot_window TEXT NULL,
      customer_language TEXT NOT NULL,
      tech_language TEXT NOT NULL,
      tech_brief_translated TEXT NOT NULL,
      authorised_price_inr INTEGER NOT NULL,
      final_price_inr INTEGER NOT NULL,
      saving_inr INTEGER NOT NULL,
      probable_sku TEXT NULL,
      part_name TEXT NULL,
      part_stock_status TEXT NOT NULL,
      part_stock_qty INTEGER NOT NULL,
      tat_hours INTEGER NOT NULL,
      est_repair_mins INTEGER NOT NULL,
      tat_deadline TEXT NOT NULL,
      est_resolution_at TEXT NOT NULL,
      otp_code TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN (${statusList})),
      assigned_agent TEXT NULL,
      resolution_notes TEXT NULL,
      rating INTEGER NULL,
      feedback TEXT NULL,
      evidence_photos_json TEXT NOT NULL DEFAULT '[]',
      resolved_at TEXT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ticket_events (
      event_id TEXT PRIMARY KEY,
      ticket_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      from_status TEXT NULL,
      to_status TEXT NULL,
      actor TEXT NOT NULL,
      note TEXT NOT NULL,
      visible_to_customer INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      msg_id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      customer_id TEXT NOT NULL,
      ticket_id TEXT NULL,
      speaker TEXT NOT NULL CHECK(speaker IN ('USER','AI','SYSTEM','AGENT')),
      channel TEXT NOT NULL CHECK(channel IN ('VOICE','TEXT','RAG','VISION','HUMAN')),
      language TEXT NOT NULL,
      text TEXT NOT NULL,
      citations_json TEXT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS callback_requests (
      callback_id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      phone_masked TEXT NOT NULL,
      city TEXT NOT NULL,
      language TEXT NOT NULL,
      preferred_date TEXT NOT NULL,
      preferred_window TEXT NOT NULL,
      reason TEXT NOT NULL,
      source TEXT NOT NULL,
      session_id TEXT NULL,
      ticket_id TEXT NULL,
      status TEXT NOT NULL CHECK(status IN ('REQUESTED','SCHEDULED','CALLED','NO_ANSWER','CLOSED')),
      assigned_agent TEXT NULL,
      agent_notes TEXT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS support_requests (
      request_id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      city TEXT NOT NULL,
      order_id TEXT NULL,
      appliance_type TEXT NOT NULL,
      brand TEXT NOT NULL,
      model_number TEXT NULL,
      category TEXT NOT NULL,
      urgency TEXT NOT NULL CHECK(urgency IN ('LOW','MEDIUM','HIGH','EMERGENCY')),
      description TEXT NOT NULL,
      description_language TEXT NOT NULL,
      contact_preference TEXT NOT NULL,
      preferred_window TEXT NOT NULL,
      attachments_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL CHECK(status IN ('NEW','IN_REVIEW','CALLBACK_SCHEDULED','CONVERTED','CLOSED')),
      ticket_id TEXT NULL,
      assigned_agent TEXT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS handoffs (
      handoff_id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      session_id TEXT NULL,
      reason TEXT NOT NULL,
      language TEXT NOT NULL,
      priority TEXT NOT NULL CHECK(priority IN ('NORMAL','URGENT')),
      status TEXT NOT NULL CHECK(status IN ('WAITING','ACTIVE','RESOLVED','CALLBACK')),
      claimed_by TEXT NULL,
      transcript_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS handoff_messages (
      msg_id TEXT PRIMARY KEY,
      handoff_id TEXT NOT NULL,
      speaker TEXT NOT NULL CHECK(speaker IN ('USER','AGENT','SYSTEM')),
      author TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS care_plans (
      plan_id TEXT PRIMARY KEY,
      tier TEXT NOT NULL,
      name TEXT NOT NULL,
      price_monthly_inr INTEGER NOT NULL,
      price_yearly_inr INTEGER NOT NULL,
      devices_limit INTEGER NOT NULL,
      free_visits_per_year INTEGER NOT NULL,
      priority_sla_hours INTEGER NOT NULL,
      features_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS warranty_offers (
      offer_id TEXT PRIMARY KEY,
      partner TEXT NOT NULL,
      appliance_type TEXT NOT NULL,
      extension_months INTEGER NOT NULL,
      price_inr INTEGER NOT NULL,
      coverage_json TEXT NOT NULL,
      claim_limit_inr INTEGER NOT NULL,
      rating REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS subscriptions (
      subscription_id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL,
      plan_id TEXT NOT NULL,
      billing TEXT NOT NULL CHECK(billing IN ('MONTHLY','YEARLY')),
      status TEXT NOT NULL CHECK(status IN ('ACTIVE','CANCELLED')),
      started_at TEXT NOT NULL,
      renews_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS warranty_purchases (
      purchase_id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL,
      order_id TEXT NOT NULL,
      offer_id TEXT NOT NULL,
      partner TEXT NOT NULL,
      price_inr INTEGER NOT NULL,
      new_end_date TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      notification_id TEXT PRIMARY KEY,
      customer_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      link TEXT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchase_orders (
      po_id TEXT PRIMARY KEY,
      sku TEXT NOT NULL,
      part_name TEXT NOT NULL,
      warehouse_city TEXT NOT NULL,
      qty_ordered INTEGER NOT NULL,
      supplier_name TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('ORDERED','IN_TRANSIT','RECEIVED')),
      ordered_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS pending_actions (
      action_id TEXT PRIMARY KEY,
      staff_id TEXT NOT NULL,
      action_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      summary TEXT NOT NULL,
      source TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('PENDING','EXECUTED','CANCELLED','EXPIRED','FAILED')),
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      executed_at TEXT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      audit_id TEXT PRIMARY KEY,
      session_id TEXT NULL,
      ticket_id TEXT NULL,
      actor TEXT NOT NULL,
      event_type TEXT NOT NULL,
      action TEXT NOT NULL,
      details_json TEXT NULL,
      duration_ms INTEGER NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_models_brand_type ON models(brand, appliance_type);
    CREATE INDEX IF NOT EXISTS idx_parts_type_brand ON parts_inventory(appliance_type, brand);
    CREATE INDEX IF NOT EXISTS idx_parts_status ON parts_inventory(stock_status);
    CREATE INDEX IF NOT EXISTS idx_chunks_type_brand ON manual_chunks(appliance_type, brand);
    CREATE INDEX IF NOT EXISTS idx_error_codes_lookup ON error_codes(appliance_type, brand, code);
    CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer_id);
    CREATE INDEX IF NOT EXISTS idx_tech_city ON technicians(city);
    CREATE INDEX IF NOT EXISTS idx_slots_tech ON tech_slots(tech_id, status);
    CREATE INDEX IF NOT EXISTS idx_tickets_customer ON tickets(customer_id);
    CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status);
    CREATE INDEX IF NOT EXISTS idx_ticket_events ON ticket_events(ticket_id);
    CREATE INDEX IF NOT EXISTS idx_chat_session ON chat_messages(session_id);
    CREATE INDEX IF NOT EXISTS idx_chat_customer ON chat_messages(customer_id);
    CREATE INDEX IF NOT EXISTS idx_callbacks_status ON callback_requests(status);
    CREATE INDEX IF NOT EXISTS idx_requests_status ON support_requests(status);
    CREATE INDEX IF NOT EXISTS idx_notifications_customer ON notifications(customer_id, is_read);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);
  `);
  db.exec(DEVICE_REGISTRATION_SQL);
}
