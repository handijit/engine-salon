import { describe, expect, it } from "vitest";

import { openSalon } from "../support/salon";
import type { Row, Salon, Values } from "../support/salon";

const SIGNATURE = "data:image/png;base64,iVBORw0KGgo=";
const TEXTS = {
  about: "Cihazla atış yapılır.",
  effects: "Kızarıklık olabilir.",
  care: "Güneşten korunun.",
};
const form = (salon: Salon, values: Values): Row =>
  salon.add("documents.form", { kind: "info_consent", ...values });
const book = (salon: Salon, client: Row, service: Row, more: Values = {}) =>
  salon.call<{ id: string }>("calendar.appointment.book", {
    client: client.id,
    items: [{ service: service.id }],
    startsAt: "2026-12-22T13:00",
    ...more,
  }).id;
const step = (salon: Salon, appointment: string, transition: string) =>
  salon.call("calendar.appointment.transition", { appointment, transition });

describe("forms (S09)", () => {
  it("completes a visit with its receipt in one press, or does neither", () => {
    const salon = openSalon();
    const derya = salon.client("Derya Kaya");
    salon.employee("Seda");
    const laser = salon.service("Lazer kol", 900, TEXTS);
    form(salon, {
      name: "Lazer onayı",
      services: [{ service: laser.id, scope: "first_session", required: true }],
    });
    const id = book(salon, derya, laser);
    const visit = () =>
      salon.call<{
        appointment: Row;
        steps: Row[];
        receipt: string | null;
        overrideReason: string | null;
      }>("calendar.appointment.detail", { appointment: id });
    const open = (more: Values = {}) => ({ appointment: id, ...more });
    expect(salon.refusal("billing.receipt.open", open())).toBe("WRONG_STATUS");
    step(salon, id, "arrive");
    expect(salon.refusal("billing.receipt.open", open())).toBe("BLOCKED");
    expect(visit()).toMatchObject({
      appointment: { status: "arrived" },
      receipt: null,
    });
    const { id: receipt } = salon.call<{ id: string }>(
      "billing.receipt.open",
      open({ override: "Kâğıtta imzaladı" })
    );
    expect(visit()).toMatchObject({
      appointment: { status: "completed" },
      receipt,
      overrideReason: "Kâğıtta imzaladı",
      // Nobody timed it: the payment's moment is not the work's.
      steps: [{ status: "done", startedAt: null }],
    });
    salon.pay(receipt, 900);
    expect(visit().appointment["status"]).toBe("invoiced");
  });

  it("keep an appointment from starting until they are signed", () => {
    const salon = openSalon();
    const derya = salon.client("Derya Kaya");
    salon.employee("Seda");
    const laser = salon.service("Lazer kol", 900, { ...TEXTS, is_laser: true });
    const consent = form(salon, {
      name: "Lazer onayı",
      services: [{ service: laser.id, scope: "first_session", required: true }],
    });
    const health = form(salon, {
      name: "Ön değerlendirme",
      kind: "pre_assessment",
      fields: [
        { label: "Hamile misiniz?", kind: "yes_no", required: true },
        { label: "İlaç", kind: "text", required: false },
      ],
      services: [
        {
          service: laser.id,
          scope: "renew_days",
          renew_days: 180,
          required: true,
        },
      ],
    });
    const id = book(salon, derya, laser);
    expect(
      salon.refusal("calendar.appointment.transition", {
        appointment: id,
        transition: "start",
      })
    ).toBe("BLOCKED");
    const required = () =>
      salon.call<Row[]>("documents.required", { appointment: id });
    expect(required()).toMatchObject([
      { form: consent.id, isRequired: true, signing: null },
      { form: health.id, isRequired: true, signing: null },
    ]);
    const sign = {
      form: consent.id,
      client: derya.id,
      appointment: id,
      service: laser.id,
      signerName: "Derya Kaya",
      signature: SIGNATURE,
    };
    const { id: signed } = salon.call<{ id: string }>("documents.sign", sign);
    const { fields, isHealth } = salon.call<{
      fields: { code: string }[];
      isHealth: boolean;
    }>("documents.form.fields", { form: health.id });
    expect(isHealth).toBe(true);
    const healthSign = {
      ...sign,
      form: health.id,
      service: null,
      healthConsent: true,
      outcome: "suitable",
      answers: { [fields[0]!.code]: false },
    };
    // Without a consent of its own the answers are not kept; the outcome is.
    expect(
      salon.refusal("documents.sign", { ...healthSign, outcome: null })
    ).toBe("INVALID");
    salon.call("documents.sign", {
      ...healthSign,
      healthConsent: false,
      outcome: "postponed",
    });
    expect(required()[1]).toMatchObject({ signing: null });
    expect(() =>
      salon.call("documents.sign", { ...healthSign, answers: {} })
    ).toThrow();
    salon.call("documents.sign", healthSign);
    step(salon, id, "start");
    step(salon, id, "complete");

    // The second session asks for nothing until the days are over.
    salon.days(30);
    const second = book(salon, derya, laser, {
      startsAt: "2027-01-21T13:00",
    });
    expect(
      salon
        .call<Row[]>("documents.required", { appointment: second })
        .every((row) => row["signing"] !== null)
    ).toBe(true);
    expect(
      salon.call<Row[]>("documents.ofClient", { client: derya.id })
    ).toHaveLength(3);
    // What was signed stays as it was signed.
    const text = salon.text(salon.print("consent", signed).html);
    expect(text).toContain("Cihazla atış yapılır.");
    salon.change("catalog.service", salon.get("catalog.service", laser.id), {
      about: "Başka metin.",
    });
    expect(salon.text(salon.print("consent", signed).html)).toBe(text);
    expect(
      salon.refusal("documents.form:remove", {
        id: consent.id,
        version: consent.version,
      })
    ).toBe("WRONG_STATUS");
    expect(
      salon.refusal("documents.form:save", {
        id: consent.id,
        version: consent.version,
        kind: "other",
        body: "x",
      })
    ).toBe("WRONG_STATUS");

    salon.call("documents.withdraw", { signing: signed });
    expect(salon.refusal("documents.withdraw", { signing: signed })).toBe(
      "WRONG_STATUS"
    );
    expect(
      salon.call<Row[]>("documents.required", { appointment: second })[0]
    ).toMatchObject({ signing: null });
  });

  it("ask a guardian for a child, a service for its texts and a photo for its place", () => {
    const salon = openSalon();
    const child = salon.client("Ece Kaya", { birth_date: "2012-05-01" });
    const care = salon.service("Cilt bakımı", 900);
    const consent = form(salon, { name: "Onay" });
    const photo = form(salon, { name: "Fotoğraf", kind: "photo_permission" });
    const base = { client: child.id, signerName: "Ece Kaya" };
    const refused = (values: Values) => salon.refusal("documents.sign", values);
    expect(refused({ ...base, form: consent.id })).toBe("INVALID");
    const guarded = { ...base, guardianName: "Can Kaya" };
    expect(refused({ ...guarded, form: consent.id })).toBe("INVALID");
    expect(refused({ ...guarded, form: consent.id, service: "yok" })).toBe(
      "NOT_FOUND"
    );
    expect(refused({ ...guarded, form: consent.id, service: care.id })).toBe(
      "INVALID"
    );
    expect(refused({ ...guarded, form: "yok" })).toBe("NOT_FOUND");
    expect(refused({ ...guarded, form: photo.id, client: "yok" })).toBe(
      "NOT_FOUND"
    );
    expect(refused({ ...guarded, form: photo.id, photoPublish: true })).toBe(
      "INVALID"
    );
    salon.call("core.settings.save", {
      key: "documents.publishPlace",
      value: "Instagram @salon",
    });
    salon.call("documents.sign", {
      ...guarded,
      form: photo.id,
      photoPublish: true,
    });
    expect(
      salon.call("documents.ofClient", { client: child.id })
    ).toMatchObject([{ photoKeep: true, photoPublish: true, isOnPaper: true }]);
    const veli = salon.client("Veli Can");
    salon.employee("Seda");
    const visit = book(salon, veli, care);
    expect(refused({ ...guarded, form: photo.id, appointment: visit })).toBe(
      "INVALID"
    );
    expect(refused({ ...guarded, form: photo.id, appointment: "yok" })).toBe(
      "NOT_FOUND"
    );
  });

  it("are written and changed as rows; a changed form is a new revision", () => {
    const salon = openSalon();
    const every = salon.service("Peeling", 500, TEXTS);
    const fields = [
      { label: "Soru", kind: "yes_no", required: false },
      { label: "Soru", kind: "text", required: false },
      { label: "123", kind: "number", detail: "ml", required: false },
      { label: "Sayı", kind: "number", required: false },
      { label: "Seçim", kind: "choice", detail: "Az; Çok", required: false },
      {
        label: "Tablo",
        kind: "table",
        detail: "Ton; Gram (gr)",
        required: false,
      },
    ];
    const row = form(salon, {
      name: "Sorular",
      kind: "other",
      body: "Metin",
      fields,
      services: [
        { service: every.id, scope: "every_session", required: false },
      ],
    });
    expect(row).toMatchObject({ revision: 1 });
    expect((row["fields"] as Row[]).map((each) => each["detail"])).toEqual([
      null,
      null,
      "ml",
      null,
      "Az; Çok",
      "Ton; Gram (gr)",
    ]);
    const same = salon.change("documents.form", row, { name: "Sorular" });
    expect(same).toMatchObject({ revision: 1 });
    const renamed = salon.change("documents.form", same, { name: "Anket" });
    expect(renamed).toMatchObject({ revision: 1 });
    const changed = salon.change("documents.form", renamed, {
      fields: fields.slice(0, 1),
    });
    expect(changed).toMatchObject({ revision: 2 });
    const none = salon.change("documents.form", changed, { fields: [] });
    expect(none).toMatchObject({ revision: 3, fields: [] });
    expect(
      salon.call<Row>("documents.form.fields", { form: row.id })["fields"]
    ).toEqual([]);
    const bad = (values: Values) =>
      salon.refusal("documents.form:save", {
        name: "Kötü",
        kind: "other",
        body: "x",
        ...values,
      });
    expect(
      bad({ fields: [{ label: "A", kind: "choice", detail: "Tek" }] })
    ).toBe("INVALID");
    expect(bad({ fields: [{ label: "A", kind: "table" }] })).toBe("INVALID");
    expect(bad({ body: null })).toBe("INVALID");
    expect(
      bad({ services: [{ service: every.id, scope: "renew_days" }] })
    ).toBe("INVALID");
    expect(bad({ name: "Anket" })).toBe("CONFLICT");

    const veli = salon.client("Veli Can");
    salon.employee("Seda");
    const id = book(salon, veli, every);
    step(salon, id, "start");
    expect(salon.call("documents.required", { appointment: id })).toMatchObject(
      [{ isRequired: false, signing: null }]
    );
    salon.call("documents.sign", {
      form: row.id,
      client: veli.id,
      appointment: id,
      signerName: "Veli Can",
    });
    expect(salon.call("documents.required", { appointment: id })).toMatchObject(
      [{ signing: expect.any(String) }]
    );
    const spare = form(salon, { name: "Boş", kind: "disclosure" });
    salon.call("documents.form:remove", {
      id: spare.id,
      version: spare.version,
    });
  });
});
