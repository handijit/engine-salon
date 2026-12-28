import { defineTable } from "@handijitcom/data";
import type { ColumnSpec, TableDefinition } from "@handijitcom/data";
import {
  COMMON_COLUMNS_SQL,
  liveUniqueIndexSql,
  SEARCH_COLUMN_SQL,
} from "@handijitcom/data/sqlite";
import { settingTable } from "@handijitcom/engine-kit/sqlite";

/** The engine's catalog short name and its tables' prefix (engine document section 1). */
const ENGINE = Object.freeze({ name: "salon", prefix: "salon_" });

const SETTING = settingTable(ENGINE.prefix);

/**
 * One column written once: its SQL (`$` stands for its name) and its declaration for the store.
 * The table's SQL and its `defineTable` declaration are both made from it, so they never differ.
 */
type Column = {
  readonly sql: string;
  readonly spec: ColumnSpec;
  /** Made by the first step and dropped by a later one: the engine knows it no more. */
  readonly isDropped?: true;
  /** A later step added it: the first one makes the table without it. */
  readonly isAdded?: true;
};
const shipped = (column: Column): Column => ({ ...column, isDropped: true });

const text: Column = {
  sql: "TEXT NOT NULL DEFAULT ''",
  spec: { type: "text" },
};
const required: Column = {
  sql: "TEXT NOT NULL CHECK ($ <> '')",
  spec: { type: "text" },
};
const optionalText: Column = {
  sql: "TEXT",
  spec: { type: "text", nullable: true },
};
const instant: Column = { sql: "TEXT NOT NULL", spec: { type: "instant" } };
const optionalInstant: Column = {
  sql: "TEXT",
  spec: { type: "instant", nullable: true },
};
const day: Column = {
  sql: "TEXT NOT NULL CHECK (length($) = 10)",
  spec: { type: "date" },
};
const optionalDay: Column = {
  sql: "TEXT CHECK (length($) = 10)",
  spec: { type: "date", nullable: true },
};
const wallTime: Column = {
  sql: "TEXT NOT NULL CHECK (length($) = 16)",
  spec: { type: "wall-time" },
};
const optionalWallTime: Column = {
  sql: "TEXT CHECK (length($) = 16)",
  spec: { type: "wall-time", nullable: true },
};
const list: Column = {
  sql: "TEXT NOT NULL DEFAULT '[]'",
  spec: { type: "json" },
};
const object: Column = {
  sql: "TEXT NOT NULL DEFAULT '{}'",
  spec: { type: "json" },
};
const optionalId: Column = {
  sql: "TEXT",
  spec: { type: "id", nullable: true },
};
const anyId: Column = { sql: "TEXT NOT NULL", spec: { type: "id" } };
const reversedBy: Column = {
  sql: "TEXT",
  spec: { type: "id", nullable: true, link: true },
};

/** The folded key of a text column, unique among live rows (its index is in `unique`). */
const key = (of: string): Column => ({
  sql: "TEXT NOT NULL",
  spec: { type: "text", businessKey: of },
});
/** The Turkish sort key of a name (`sortKeyTr`). */
const sortText: Column = { sql: "TEXT NOT NULL", spec: { type: "text" } };
const flag = (isOn = false): Column => ({
  sql: `INTEGER NOT NULL DEFAULT ${isOn ? 1 : 0} CHECK ($ IN (0,1))`,
  spec: { type: "boolean" },
});
const whole = (check = "$ >= 0", initial?: number): Column => ({
  sql: `INTEGER NOT NULL${initial === undefined ? "" : ` DEFAULT ${initial}`} CHECK (${check})`,
  spec: { type: "integer" },
});
const optionalWhole = (check = "$ >= 0"): Column => ({
  sql: `INTEGER CHECK (${check})`,
  spec: { type: "integer", nullable: true },
});
const scaled = (
  scale: NonNullable<ColumnSpec["scale"]>,
  check = "$ >= 0"
): Column => ({
  sql: `INTEGER NOT NULL DEFAULT 0 CHECK (${check})`,
  spec: { type: "integer", scale },
});
const optionalScaled = (scale: NonNullable<ColumnSpec["scale"]>): Column => ({
  sql: "INTEGER CHECK ($ >= 0)",
  spec: { type: "integer", scale, nullable: true },
});
/** An amount that is something: a tip, a deposit. */
const amount: Column = {
  sql: "INTEGER NOT NULL CHECK ($ > 0)",
  spec: { type: "integer", scale: "kurus" },
};
const quantity: Column = {
  sql: "INTEGER NOT NULL CHECK ($ > 0)",
  spec: { type: "integer", scale: "qty4" },
};
const ref = (table: string, cascade = ""): Column => ({
  sql: `TEXT NOT NULL REFERENCES ${table} (id)${cascade}`,
  spec: { type: "id", references: table },
});
const childOf = (table: string): Column => ref(table, " ON DELETE CASCADE");
const optionalRef = (table: string): Column => ({
  sql: `TEXT REFERENCES ${table} (id)`,
  spec: { type: "id", references: table, nullable: true },
});
const choice = (values: readonly string[]): Column => ({
  sql: `TEXT NOT NULL CHECK ($ IN (${values.map((value) => `'${value}'`).join(",")}))`,
  spec: { type: "text" },
});
const optionalChoice = (values: readonly string[]): Column => ({
  sql: `TEXT CHECK ($ IN (${values.map((value) => `'${value}'`).join(",")}))`,
  spec: { type: "text", nullable: true },
});

