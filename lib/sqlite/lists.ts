import { uniqueKey } from "@handijitcom/data";
import { createStore } from "@handijitcom/data/sqlite";
import type { DataContext } from "@handijitcom/data/sqlite";
import type {
  FilterValue,
  RecordService,
  RecordServiceRow,
  RecordServiceSave,
} from "@handijitcom/engine-kit";
import { salonError, VALUE_LISTS } from "@handijitcom/engine-salon";
import type { ValueListCode, ValueSeed } from "@handijitcom/engine-salon";
import { sortKeyTr } from "@handijitcom/tr";

import { SALON_TABLE } from "./schema";
import { tableRecord } from "@handijitcom/engine-kit/sqlite";

/**
 * The columns that keep a list's codes: an entry one of them names is not removed. A row that stays
 * when the record it is part of is removed counts only while that record lives.
 */
const USES: Readonly<Record<ValueListCode, readonly string[]>> = {
  service_group: [
    "SELECT 1 FROM salon_service WHERE deleted_at IS NULL AND group_code = ?",
  ],
  source_channel: [
    "SELECT 1 FROM party_contact WHERE deleted_at IS NULL AND source = ?",
    "SELECT 1 FROM salon_appointment WHERE deleted_at IS NULL AND source_channel_code = ?",
    "SELECT 1 FROM salon_lead WHERE deleted_at IS NULL AND source_channel_code = ?",
  ],
  cancel_reason: [
    "SELECT 1 FROM salon_appointment WHERE deleted_at IS NULL AND cancel_reason_code = ?",
  ],
  postpone_reason: [
    "SELECT 1 FROM salon_appointment WHERE deleted_at IS NULL AND postpone_reason_code = ?",
  ],
  eligibility_tag: [
    "SELECT 1 FROM salon_client WHERE deleted_at IS NULL AND skin_type_code = ?",
    "SELECT 1 FROM salon_resource_profile p WHERE p.deleted_at IS NULL AND EXISTS (SELECT 1 FROM json_each(p.eligibility_tags_json) t WHERE t.value = ?)",
  ],
  photo_angle: [
    "SELECT 1 FROM attachment_document x JOIN salon_client s ON s.id = x.entity_id AND s.deleted_at IS NULL WHERE x.deleted_at IS NULL AND x.angle = ?",
  ],
  objection: [
    "SELECT 1 FROM salon_consultation WHERE deleted_at IS NULL AND objection_code = ?",
  ],
  lost_reason: [
    "SELECT 1 FROM salon_lead WHERE deleted_at IS NULL AND lost_reason_code = ?",
  ],
  event_kind: [
    "SELECT 1 FROM salon_event_file WHERE deleted_at IS NULL AND kind_code = ?",
  ],
  staff_role: [
    "SELECT 1 FROM salon_staff_profile p JOIN employee_staff e ON e.id = p.staff_id AND e.deleted_at IS NULL WHERE p.deleted_at IS NULL AND (p.primary_role_code = ?1 OR EXISTS (SELECT 1 FROM json_each(p.roles_json) r WHERE r.value = ?1))",
    "SELECT 1 FROM salon_service_step x JOIN salon_service s ON s.id = x.service_id AND s.deleted_at IS NULL WHERE x.deleted_at IS NULL AND x.default_role_code = ?",
  ],
  alert_kind: [
    "SELECT 1 FROM salon_client_alert x JOIN salon_client s ON s.id = x.client_id AND s.deleted_at IS NULL WHERE x.deleted_at IS NULL AND x.kind_code = ?",
  ],
  attribute: [
    "SELECT 1 FROM salon_service_price x JOIN salon_service s ON s.id = x.service_id AND s.deleted_at IS NULL WHERE x.deleted_at IS NULL AND x.attribute_code = ?",
    "SELECT 1 FROM salon_interval_rule WHERE deleted_at IS NULL AND attribute_code = ?",
    "SELECT 1 FROM salon_package_template_line x JOIN salon_package_template s ON s.id = x.template_id AND s.deleted_at IS NULL WHERE x.deleted_at IS NULL AND x.attribute_code = ?",
    "SELECT 1 FROM salon_package_line WHERE deleted_at IS NULL AND attribute_code = ?",
    "SELECT 1 FROM salon_appointment_step WHERE deleted_at IS NULL AND attribute_code = ?",
  ],
};

