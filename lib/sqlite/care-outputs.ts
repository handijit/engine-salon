import { formatDay, formatQuantity } from "@handijitcom/app-kit";
import { instantToZonedTime } from "@handijitcom/date";
import { printAnswers } from "@handijitcom/domain-dynamic-form";
import { toUpperTr } from "@handijitcom/tr";
import type { DocumentCompany } from "@handijitcom/document-theme";
import type { Contact } from "@handijitcom/domain-party";
import {
  COLOR_CARD,
  CONSENT,
  DAY_SCHEDULE,
  HEALTH_FORMS,
  INFO_NOTE,
  PACKAGE_CONTRACT,
  salonError,
  SALON_RECORD_TYPES,
  SESSIONS_LEFT,
} from "@handijitcom/engine-salon";
import type { FormKind } from "@handijitcom/engine-salon";
import { SCHEDULING_RECORD_TYPES } from "@handijitcom/domain-scheduling";
import { needClient } from "./client-row";

import type { Cards } from "./cards";
import { yearlyRate } from "./charge";
import type { FormKeeper } from "./form-keeper";
import type { Packages } from "./packages";
import type { Receipts } from "./receipts";
import type { SalonWorld } from "./world";

type Data = Readonly<Record<string, unknown>>;

/** The firm as a contract names it: its legal name when it has one. */
const firmOf = (
  company: DocumentCompany
): Readonly<Record<"name" | "address" | "phone" | "email", string>> => ({
  name: company.legalName || company.name,
  address: company.address ?? "",
  phone: company.phone ?? "",
  email: company.email ?? "",
});

/** The two copies of a contract, the client's first. */
const COPIES = [
  { label: "Müşteri nüshası", isSecond: false },
  { label: "Salon nüshası", isSecond: true },
];

/** Refuses a document some part the law asks for is empty in, by the names of the parts. */
const needAll = (
  parts: readonly (readonly [string, string | null])[]
): void => {
  const empty = parts.filter(([, value]) => !value).map(([name]) => name);
  if (empty.length > 0)
    throw salonError(
      "INVALID",
      `Belge basılamıyor; eksik: ${empty.join(", ")}.`
    );
};

type ContractClient = {
  readonly name: string;
  readonly identity: string;
  readonly address: string;
  readonly phone: string;
};

/** A client as a contract names them. */
const contractClient = (
  world: SalonWorld,
  clientId: string
): ContractClient => {
  const row = needClient(world, clientId);
  const contact = world.services.party.contacts.get(
    row["contact_id"] as never
  ) as Contact;
  return {
    name: contact.name,
    identity: contact.taxNumber,
    address: [contact.address, contact.district, contact.city]
      .filter(Boolean)
      .join(", "),
    phone: contact.phoneE164,
  };
};