type Table = {
  readonly class?: "main" | "ledger" | "derived";
  readonly columns: Readonly<Record<string, Column>>;
  /** The primary key of a derived table. */
  readonly key?: readonly string[];
  readonly search?: readonly string[];
  /** Unique among live rows. */
  readonly unique?: readonly (readonly string[])[];
  /** Unique among a ledger's rows that are not reversed. */
  readonly uniqueUnreversed?: readonly string[];
  readonly index?: readonly (readonly string[])[];
  readonly checks?: readonly string[];
};

/** A record another table names by its kind and its id. */
const linked = (role: string): Readonly<Record<string, Column>> => ({
  [`${role}_type`]: optionalText,
  [`${role}_id`]: optionalId,
});

/** Section 3.1's tables in its order, by the module that writes them. */
const TABLES: Readonly<Record<string, Table>> = {
  // core
  value_list: {
    columns: {
      code: required,
      code_key: key("code"),
      label: required,
      owner: text,
      extensible: flag(true),
    },
    unique: [["code_key"]],
  },
  value_item: {
    columns: {
      list_id: ref("salon_value_list"),
      code: required,
      code_key: key("code"),
      label: required,
      label_sort: sortText,
      sort_order: whole("$ >= 0", 0),
      color_role: shipped(text),
      active: flag(true),
      attributes_json: object,
    },
    search: ["label"],
    unique: [["list_id", "code_key"]],
  },
  // party
  client: {
    columns: {
      contact_id: ref("party_contact"),
      client_no: required,
      client_no_key: key("client_no"),
      gender: choice(["female", "male", "other", "unspecified"]),
      campaign_code: text,
      skin_type_code: text,
      warning_note: text,
      deposit_required: flag(),
      status: choice(["active", "passive", "blocked"]),
    },
    search: ["client_no", "campaign_code"],
    unique: [["contact_id"], ["client_no_key"]],
    index: [["status"]],
  },
  client_staff: {
    columns: {
      client_id: ref("salon_client"),
      staff_id: ref("employee_staff"),
      kind: choice(["preferred", "portfolio"]),
      origin: choice(["manual", "auto", "transfer"]),
      since_on: day,
    },
    unique: [["client_id", "staff_id", "kind"]],
    index: [["staff_id"]],
  },
  client_alert: {
    columns: {
      client_id: ref("salon_client"),
      kind_code: required,
      body: required,
      requires_ack: flag(),
      ...linked("source"),
      opened_on: day,
      closed_at: optionalInstant,
      close_reason: text,
    },
    index: [["client_id", "closed_at"]],
    checks: ["closed_at IS NULL OR close_reason <> ''"],
  },
  alert_ack: {
    class: "ledger",
    columns: {
      alert_id: ref("salon_client_alert"),
      appointment_id: optionalId,
      acked_at: instant,
    },
    index: [["alert_id", "appointment_id"]],
  },
  // catalog
  service: {
    columns: {
      product_id: ref("product_product"),
      group_code: required,
      recommended_interval_days: optionalWhole("$ > 0"),
      entitlement_kind_code: text,
      skill_id: optionalRef("employee_skill"),
      interval_rule_id: optionalRef("salon_interval_rule"),
      attribute_list_code: text,
      adults_only: flag(),
      is_laser: flag(),
      about_text: text,
      effects_text: text,
      care_text: text,
      color_role: shipped(text),
      sort_order: whole("$ >= 0", 0),
    },
    unique: [["product_id"]],
    index: [["group_code"]],
  },
  service_step: {
    columns: {
      service_id: childOf("salon_service"),
      seq: whole("$ >= 1"),
      name: required,
      kind: choice(["apply", "wait", "finish"]),
      duration_min: whole("$ > 0"),
      staff_required: flag(true),
      default_role_code: text,
      commission_share_pct: scaled("pct2", "$ BETWEEN 0 AND 10000"),
    },
    unique: [["service_id", "seq"]],
    checks: ["kind <> 'wait' OR staff_required = 0"],
  },
  step_requirement: {
    columns: {
      step_id: childOf("salon_service_step"),
      resource_kind_code: required,
      qty: whole("$ >= 1", 1),
      eligibility_tags_json: list,
      same_as_seq: optionalWhole("$ >= 1"),
      staff_competence_required: flag(),
    },
    index: [["step_id"]],
  },
  service_recipe: {
    columns: {
      service_id: childOf("salon_service"),
      variant_id: ref("product_variant"),
      qty: quantity,
      disposable: flag(),
    },
    unique: [["service_id", "variant_id"]],
  },
  service_price: {
    columns: {
      service_id: childOf("salon_service"),
      attribute_code: required,
      price: scaled("price4"),
    },
    unique: [["service_id", "attribute_code"]],
  },
  service_set: {
    columns: {
      name: required,
      name_sort: sortText,
      code_key: key("name"),
      transition_min: whole("$ >= 0", 0),
      price: optionalScaled("kurus"),
      active: flag(true),
    },
    search: ["name"],
    unique: [["code_key"]],
  },
  service_set_step: {
    columns: {
      set_id: childOf("salon_service_set"),
      seq: whole("$ >= 1"),
      service_id: ref("salon_service"),
      duration_min: optionalWhole("$ > 0"),
      resource_kind_code: text,
    },
    unique: [["set_id", "seq"]],
  },
  interval_rule: {
    columns: {
      name: required,
      name_sort: sortText,
      code_key: key("name"),
      service_id: optionalRef("salon_service"),
      attribute_code: text,
      default_wait_days: whole("$ > 0"),
      followup_grace_days: whole("$ >= 0", 14),
    },
    search: ["name"],
    unique: [["code_key"]],
    index: [["service_id"]],
  },
  interval_step: {
    columns: {
      rule_id: childOf("salon_interval_rule"),
      from_seq: whole("$ >= 1"),
      to_seq: optionalWhole("$ >= 1"),
      wait_days: whole("$ > 0"),
    },
    unique: [["rule_id", "from_seq"]],
    checks: ["to_seq IS NULL OR to_seq >= from_seq"],
  },
  product_profile: {
    columns: {
      product_id: ref("product_product"),
      stock_kind: choice(["retail", "cabin", "both"]),
      content_qty: optionalScaled("qty4"),
      content_unit_id: optionalId,
      avg_usage_days: optionalWhole("$ > 0"),
      recommendable: flag(),
    },
    unique: [["product_id"]],
  },
  package_template: {
    columns: {
      name: required,
      name_sort: sortText,
      code_key: key("name"),
      price: scaled("kurus"),
      validity_days: optionalWhole("$ > 0"),
      max_installments: whole("$ >= 1", 1),
      contract_form_id: optionalRef("salon_form_template"),
      active: flag(true),
    },
    search: ["name"],
    unique: [["code_key"]],
  },
  package_template_line: {
    columns: {
      template_id: childOf("salon_package_template"),
      service_id: ref("salon_service"),
      attribute_code: text,
      sessions: whole("$ > 0"),
    },
    unique: [["template_id", "service_id", "attribute_code"]],
  },
  // staff
  staff_profile: {
    columns: {
      staff_id: ref("employee_staff"),
      resource_id: optionalRef("scheduling_resource"),
      primary_role_code: text,
      roles_json: list,
      gender: choice(["female", "male", "other", "unspecified"]),
      color_role: shipped(text),
      left_on: optionalDay,
      certificate: text,
    },
    unique: [["staff_id"]],
  },
  device_permit: {
    columns: {
      staff_id: ref("employee_staff"),
      resource_id: ref("scheduling_resource"),
    },
    unique: [["staff_id", "resource_id"]],
  },
  earning_model: {
    columns: {
      staff_id: ref("employee_staff"),
      model: choice(["commission", "chair_rent", "mixed"]),
      rent_amount: optionalScaled("kurus"),
      rent_period: optionalChoice(["weekly", "monthly"]),
      valid_from_on: day,
      valid_to_on: optionalDay,
    },
    unique: [["staff_id", "valid_from_on"]],
    checks: [
      "model = 'commission' OR (rent_amount IS NOT NULL AND rent_period IS NOT NULL)",
      "valid_to_on IS NULL OR valid_to_on >= valid_from_on",
    ],
  },
  // resources
  resource_profile: {
    columns: {
      resource_id: ref("scheduling_resource"),
      kind_code: required,
      capacity: whole("$ >= 1", 1),
      prep_min: whole("$ >= 0", 0),
      eligibility_tags_json: list,
      room_resource_id: optionalRef("scheduling_resource"),
      asset_object_id: optionalRef("asset_object"),
      counter_limit: optionalWhole("$ > 0"),
      sort_order: whole("$ >= 0", 0),
    },
    unique: [["resource_id"]],
    index: [["kind_code"]],
  },
  // documents
  form_template: {
    columns: {
      name: required,
      name_sort: sortText,
      code_key: key("name"),
      kind: choice([
        "info_consent",
        "health_declaration",
        "pre_assessment",
        "photo_permission",
        "disclosure",
        "other",
      ]),
      body_text: text,
      dynamicform_template_id: optionalRef("dynamicform_template"),
      revision_no: whole("$ >= 1", 1),
    },
    search: ["name"],
    unique: [["code_key"]],
  },
  service_form: {
    columns: {
      service_id: ref("salon_service"),
      form_id: ref("salon_form_template"),
      required: flag(true),
      scope: choice(["first_session", "every_session", "renew_days"]),
      renew_days: optionalWhole("$ > 0"),
    },
    unique: [["service_id", "form_id"]],
    checks: ["scope <> 'renew_days' OR renew_days IS NOT NULL"],
  },
  signing: {
    columns: {
      client_id: ref("salon_client"),
      form_id: ref("salon_form_template"),
      form_revision_no: whole("$ >= 1"),
      status: choice(["signed", "withdrawn"]),
      appointment_id: optionalRef("salon_appointment"),
      service_id: optionalRef("salon_service"),
      staff_id: optionalRef("employee_staff"),
      dynamicform_response_id: optionalRef("dynamicform_response"),
      health_consent: flag(),
      outcome: optionalChoice(["suitable", "postponed"]),
      photo_keep: flag(),
      photo_publish: flag(),
      signed_on: day,
      signed_at: instant,
      signer_name: required,
      guardian_name: text,
      signature: text,
      withdrawn_at: optionalInstant,
    },
    index: [["client_id", "form_id"], ["appointment_id"]],
  },
  // calendar
  appointment: {
    columns: {
      scheduling_appointment_id: ref("scheduling_appointment"),
      client_id: optionalRef("salon_client"),
      walk_in_name: text,
      /** Of a name alone, when it was given. */
      walk_in_phone: { ...text, isAdded: true },
      status: choice([
        "planned",
        "confirmed",
        "arrived",
        "in_service",
        "completed",
        "invoiced",
        "no_show",
        "cancelled",
        "postponed",
      ]),
      source_channel_code: text,
      note: text,
      group_id: optionalRef("salon_booking_group"),
      confirmed_at: optionalInstant,
      confirm_method: optionalChoice(["phone", "message", "in_person"]),
      cancel_reason_code: text,
      cancelled_at: optionalInstant,
      postpone_reason_code: text,
      return_on: optionalDay,
      override_reason: text,
      reminded_at: optionalInstant,
    },
    unique: [["scheduling_appointment_id"]],
    index: [["client_id", "status"], ["status"], ["group_id"]],
    checks: ["client_id IS NOT NULL OR walk_in_name <> ''"],
  },
  appointment_step: {
    columns: {
      appointment_id: childOf("salon_appointment"),
      seq: whole("$ >= 1"),
      service_id: ref("salon_service"),
      service_step_id: optionalRef("salon_service_step"),
      attribute_code: text,
      staff_id: optionalRef("employee_staff"),
      starts_local: wallTime,
      ends_local: wallTime,
      status: choice(["planned", "started", "done"]),
      actual_start_at: optionalInstant,
      actual_end_at: optionalInstant,
      timer_due_at: optionalInstant,
    },
    unique: [["appointment_id", "seq"]],
    index: [["staff_id", "starts_local"], ["starts_local"]],
    checks: ["ends_local > starts_local"],
  },
  booking_group: {
    columns: {
      kind: choice(["multi_service", "service_set", "event_day"]),
      set_id: optionalRef("salon_service_set"),
      ...linked("origin"),
      title: text,
      move_policy: choice(["together", "warn"]),
      participants: whole("$ BETWEEN 1 AND 30", 1),
    },
  },
  postponement: {
    columns: {
      client_id: ref("salon_client"),
      appointment_id: optionalRef("salon_appointment"),
      service_id: optionalRef("salon_service"),
      attribute_code: text,
      reason_code: required,
      return_on: optionalDay,
      status: choice(["open", "ended", "closed"]),
      closed_at: optionalInstant,
      note: text,
    },
    index: [["client_id", "status"]],
  },
  no_show: {
    class: "ledger",
    columns: {
      appointment_id: ref("salon_appointment"),
      client_id: optionalRef("salon_client"),
      marked_at: instant,
      reversed_by: reversedBy,
    },
    index: [["client_id"]],
    uniqueUnreversed: ["appointment_id"],
  },
  client_stats: {
    class: "derived",
    key: ["client_id"],
    columns: {
      client_id: ref("salon_client"),
      first_visit_on: optionalDay,
      last_visit_on: optionalDay,
      visit_count: whole("$ >= 0", 0),
      no_show_count: whole("$ >= 0", 0),
      last_staff_id: optionalId,
      top_staff_6m_id: optionalId,
      last_service_ids_json: list,
    },
  },
  // cards
  card_template: {
    columns: {
      name: required,
      name_sort: sortText,
      code_key: key("name"),
      kind: choice([
        "color_formula",
        "cut_preference",
        "skin_profile",
        "session_note",
        "laser_setting",
        "preference",
        "other",
      ]),
      dynamicform_template_id: ref("dynamicform_template"),
      has_materials: flag(),
      prefill_from_last: flag(),
      reason_on_change: flag(),
      per_attribute: flag(),
    },
    search: ["name"],
    unique: [["code_key"]],
  },
  service_card: {
    columns: {
      service_id: ref("salon_service"),
      template_id: ref("salon_card_template"),
      required_on_close: flag(),
    },
    unique: [["service_id", "template_id"]],
  },
  card: {
    columns: {
      client_id: ref("salon_client"),
      template_id: ref("salon_card_template"),
      appointment_id: optionalRef("salon_appointment"),
      appointment_step_id: optionalRef("salon_appointment_step"),
      card_on: day,
      staff_id: optionalRef("employee_staff"),
      attribute_code: text,
      dynamicform_response_id: optionalRef("dynamicform_response"),
      materials_json: list,
      summary: text,
      copied_from_id: optionalRef("salon_card"),
      change_reason: text,
      shots: whole("$ >= 0", 0),
    },
    search: ["summary"],
    index: [["client_id", "template_id", "card_on"], ["appointment_id"]],
  },
  // packages
  package: {
    columns: {
      client_id: ref("salon_client"),
      template_id: optionalRef("salon_package_template"),
      package_no: required,
      package_no_key: key("package_no"),
      name: required,
      sold_on: day,
      seller_staff_id: optionalRef("employee_staff"),
      amount: scaled("kurus"),
      cash_price: scaled("kurus"),
      down_payment: scaled("kurus"),
      installment_count: whole("$ >= 0", 0),
      first_due_on: optionalDay,
      expires_on: optionalDay,
      status: choice(["active", "refunded", "cancelled"]),
      billingschedule_plan_id: optionalRef("billingschedule_plan"),
      sale_receipt_id: optionalRef("salon_receipt"),
      note: text,
    },
    search: ["package_no", "name"],
    unique: [["package_no_key"]],
    index: [["client_id", "status"]],
  },
  package_line: {
    columns: {
      package_id: childOf("salon_package"),
      service_id: ref("salon_service"),
      attribute_code: text,
      sessions: whole("$ > 0"),
      entitlement_package_id: ref("entitlement_package"),
      line_amount: scaled("kurus"),
    },
    unique: [["entitlement_package_id"]],
    index: [["package_id"]],
  },
  package_state: {
    class: "derived",
    key: ["package_id"],
    columns: {
      package_id: ref("salon_package"),
      sessions_total: whole(),
      sessions_used: whole(),
      sessions_left: whole(),
      frozen_from_on: optionalDay,
      frozen_until_on: optionalDay,
      effective_expires_on: optionalDay,
      last_session_on: optionalDay,
    },
  },
  session_use: {
    class: "ledger",
    columns: {
      appointment_step_id: optionalRef("salon_appointment_step"),
      receipt_line_id: optionalRef("salon_receipt_line"),
      package_line_id: ref("salon_package_line"),
      entitlement_movement_id: anyId,
      used_at: instant,
      reversed_by: reversedBy,
    },
    index: [["package_line_id"]],
    uniqueUnreversed: ["appointment_step_id"],
  },
  // stock
  material_use: {
    class: "ledger",
    columns: {
      appointment_id: optionalRef("salon_appointment"),
      card_id: optionalRef("salon_card"),
      receipt_line_id: optionalRef("salon_receipt_line"),
      service_id: optionalRef("salon_service"),
      variant_id: ref("product_variant"),
      qty: quantity,
      unit_cost: scaled("price4"),
      amount: scaled("kurus"),
      source: choice(["recipe", "card"]),
      stock_movement_id: optionalId,
      reversed_by: reversedBy,
    },
    index: [
      ["appointment_id"],
      ["card_id"],
      ["receipt_line_id"],
      ["variant_id"],
    ],
  },
  product_recommendation: {
    columns: {
      client_id: ref("salon_client"),
      variant_id: ref("product_variant"),
      staff_id: optionalRef("employee_staff"),
      receipt_line_id: optionalRef("salon_receipt_line"),
      recommended_on: day,
      sold_on: optionalDay,
      renew_on: optionalDay,
      status: choice(["open", "sold", "dismissed"]),
    },
    index: [["client_id", "status"], ["renew_on"]],
  },
  // billing
  receipt: {
    columns: {
      document_id: ref("commercialdocument_document"),
      client_id: optionalRef("salon_client"),
      appointment_id: optionalRef("salon_appointment"),
      event_file_id: optionalRef("salon_event_file"),
      walk_in_name: text,
      kind: choice(["sale", "refund"]),
      refund_of_id: optionalRef("salon_receipt"),
      status: choice(["open", "closed"]),
      credit_amount: scaled("kurus"),
      invoice_document_id: optionalRef("commercialdocument_document"),
    },
    unique: [["document_id"]],
    index: [
      ["status"],
      ["client_id"],
      ["appointment_id"],
      ["event_file_id"],
      ["refund_of_id"],
      ["invoice_document_id"],
    ],
    checks: [
      "credit_amount = 0 OR client_id IS NOT NULL",
      "(kind = 'refund') = (refund_of_id IS NOT NULL)",
    ],
  },
  receipt_line: {
    columns: {
      document_line_id: anyId,
      receipt_id: ref("salon_receipt"),
      line_kind: choice(["service", "product", "package_sale"]),
      ...linked("source"),
      attribute_code: text,
      appointment_step_id: optionalRef("salon_appointment_step"),
      performer_staff_id: optionalRef("employee_staff"),
      seller_staff_id: optionalRef("employee_staff"),
      coverage: choice(["paid", "package"]),
      session_use_id: optionalRef("salon_session_use"),
      material_cost: {
        sql: "INTEGER NOT NULL",
        spec: { type: "integer", scale: "kurus" },
      },
    },
    unique: [["document_line_id"]],
    index: [
      ["receipt_id"],
      ["source_type", "source_id"],
      ["appointment_step_id"],
    ],
  },
  tip: {
    class: "ledger",
    columns: {
      receipt_id: ref("salon_receipt"),
      staff_id: optionalRef("employee_staff"),
      amount,
      treasury_movement_id: optionalId,
      reversed_by: reversedBy,
    },
    index: [["receipt_id"], ["staff_id"]],
  },
  deposit: {
    columns: {
      client_id: ref("salon_client"),
      ...linked("target"),
      amount,
      treasury_movement_id: optionalId,
      receipt_id: optionalRef("salon_receipt"),
      status: choice(["requested", "held", "applied", "refunded", "forfeited"]),
    },
    index: [
      ["client_id", "status"],
      ["target_type", "target_id"],
    ],
    checks: ["status = 'requested' OR treasury_movement_id IS NOT NULL"],
  },
  // commission
  commission_split: {
    class: "ledger",
    columns: {
      receipt_line_id: ref("salon_receipt_line"),
      staff_id: ref("employee_staff"),
      service_step_id: optionalRef("salon_service_step"),
      share_pct: scaled("pct2", "$ BETWEEN 0 AND 10000"),
      base_amount: {
        sql: "INTEGER NOT NULL",
        spec: { type: "integer", scale: "kurus" },
      },
      // Another did it after all: the part that replaced it, or itself when nobody did.
      reversed_by: { ...reversedBy, isAdded: true },
    },
    index: [["receipt_line_id"], ["staff_id"]],
  },
  // personnel
  rent_charge: {
    class: "ledger",
    columns: {
      staff_id: ref("employee_staff"),
      period: required,
      model_id: ref("salon_earning_model"),
      amount,
      reversed_by: reversedBy,
    },
    uniqueUnreversed: ["staff_id", "period"],
  },
  // leads
  lead: {
    columns: {
      casefile_file_id: ref("casefile_file"),
      contact_id: ref("party_contact"),
      client_id: optionalRef("salon_client"),
      source_channel_code: required,
      campaign_code: text,
      external_ref: optionalText,
      arrived_at: instant,
      interest_service_ids_json: list,
      assigned_staff_id: optionalRef("employee_staff"),
      lost_reason_code: text,
    },
    unique: [["casefile_file_id"], ["external_ref"]],
    index: [["contact_id"], ["arrived_at"]],
  },
  consultation: {
    columns: {
      lead_id: optionalRef("salon_lead"),
      client_id: optionalRef("salon_client"),
      consulted_on: day,
      staff_id: optionalRef("employee_staff"),
      recommended_json: list,
      quote_amount: optionalScaled("kurus"),
      objection_code: text,
      objection_note: text,
      return_on: optionalDay,
      result: choice([
        "pending",
        "package_sold",
        "thinking",
        "declined",
        "no_answer",
      ]),
      package_id: optionalRef("salon_package"),
    },
    index: [["result", "return_on"], ["lead_id"], ["client_id"]],
    checks: ["lead_id IS NOT NULL OR client_id IS NOT NULL"],
  },
  event_file: {
    columns: {
      casefile_file_id: ref("casefile_file"),
      client_id: ref("salon_client"),
      kind_code: required,
      event_on: day,
      event_time: optionalText,
      venue: text,
      package_amount: scaled("kurus"),
      deposit_amount: scaled("kurus"),
      remaining_due_on: optionalDay,
      trial_on: optionalDay,
      booking_group_id: optionalRef("salon_booking_group"),
    },
    unique: [["casefile_file_id"]],
    index: [["event_on"], ["client_id"]],
  },
  event_person: {
    columns: {
      event_file_id: childOf("salon_event_file"),
      name: required,
      role_label: text,
      service_id: optionalRef("salon_service"),
      staff_id: optionalRef("employee_staff"),
      starts_local: optionalWallTime,
      appointment_id: optionalRef("salon_appointment"),
    },
    index: [["event_file_id"]],
  },
  // followups
  visit_rhythm: {
    class: "derived",
    key: ["client_id", "service_group_code"],
    columns: {
      client_id: ref("salon_client"),
      service_group_code: required,
      median_interval_days: whole("$ > 0"),
      source: choice(["history", "default"]),
      last_visit_on: day,
      // The visit it is counted from (a finished appointment, else a receipt) and what was done.
      ...linked("last"),
      last_service_id: ref("salon_service"),
      expected_on: day,
      delay_days: whole("1"),
      computed_at: instant,
    },
    index: [["expected_on"]],
  },
  gap_offer: {
    class: "ledger",
    columns: {
      cancelled_appointment_id: ref("salon_appointment"),
      client_id: ref("salon_client"),
      rank: whole("$ >= 1"),
      offered_at: instant,
      booked_appointment_id: {
        sql: "TEXT REFERENCES salon_appointment (id)",
        spec: {
          type: "id",
          references: "salon_appointment",
          nullable: true,
          link: true,
        },
      },
    },
    index: [["cancelled_appointment_id"]],
  },
};