/**
 * The fields of a record that name list entries: a field's list, or the lists of a `rows`
 * field's columns.
 */
type ListFields = Readonly<
  Record<string, ValueListCode | Readonly<Record<string, ValueListCode>>>
>;

/** The value lists of one open file (`salon_value_list`, `salon_value_item`). */
type Lists = {
  /** Adds the lists the file does not have yet, with what the program starts them with. */
  readonly install: (
    seeds: Readonly<Record<ValueListCode, readonly ValueSeed[]>>
  ) => void;
  /** The record service of a list's entries. */
  readonly record: (list: ValueListCode) => RecordService;
  /** The code of an entry by its id. */
  readonly codeOf: (id: string) => string;
  /** The live entry of a code, or null. */
  readonly find: (
    list: ValueListCode,
    code: string
  ) => { id: string; label: string; minutes: number | null } | null;
  /** Brings an entry back that was removed while no live record named it; the live one stays. */
  readonly revive: (list: ValueListCode, code: string) => void;
  /** The label of a code; null for none, or for one the list no longer has. */
  readonly labelOf: (list: ValueListCode, code: string) => string | null;
  /**
   * A record service whose rows keep list codes, as its channels need it: entries by their ids.
   */
  readonly named: (
    service: RecordService,
    fields: ListFields,
    filters?: Readonly<Record<string, ValueListCode>>
  ) => RecordService;
};

type Named = Readonly<Record<string, unknown>>;