/** The outputs of the client's care: what was signed, the packages, the cards, the day's list. */
const registerCareOutputs = (
  world: SalonWorld,
  parts: {
    readonly cards: Cards;
    readonly keeper: FormKeeper;
    readonly packages: Packages;
    readonly receipts: Receipts;
  }
): void => {
  const { clock, data, lists, outputs, settings } = world;
  const { cards, keeper, packages, receipts } = parts;
  const { db } = data;
  const one = (sql: string, ...params: string[]): Data =>
    db.prepare(sql).get(...params) as Data;
  const clientName = (clientId: string): string =>
    needClient(world, clientId)["name"] as string;
  const regionOf = (code: string): string | null =>
    lists.labelOf("attribute", code);

  // --- What was signed ---------------------------------------------------------------------------
  /** The region and the device of a service in an appointment. */
  const visitOf = (appointmentId: string | null, serviceId: string | null) => {
    if (appointmentId === null || serviceId === null)
      return { region: null, device: null };
    const rows = db
      .prepare(
        `SELECT DISTINCT p.attribute_code AS attribute, r.name AS device
         FROM salon_appointment_step p
         LEFT JOIN scheduling_plan n ON n.owner_type = '${SALON_RECORD_TYPES.step}' AND n.owner_id = p.id
         LEFT JOIN scheduling_allocation h ON h.owner_type = '${SCHEDULING_RECORD_TYPES.plan}' AND h.owner_id = n.id
         LEFT JOIN scheduling_resource r ON r.id = h.resource_id AND r.kind = 'device'
         WHERE p.appointment_id = ? AND p.service_id = ? AND p.deleted_at IS NULL ORDER BY p.seq`
      )
      .all(appointmentId, serviceId) as {
      attribute: string;
      device: string | null;
    }[];
    const joined = (values: readonly (string | null)[]): string | null =>
      [...new Set(values.filter(Boolean))].join(", ") || null;
    return {
      region: joined(rows.map(({ attribute }) => regionOf(attribute))),
      device: joined(rows.map(({ device }) => device)),
    };
  };
  const signingOf = (signingId: string): Data =>
    one(
      `SELECT s.*, f.name AS form, f.kind AS kind, f.body_text AS body, q.name AS service,
         v.about_text AS about, v.effects_text AS effects, v.care_text AS care, v.is_laser AS laser,
         e.name AS staff, p.certificate AS certificate
       FROM salon_signing s JOIN salon_form_template f ON f.id = s.form_id
       LEFT JOIN salon_service v ON v.id = s.service_id
       LEFT JOIN product_product q ON q.id = s.service_id
       LEFT JOIN employee_staff e ON e.id = s.staff_id
       LEFT JOIN salon_staff_profile p ON p.staff_id = s.staff_id AND p.deleted_at IS NULL
       WHERE s.id = ?`,
      signingId
    );
  outputs.register({
    code: "consent",
    fileName: (signingId) => {
      const row = signingOf(signingId);
      return {
        of: clientName(row["client_id"] as string),
        document: row["form"] as string,
      };
    },
    layouts: { A4: CONSENT },
    title: (signingId) => {
      const row = signingOf(signingId);
      return `${row["form"] as string} · ${clientName(row["client_id"] as string)}`;
    },
    frozen: () => true,
    live: (signingId) => {
      const { withdrawn_at: at } = signingOf(signingId);
      return at === null
        ? {}
        : { withdrawnOn: instantToZonedTime(new Date(at as string)).date };
    },
    data: (signingId, company) => {
      const row = signingOf(signingId);
      const kind = row["kind"] as FormKind;
      const response = row["dynamicform_response_id"] as string | null;
      const answers =
        response === null
          ? []
          : (({ revision, answers: given }) =>
              printAnswers(revision.fields, given))(keeper.read(response));
      const firm = firmOf(company);
      const visit = visitOf(
        row["appointment_id"] as string | null,
        row["service_id"] as string | null
      );
      return {
        company: { ...company, title: row["form"] },
        document: { title: row["form"] },
        isInfo: kind === "info_consent",
        isHealth: HEALTH_FORMS.includes(kind),
        isPhoto: kind === "photo_permission",
        isDisclosure: kind === "disclosure",
        firm: firm.name,
        address: firm.address,
        phone: firm.phone,
        client: clientName(row["client_id"] as string),
        signer: row["signer_name"],
        guardian: row["guardian_name"],
        signature: row["signature"],
        signedOn: row["signed_on"],
        withdrawnOn: null,
        staff: row["staff"],
        certificate: row["certificate"],
        service: row["service"],
        ...visit,
        isLaser: row["laser"] === 1,
        about: row["about"],
        effects: row["effects"],
        care: row["care"],
        body: row["body"],
        answers,
        outcome:
          row["outcome"] === "postponed" ? "Ertelendi" : "Uygulama yapılabilir",
        healthConsent: row["health_consent"] === 1,
        photoKeep: row["photo_keep"] === 1,
        photoPublish: row["photo_publish"] === 1,
        place: settings.read("documents.publishPlace"),
      };
    },
  });

  // --- The package -------------------------------------------------------------------------------
  const lineName = (line: { name: string }): string => line.name;
  /** The instalments with the charge and the tax inside each of them. */
  const planOf = (packageId: string) => {
    const row = packages.need(packageId);
    const financed = row.amount - row.down_payment;
    const charge = Math.max(0, row.amount - row.cash_price);
    const receipt = packages.receiptOf(packageId);
    const taxes =
      receipt === null
        ? 0
        : receipts
            .documentOf(receipts.need(receipt))
            .taxes.reduce((sum, tax) => sum + tax.amount, 0);
    let chargeLeft = charge;
    const agreed = packages.agreed(row);
    return agreed.map((line, index) => {
      const part =
        index === agreed.length - 1
          ? chargeLeft
          : Math.round((charge * line.amount) / financed);
      chargeLeft -= part;
      return {
        seq: index + 1,
        dueOn: line.dueDate,
        amount: line.amount,
        charge: part,
        vat: Math.round((taxes * line.amount) / row.amount),
        principal:
          line.amount - part - Math.round((taxes * line.amount) / row.amount),
      };
    });
  };
  outputs.register({
    code: "package-contract",
    fileName: (packageId) => {
      const { client_id: client, package_no: detail } =
        packages.need(packageId);
      return {
        of: clientName(client),
        document: "Hizmet paketi sözleşmesi",
        detail,
      };
    },
    layouts: { A4: PACKAGE_CONTRACT },
    title: (packageId) =>
      `Hizmet paketi sözleşmesi ${packages.need(packageId).package_no}`,
    frozen: () => true,
    data: (packageId, company) => {
      const row = packages.need(packageId);
      const firm = firmOf(company);
      const client = contractClient(world, row.client_id);
      const plan = planOf(packageId);
      const isInstalment = plan.length > 0;
      if (isInstalment)
        needAll([
          ["firma adresi", firm.address],
          ["firma telefonu", firm.phone],
          ["firma e-postası", firm.email],
          ["alıcının kimlik numarası", client.identity],
          ["alıcının adresi", client.address],
          ["alıcının telefonu", client.phone],
        ]);
      const lines = packages.linesOf(packageId);
      const services = lines.map(({ service }) => service);
      const { startsOn } = one(
        `SELECT MIN(substr(p.starts_local, 1, 10)) AS startsOn FROM salon_appointment_step p
         JOIN salon_appointment a ON a.id = p.appointment_id
         WHERE a.client_id = ? AND a.status IN ('planned', 'confirmed') AND a.deleted_at IS NULL
           AND p.deleted_at IS NULL AND p.starts_local >= ?
           AND p.service_id IN (SELECT value FROM json_each(?))`,
        row.client_id,
        row.sold_on,
        JSON.stringify(services)
      );
      const lateRate = settings.read("packages.lateRatePct") as number;
      const rate = yearlyRate(
        row.cash_price - row.down_payment,
        plan.map(({ amount }) => amount)
      );
      return {
        company,
        document: {
          title: "Hizmet paketi sözleşmesi",
          subtitle: `${row.package_no} · ${formatDay(row.sold_on)}`,
        },
        firm,
        client: {
          ...client,
          identity: isInstalment ? client.identity : "",
        },
        copies: COPIES,
        lines: lines.map((line) => ({
          name: lineName(line),
          sessions: line.sessions,
          unit: Math.round(line.amount / line.sessions),
          amount: line.amount,
        })),
        startsOn,
        expiresOn: one(
          "SELECT effective_expires_on AS day FROM salon_package_state WHERE package_id = ?",
          packageId
        )["day"],
        cashPrice: row.cash_price,
        downPayment: isInstalment ? row.down_payment : row.amount,
        charge: Math.max(0, row.amount - row.cash_price),
        hasCharge: row.amount > row.cash_price,
        yearlyRate: formatQuantity((rate * 100) as never, 2),
        amount: row.amount,
        isInstalment,
        plan,
        cancelHours: settings.read("calendar.cancelHours"),
        refundDays: settings.read("packages.refundDays"),
        // The late interest is at most 30 % over the contract's own rate; without a charge the
        // legal one alone is asked for.
        lateRate:
          rate === 0 || lateRate === 0
            ? null
            : formatQuantity(
                (Math.min(lateRate, Math.round(rate * 1.3)) * 100) as never,
                2
              ),
      };
    },
  });
  outputs.register({
    code: "sessions-left",
    fileName: (packageId) => ({
      of: clientName(packages.need(packageId).client_id),
      document: "Kalan seans",
      detail: clock.today(),
    }),
    layouts: SESSIONS_LEFT,
    title: (packageId) => `Kalan seans · ${packages.need(packageId).name}`,
    data: (packageId, company) => {
      const row = packages.need(packageId);
      const state = one(
        "SELECT frozen_until_on AS frozenUntil, effective_expires_on AS expiresOn FROM salon_package_state WHERE package_id = ?",
        packageId
      );
      const today = clock.today();
      const { nextOn } = one(
        `SELECT MIN(p.starts_local) AS nextOn FROM salon_appointment_step p
         JOIN salon_appointment a ON a.id = p.appointment_id
         WHERE a.client_id = ? AND a.status IN ('planned', 'confirmed') AND a.deleted_at IS NULL
           AND p.deleted_at IS NULL AND p.starts_local >= ?`,
        row.client_id,
        today
      );
      const receiptId = packages.receiptOf(packageId);
      // Only this package's own debt: the client's others are on the statement.
      const owed =
        receiptId === null ? 0 : receipts.debtOf(receipts.need(receiptId)).open;
      return {
        company,
        document: { title: "Kalan seans", subtitle: formatDay(today) },
        client: clientName(row.client_id),
        name: row.name,
        lines: packages.linesOf(packageId),
        expiresOn: state["expiresOn"],
        frozenUntil:
          state["frozenUntil"] !== null &&
          (state["frozenUntil"] as string) >= today
            ? state["frozenUntil"]
            : null,
        nextOn:
          typeof nextOn === "string"
            ? `${formatDay(nextOn.slice(0, 10))} ${nextOn.slice(11, 16)}`
            : null,
        owed,
      };
    },
  });

  // --- The card and the notes --------------------------------------------------------------------
  outputs.register({
    code: "color-card",
    fileName: (cardId, _params, printed) => {
      const card = cards.need(cardId);
      return {
        of: clientName(card.client_id),
        document: cards.template(card.template_id).name,
        detail: printed["on"] as string,
      };
    },
    layouts: { A5: COLOR_CARD },
    title: (cardId) => {
      const card = cards.need(cardId);
      return `${cards.template(card.template_id).name} · ${clientName(card.client_id)}`;
    },
    data: (cardId, company) => {
      const { client_id: client } = cards.need(cardId);
      const card = cards
        .recent({ client, limit: 1000 })
        .find(({ id }) => id === cardId) as Data;
      return {
        company,
        document: { title: card["name"], subtitle: card["region"] ?? "" },
        clientLabel: toUpperTr(world.program.term("client")),
        client: clientName(client),
        ...card,
        // What was left empty ("–") has no row.
        answers: (card["answers"] as { value: string }[]).filter(
          ({ value }) => value !== "–"
        ),
      };
    },
  });
  outputs.register({
    code: "info-note",
    title: (_id, _params, printed) =>
      `Bilgi notu · ${printed["client"] as string}`,
    fileName: (_id, _params, printed) => ({
      of: printed["client"] as string,
      document: "Bilgi notu",
      detail: printed["on"] as string | null,
    }),
    layouts: { A5: INFO_NOTE },
    data: (appointmentId, company) => {
      const row = one(
        `SELECT a.client_id AS client, a.walk_in_name AS name,
           (SELECT MIN(substr(p.starts_local, 1, 10)) FROM salon_appointment_step p
             WHERE p.appointment_id = a.id AND p.deleted_at IS NULL) AS day
         FROM salon_appointment a WHERE a.id = ?`,
        appointmentId
      );
      const services = db
        .prepare(
          `SELECT DISTINCT q.name AS name, v.care_text AS care FROM salon_appointment_step p
           JOIN salon_service v ON v.id = p.service_id JOIN product_product q ON q.id = v.id
           WHERE p.appointment_id = ? AND p.deleted_at IS NULL AND v.care_text <> ''`
        )
        .all(appointmentId);
      if (services.length === 0)
        throw salonError(
          "INVALID",
          "Bu randevunun hizmetlerinde bakım metni yok; Hizmetler › Bilgilendirme'den yazın."
        );
      return {
        company,
        document: { title: "Bilgi notu" },
        client:
          row["client"] === null
            ? row["name"]
            : clientName(row["client"] as string),
        on: row["day"],
        services,
        phone: company.phone ?? "",
      };
    },
  });

  // --- The day -----------------------------------------------------------------------------------
  outputs.register({
    code: "day-schedule",
    fileName: (day) => ({ document: "Günlük çizelge", detail: day }),
    layouts: { A4: DAY_SCHEDULE },
    title: (day) => `Günlük çizelge · ${formatDay(day)}`,
    data: (day, company, { by }) => {
      const byPlace = by === "resource";
      const rows = db
        .prepare(
          `SELECT ${byPlace ? "r.name" : "e.name"} AS who, p.starts_local AS starts,
             p.ends_local AS ends, COALESCE(c.name, a.walk_in_name) AS client,
             q.name AS service, p.attribute_code AS attribute, a.note AS note
           FROM salon_appointment_step p JOIN salon_appointment a ON a.id = p.appointment_id
           JOIN product_product q ON q.id = p.service_id
           LEFT JOIN salon_client s ON s.id = a.client_id
           LEFT JOIN party_contact c ON c.id = s.contact_id
           ${
             byPlace
               ? `JOIN scheduling_plan n ON n.owner_type = '${SALON_RECORD_TYPES.step}' AND n.owner_id = p.id
           JOIN scheduling_allocation h ON h.owner_type = '${SCHEDULING_RECORD_TYPES.plan}' AND h.owner_id = n.id
           JOIN scheduling_resource r ON r.id = h.resource_id AND r.kind IN (SELECT kind_code FROM salon_resource_profile)`
               : "JOIN employee_staff e ON e.id = p.staff_id"
           }
           WHERE p.starts_local >= ?1 AND p.starts_local < ?1 || 'U' AND p.deleted_at IS NULL
             AND a.deleted_at IS NULL AND a.status NOT IN ('cancelled', 'postponed', 'no_show')
           ORDER BY who, p.starts_local, p.id`
        )
        .all(day) as {
        who: string;
        starts: string;
        ends: string;
        client: string;
        service: string;
        attribute: string;
        note: string;
      }[];
      const groups = new Map<string, { cells: string[] }[]>();
      for (const row of rows) {
        const region = regionOf(row.attribute);
        const cells = [
          `${row.starts.slice(11)}–${row.ends.slice(11)}`,
          row.client,
          region === null ? row.service : `${row.service} (${region})`,
          row.note,
        ];
        groups.set(row.who, [...(groups.get(row.who) ?? []), { cells }]);
      }
      return {
        company,
        document: { title: "Günlük çizelge", subtitle: formatDay(day) },
        sections: (groups.size === 0
          ? [["Randevular", []] as const]
          : [...groups]
        ).map(([title, each]) => ({
          title,
          columns: ["Saat", world.program.term("client"), "Hizmet", "Not"],
          span: 4,
          rows: each,
        })),
      };
    },
  });
};

export { contractClient, COPIES, firmOf, needAll, registerCareOutputs };