/** The tables of the second step: a program has shipped with the first. */
const LATER_TABLES: Readonly<Record<string, Table>> = {
  // billing
  cancelled_invoice: {
    class: "ledger",
    columns: {
      document_id: ref("commercialdocument_document"),
      receipt_id: ref("salon_receipt"),
    },
    unique: [["document_id"]],
    index: [["receipt_id"]],
  },
  // stock
  goods_line: {
    class: "ledger",
    columns: {
      stock_movement_id: ref("stock_movement"),
      unit_price: scaled("price4"),
      vat_rate: scaled("pct2"),
      vat: scaled("kurus"),
    },
    unique: [["stock_movement_id"]],
  },
};

/** The tables the fourth step makes. */
const COST_TABLES: Readonly<Record<string, Table>> = {
  // stock
  cost_change: {
    class: "ledger",
    columns: {
      receipt_line_id: ref("salon_receipt_line"),
      changed_on: day,
      amount: {
        sql: "INTEGER NOT NULL CHECK ($ <> 0)",
        spec: { type: "integer", scale: "kurus" },
      },
    },
    index: [["receipt_line_id"], ["changed_on"]],
  },
};

const isDerived = (table: Table): boolean => table.class === "derived";

/** A table's `CREATE TABLE` with its indexes. */
const sqlOf = (short: string, table: Table): string => {
  const name = `${ENGINE.prefix}${short}`;
  const lines = [
    ...(isDerived(table) ? [] : [COMMON_COLUMNS_SQL]),
    ...Object.entries(table.columns).flatMap(([column, { isAdded, sql }]) =>
      isAdded === true ? [] : [`${column} ${sql.replaceAll("$", column)}`]
    ),
    ...(table.search === undefined ? [] : [SEARCH_COLUMN_SQL]),
    ...(table.key === undefined
      ? []
      : [`PRIMARY KEY (${table.key.join(", ")})`]),
    ...(table.checks ?? []).map((check) => `CHECK (${check})`),
  ];
  // `_u1`, `_u2` for the unique ones, `_i1` for the rest: a name of its columns gets too long.
  const index = (kind: "i" | "u", position: number): string =>
    `${name}_${kind}${position + 1}_idx`;
  return [
    `CREATE TABLE ${name} (\n  ${lines.join(",\n  ")}\n)`,
    ...(table.unique ?? []).map((columns, position) =>
      liveUniqueIndexSql(index("u", position), name, [...columns])
    ),
    ...(table.uniqueUnreversed === undefined
      ? []
      : [
          `CREATE UNIQUE INDEX ${index("u", (table.unique ?? []).length)} ON ${name} (${table.uniqueUnreversed.join(", ")}) WHERE reversed_by IS NULL AND deleted_at IS NULL`,
        ]),
    ...(table.index ?? []).map(
      (columns, position) =>
        `CREATE INDEX ${index("i", position)} ON ${name} (${columns.join(", ")})`
    ),
  ]
    .map((statement) => `${statement};`)
    .join("\n");
};