const createLists = (data: DataContext): Lists => {
  const lists = createStore(data, SALON_TABLE.value_list);
  const items = createStore(data, SALON_TABLE.value_item);
  const listId = (list: ValueListCode): string =>
    (
      data.db
        .prepare(
          "SELECT id FROM salon_value_list WHERE code_key = ? AND deleted_at IS NULL"
        )
        .get(uniqueKey(list)) as { id: string }
    ).id;

  const add = (
    list: string,
    { code, label, minutes }: ValueSeed,
    sortOrder: number
  ): string =>
    items.insert({
      list_id: list,
      code,
      code_key: uniqueKey(code),
      label,
      label_sort: sortKeyTr(label),
      sort_order: sortOrder,
      active: true,
      attributes_json: minutes === undefined ? {} : { minutes },
    }).id as string;

  const install: Lists["install"] = (seeds) => {
    for (const list of VALUE_LISTS) {
      if (lists.count({ where: "code_key = ?", params: [uniqueKey(list)] }) > 0)
        continue;
      const { id } = lists.insert({
        code: list,
        code_key: uniqueKey(list),
        label: list,
        owner: "core",
        extensible: true,
      });
      seeds[list].forEach((seed, index) => add(id as string, seed, index));
    }
  };

  const codeOf = (id: string): string => {
    const row = data.db
      .prepare(
        "SELECT code FROM salon_value_item WHERE id = ? AND deleted_at IS NULL"
      )
      .get(id) as { code: string } | undefined;
    if (row === undefined)
      throw salonError("INVALID", "Seçilen değer artık listede yok.");
    return row.code;
  };

  const find: Lists["find"] = (list, code) =>
    (data.db
      .prepare(
        `SELECT i.id AS id, i.label AS label,
           json_extract(i.attributes_json, '$.minutes') AS minutes
         FROM salon_value_item i JOIN salon_value_list l ON l.id = i.list_id
         WHERE l.code_key = ? AND i.code_key = ? AND i.deleted_at IS NULL`
      )
      .get(uniqueKey(list), uniqueKey(code)) as
      ReturnType<Lists["find"]> | undefined) ?? null;

  /** A new entry's code: its label folded, with a number when another entry has it. */
  const newCode = (list: string, label: string): string => {
    const base = uniqueKey(label).toLowerCase();
    let code = base;
    for (
      let next = 2;
      items.count({
        where: "list_id = ? AND code_key = ?",
        params: [list, uniqueKey(code)],
      }) > 0;
      next += 1
    )
      code = `${base} ${next}`;
    return code;
  };

  const record: Lists["record"] = (list) =>
    tableRecord(data, {
      table: SALON_TABLE.value_item,
      select: `t.label AS label, t.active AS active, t.code AS code,
        json_extract(t.attributes_json, '$.minutes') AS minutes`,
      where: `t.list_id = (SELECT id FROM salon_value_list WHERE code_key = '${uniqueKey(list)}' AND deleted_at IS NULL)`,
      booleans: ["active"],
      sorts: { active: "t.active", minutes: "minutes" },
      filters: { active: "t.active" },
      name: "t.label_sort",
      write: ({ value, previous }) => {
        const label = value("label") as string;
        const owner = listId(list);
        // "bacak" and "Bacak" are one name to who picks from the list.
        const isTaken = items
          .list({ where: "list_id = ?", params: [owner] })
          .some(
            (item) =>
              item["id"] !== previous?.id &&
              uniqueKey(item["label"] as string) === uniqueKey(label)
          );
        if (isTaken)
          throw salonError("CONFLICT", "Listede bu ad var.", "label");
        const code = previous === null ? newCode(owner, label) : undefined;
        return {
          label,
          label_sort: sortKeyTr(label),
          active: value("active"),
          attributes_json:
            value("minutes") === null ? {} : { minutes: value("minutes") },
          ...(code === undefined
            ? {}
            : {
                list_id: owner,
                code,
                code_key: uniqueKey(code),
                sort_order: items.count({
                  where: "list_id = ?",
                  params: [owner],
                }),
              }),
        };
      },
      canRemove: (row) => {
        for (const sql of USES[list])
          if (data.db.prepare(sql).get(row["code"] as string) !== undefined)
            throw salonError(
              "CONFLICT",
              "Bu değer kullanılıyor; listeden kaldırmak için “Kullanımda” işaretini kaldırın."
            );
      },
    });

  const mapped = (
    values: Named,
    fields: ListFields,
    turn: (list: ValueListCode, value: string) => string | null
  ): Named => {
    const changed: Record<string, unknown> = { ...values };
    for (const [field, list] of Object.entries(fields)) {
      const value = values[field];
      if (value === null || value === undefined) continue;
      changed[field] =
        typeof list === "object"
          ? (value as readonly Named[]).map((row) => mapped(row, list, turn))
          : Array.isArray(value)
            ? value.map((each) => turn(list, each as string))
            : turn(list, value as string);
    }
    return changed;
  };
  const toCode = (_list: ValueListCode, id: string): string => codeOf(id);
  const toId = (list: ValueListCode, code: string): string | null =>
    find(list, code)?.id ?? null;

  const revive: Lists["revive"] = (list, code) => {
    if (find(list, code) === null)
      for (const gone of items.list({
        where: "list_id = ? AND code_key = ?",
        params: [listId(list), uniqueKey(code)],
        deleted: "only",
        limit: 1,
      }))
        items.restore(gone["id"] as string, gone["version"] as number);
  };

  const named: Lists["named"] = (service, fields, filters = {}) => {
    const asRow = (row: RecordServiceRow): RecordServiceRow =>
      mapped(row, fields, toId) as RecordServiceRow;
    /** The stored row as the service gave it: its save compares codes with codes. */
    const stored = (row: RecordServiceRow | null): RecordServiceRow | null =>
      row === null ? null : service.get(row.id);
    return {
      ...service,
      list: (query) => {
        const wanted: Record<string, FilterValue> = { ...query.filters };
        for (const id of Object.keys(filters))
          if (Array.isArray(wanted[id]))
            wanted[id] = (wanted[id] as string[]).map(codeOf);
        const page = service.list({ ...query, filters: wanted });
        return { rows: page.rows.map(asRow), total: page.total };
      },
      get: (id) => {
        const row = service.get(id);
        return row === null ? null : asRow(row);
      },
      save: (save, previous) =>
        service.save(
          {
            ...save,
            values: mapped(
              save.values,
              fields,
              toCode
            ) as RecordServiceSave["values"],
          },
          stored(previous)
        ),
      ...(service.restore === undefined
        ? {}
        : {
            restore: (item) => {
              const row = (
                service.restore as NonNullable<RecordService["restore"]>
              )(item);
              mapped(row, fields, (list, code) => {
                revive(list, code);
                return null;
              });
              return asRow(row);
            },
          }),
    };
  };

  const labelOf: Lists["labelOf"] = (list, code) =>
    find(list, code)?.label ?? null;

  return { install, record, codeOf, find, revive, labelOf, named };
};

export type { ListFields, Lists };
export { createLists };