const declared = (short: string, table: Table): TableDefinition =>
  defineTable({
    name: `${ENGINE.prefix}${short}`,
    prefix: ENGINE.prefix,
    class: table.class ?? "main",
    columns: Object.fromEntries(
      Object.entries(table.columns).flatMap(([column, { spec, isDropped }]) =>
        isDropped === true ? [] : [[column, spec]]
      )
    ),
    ...(table.search === undefined ? {} : { search: table.search }),
    ...(table.key === undefined ? {} : { key: table.key }),
  });

/**
 * The engine's tables (engine document section 3.1) as one migration step. Until the engine is
 * published this step may change; once a program has shipped, every change is a new step.
 */
const SALON_SCHEMA_V1_SQL = [
  SETTING.step,
  ...Object.entries(TABLES).map(([short, table]) => sqlOf(short, table)),
].join("\n\n");

/**
 * What a delivery's lines cost with their VAT, the cancelled invoices of a receipt, the used
 * materials in the order they are listed, a client by their contact (a removed one's too), and the
 * columns nothing ever wrote taken off.
 */
const SALON_SCHEMA_V2_SQL = [
  ...Object.entries(LATER_TABLES).map(([short, table]) => sqlOf(short, table)),
  "CREATE INDEX salon_material_use_live_idx ON salon_material_use (created_at) WHERE reversed_by IS NULL;",
  "CREATE INDEX salon_client_contact_idx ON salon_client (contact_id);",
  ...Object.entries(TABLES).flatMap(([short, { columns }]) =>
    Object.entries(columns).flatMap(([column, { isDropped }]) =>
      isDropped === true
        ? [`ALTER TABLE ${ENGINE.prefix}${short} DROP COLUMN ${column};`]
        : []
    )
  ),
].join("\n\n");

/**
 * What a sold line's materials came to cost on a day after its sale. It starts empty: on which day
 * the costs before it changed is not known.
 */
const SALON_SCHEMA_V4_SQL = Object.entries(COST_TABLES)
  .map(([short, table]) => sqlOf(short, table))
  .join("\n\n");

/**
 * The columns the fifth step adds: who did a closed receipt's line may be put right, and a visit
 * booked by a name alone may keep a phone.
 */
const SALON_SCHEMA_V5_SQL = Object.entries(TABLES)
  .flatMap(([short, { columns }]) =>
    Object.entries(columns).flatMap(([column, { isAdded, sql }]) =>
      isAdded === true
        ? [`ALTER TABLE ${ENGINE.prefix}${short} ADD COLUMN ${column} ${sql};`]
        : []
    )
  )
  .join("\n\n");

/** The declarations of the tables by their short name, for the store. */
const SALON_TABLE = Object.freeze({
  setting: SETTING.table,
  ...Object.fromEntries(
    Object.entries({ ...TABLES, ...LATER_TABLES, ...COST_TABLES }).map(
      ([short, table]) => [short, declared(short, table)]
    )
  ),
}) as Readonly<Record<SalonTableName, TableDefinition>>;

/** A table of the engine by its name without the prefix. */
type SalonTableName =
  | "setting"
  | "value_list"
  | "value_item"
  | "client"
  | "client_staff"
  | "client_alert"
  | "alert_ack"
  | "service"
  | "service_step"
  | "step_requirement"
  | "service_recipe"
  | "service_price"
  | "service_set"
  | "service_set_step"
  | "interval_rule"
  | "interval_step"
  | "product_profile"
  | "package_template"
  | "package_template_line"
  | "staff_profile"
  | "device_permit"
  | "earning_model"
  | "resource_profile"
  | "form_template"
  | "service_form"
  | "signing"
  | "appointment"
  | "appointment_step"
  | "booking_group"
  | "postponement"
  | "no_show"
  | "client_stats"
  | "card_template"
  | "service_card"
  | "card"
  | "package"
  | "package_line"
  | "package_state"
  | "session_use"
  | "material_use"
  | "product_recommendation"
  | "receipt"
  | "receipt_line"
  | "tip"
  | "deposit"
  | "commission_split"
  | "rent_charge"
  | "lead"
  | "consultation"
  | "event_file"
  | "event_person"
  | "visit_rhythm"
  | "gap_offer"
  | "goods_line"
  | "cancelled_invoice"
  | "cost_change";

/** The declarations of the tables, for the undo stack, the sample and the backup. */
const SALON_TABLES: readonly TableDefinition[] = Object.freeze(
  Object.values(SALON_TABLE)
);

const SETTING_TABLE = SETTING.table;

export type { SalonTableName };
export {
  ENGINE,
  SALON_SCHEMA_V1_SQL,
  SALON_SCHEMA_V2_SQL,
  SALON_SCHEMA_V4_SQL,
  SALON_SCHEMA_V5_SQL,
  SALON_TABLE,
  SALON_TABLES,
  SETTING_TABLE,
};
