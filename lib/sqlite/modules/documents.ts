import { createStore } from "@handijitcom/data/sqlite";
import { addDays } from "@handijitcom/date";
import {
  FORM,
  HEALTH_FORMS,
  salonError,
  SERVICE,
} from "@handijitcom/engine-salon";
import type { FormFieldRow, FormKind } from "@handijitcom/engine-salon";
import { operation, operationTable } from "@handijitcom/engine-kit/sqlite";
import type { OperationTable } from "@handijitcom/engine-kit/sqlite";
import { z } from "zod";
import { needClient } from "../client-row";

import type { FormKeeper } from "../form-keeper";
import { id } from "../input";
import { freeName, named } from "../names";
import { SALON_TABLE } from "../schema";
import { replaceChildren, tableRecord } from "@handijitcom/engine-kit/sqlite";
import type { SalonWorld } from "../world";

/** A signature's picture, as the signature field gives it. */
const SIGNATURE = z
  .string()
  .regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/u, "İmza okunamadı.")
  .max(700_000);
/** Whom a guardian signs for. */
const ADULT_YEARS = 18;

type Wanted = {
  readonly form: string;
  readonly name: string;
  readonly kind: FormKind;
  readonly service: string;
  readonly serviceName: string;
  readonly scope: "first_session" | "every_session" | "renew_days";
  readonly renewDays: number | null;
  readonly isRequired: 0 | 1;
};

/** `documents`: the forms, what an appointment still needs signed, and the signing. */
const documentsModule = (
  world: SalonWorld,
  keeper: FormKeeper
): OperationTable => {
  const { bridge, clock, data, hooks, operations, outputs } = world;
  const { db } = data;
  const signings = createStore(data, SALON_TABLE.signing);
  const isSigned = (formId: string): boolean =>
    db
      .prepare(
        "SELECT 1 FROM salon_signing WHERE form_id = ? AND deleted_at IS NULL"
      )
      .get(formId) !== undefined;

  const forms = bridge(
    FORM,
    tableRecord(data, {
      table: SALON_TABLE.form_template,
      select: `t.name AS name, t.kind AS kind, NULLIF(t.body_text, '') AS body,
        t.revision_no AS revision, t.dynamicform_template_id AS template`,
      filters: { kind: "t.kind" },
      read: (row) => ({
        fields:
          row["template"] === null
            ? []
            : keeper.rowsOf(row["template"] as string),
        services: (
          db
            .prepare(
              `SELECT f.service_id AS service, f.scope AS scope, f.renew_days AS renew_days,
               f.required AS required FROM salon_service_form f
             WHERE f.form_id = ? AND f.deleted_at IS NULL ORDER BY f.created_at, f.id`
            )
            .all(row.id) as Record<string, unknown>[]
        ).map((service) => ({
          ...service,
          required: service["required"] === 1,
        })),
      }),
      write: ({ value, previous }) => {
        if (
          previous !== null &&
          previous["kind"] !== value("kind") &&
          isSigned(previous.id)
        )
          throw salonError(
            "WRONG_STATUS",
            "İmzalanmış formun türü değişmez; yeni bir form ekleyin.",
            "kind"
          );
        const rows = (value("fields") ?? []) as readonly FormFieldRow[];
        const name = value("name") as string;
        freeName(data, "salon_form_template", name, previous);
        const stored = (previous?.["template"] ?? null) as string | null;
        const kept =
          rows.length === 0
            ? { id: null, isChanged: stored !== null }
            : keeper.keep(stored, name, "form", rows);
        const body = (value("body") ?? "") as string;
        const isNew =
          kept.isChanged || body !== ((previous?.["body"] ?? "") as string);
        return {
          ...named(name),
          kind: value("kind"),
          body_text: body,
          dynamicform_template_id: kept.id,
          revision_no:
            previous === null
              ? 1
              : (previous["revision"] as number) + (isNew ? 1 : 0),
        };
      },
      saved: (formId, { value }) => {
        replaceChildren(
          data,
          SALON_TABLE.service_form,
          { form_id: formId },
          ["service_id"],
          ((value("services") ?? []) as readonly Record<string, unknown>[]).map(
            ({ service, scope, renew_days, required }) => ({
              service_id: service,
              scope,
              renew_days: scope === "renew_days" ? renew_days : null,
              required,
            })
          )
        );
      },
      // What a removed client signed still opens with the form's own words.
      canRemove: ({ id: formId }) => {
        if (
          db
            .prepare(
              `SELECT 1 FROM salon_signing g JOIN salon_client s ON s.id = g.client_id AND s.deleted_at IS NULL
               WHERE g.form_id = ? AND g.deleted_at IS NULL`
            )
            .get(formId) !== undefined
        )
          throw salonError(
            "WRONG_STATUS",
            "İmzalanmış form silinmez; hizmetlerini çıkarırsanız bir daha istenmez."
          );
      },
    })
  );

  const appointmentOf = (appointmentId: string) => {
    const row = db
      .prepare(
        `SELECT a.client_id AS client, a.id AS id FROM salon_appointment a
         WHERE a.id = ? AND a.deleted_at IS NULL`
      )
      .get(appointmentId) as { client: string | null; id: string } | undefined;
    if (row === undefined)
      throw salonError("NOT_FOUND", "Randevu bulunamadı.", "appointment");
    return row;
  };

  /** The forms an appointment's services ask for, each with the signature that answers it. */
  const requiredFor = (appointmentId: string) => {
    const { client } = appointmentOf(appointmentId);
    const today = clock.today();
    const wanted = db
      .prepare(
        `SELECT DISTINCT f.id AS form, f.name AS name, f.kind AS kind,
           v.id AS service, q.name AS serviceName, w.scope AS scope,
           w.renew_days AS renewDays, w.required AS isRequired
         FROM salon_appointment_step p
         JOIN salon_service_form w ON w.service_id = p.service_id AND w.deleted_at IS NULL
         JOIN salon_form_template f ON f.id = w.form_id AND f.deleted_at IS NULL
         JOIN salon_service v ON v.id = p.service_id
         JOIN product_product q ON q.id = v.id
         WHERE p.appointment_id = ? AND p.deleted_at IS NULL
         ORDER BY f.name_sort, q.name_sort`
      )
      .all(appointmentId) as Wanted[];
    // An information form tells of one service; any other form is one for them all.
    const seen = new Set<string>();
    return wanted
      .filter(({ form, kind, service }) => {
        const key = kind === "info_consent" ? `${form} ${service}` : form;
        return !seen.has(key) && seen.add(key);
      })
      .map((want) => {
        const signing =
          client === null
            ? undefined
            : signings
                .list({
                  where:
                    "client_id = ? AND form_id = ? AND status = 'signed' AND COALESCE(outcome, '') <> 'postponed'",
                  params: [client, want.form],
                  orderBy: "signed_at DESC",
                })
                .find(
                  (row) =>
                    (want.kind !== "info_consent" ||
                      row["service_id"] === want.service) &&
                    (want.scope !== "every_session" ||
                      row["appointment_id"] === appointmentId) &&
                    (want.scope !== "renew_days" ||
                      addDays(
                        row["signed_on"] as string,
                        want.renewDays as number
                      ) >= today)
                );
        return {
          form: want.form,
          name: want.name,
          kind: want.kind,
          service: want.service,
          serviceName: want.serviceName,
          isRequired: want.isRequired === 1,
          signing: (signing?.["id"] ?? null) as string | null,
        };
      });
  };
  const missing = (appointmentId: string) =>
    requiredFor(appointmentId).filter(
      ({ isRequired, signing }) => isRequired && signing === null
    );
  hooks.startGuards.push((appointmentId) =>
    missing(appointmentId).map(({ form, name }) => ({
      kind: "form",
      id: form,
      text: `İmzalanmamış form: ${name}`,
    }))
  );
  hooks.badges.push((appointmentId) => {
    const forms = missing(appointmentId);
    return forms.length === 0
      ? []
      : [
          {
            kind: "form",
            text:
              forms.length === 1
                ? "Form imzalanmadı"
                : `${String(forms.length)} form imzalanmadı`,
            tone: "warning" as const,
          },
        ];
  });

  const formOf = (formId: string) => {
    const row = world.record(FORM.id).get(formId);
    if (row === null) throw salonError("NOT_FOUND", "Form bulunamadı.", "form");
    return row as unknown as {
      readonly id: string;
      readonly kind: FormKind;
      readonly name: string;
      readonly template: string | null;
      readonly revision: number;
      readonly body: string | null;
    };
  };

  return {
    ...forms,
    ...operationTable(operations, "documents", {
      "documents.form.fields": operation({
        input: z.object({ form: id }),
        run: ({ form }) => {
          const { kind, name, template, body } = formOf(form);
          return {
            id: form,
            name,
            kind,
            body,
            isHealth: HEALTH_FORMS.includes(kind),
            fields: template === null ? [] : keeper.fieldsOf(template),
          };
        },
      }),
      "documents.required": operation({
        input: z.object({ appointment: id }),
        run: ({ appointment }) => requiredFor(appointment),
      }),
      "documents.sign": operation({
        input: z.object({
          form: id,
          client: id,
          appointment: id.nullable().default(null),
          service: id.nullable().default(null),
          staff: id.nullable().default(null),
          answers: z.record(z.string(), z.unknown()).default({}),
          healthConsent: z.boolean().default(false),
          outcome: z.enum(["suitable", "postponed"]).nullable().default(null),
          photoKeep: z.boolean().default(false),
          photoPublish: z.boolean().default(false),
          signerName: z.string().trim().min(1, "Adını yazın.").max(120),
          guardianName: z.string().trim().max(120).default(""),
          /** Without a picture it is signed on the printed paper. */
          signature: SIGNATURE.nullable().default(null),
        }),
        write: true,
        run: (input) => {
          const form = formOf(input.form);
          const client = needClient(world, input.client);
          if (
            input.appointment !== null &&
            appointmentOf(input.appointment).client !== input.client
          )
            throw salonError(
              "INVALID",
              "Bu randevu başka birinin.",
              "appointment"
            );
          const born = client["birth_date"] as string | null;
          if (
            born !== null &&
            input.guardianName === "" &&
            clock.today() <
              `${String(Number(born.slice(0, 4)) + ADULT_YEARS)}${born.slice(4)}`
          )
            throw salonError(
              "INVALID",
              "Bu kişi 18 yaşından küçük; veli ya da vasinin adını yazın.",
              "guardianName"
            );
          if (form.kind === "info_consent") {
            if (input.service === null)
              throw salonError("INVALID", "Hizmeti seçin.", "service");
            const service = world.record(SERVICE.id).get(input.service);
            if (service === null)
              throw salonError("NOT_FOUND", "Hizmet bulunamadı.", "service");
            // The form tells the client these; without them it says nothing.
            const empty = [
              ["about", "nasıl yapıldığı"],
              ["effects", "görülebilecek etkiler"],
              ["care", "bakım önerileri"],
            ].filter(([field]) => service[field as string] === null);
            if (empty.length > 0)
              throw salonError(
                "INVALID",
                `“${service["name"] as string}” hizmetinin bilgilendirme metni eksik: ${empty.map(([, text]) => text).join(", ")}. Hizmetler › Bilgilendirme'den yazın.`,
                "service"
              );
          }
          const isHealth = HEALTH_FORMS.includes(form.kind);
          if (isHealth && input.outcome === null)
            throw salonError("INVALID", "Sonucu seçin.", "outcome");
          if (form.kind === "photo_permission" && input.photoPublish) {
            const place = world.settings.read("documents.publishPlace");
            if (place === "")
              throw salonError(
                "INVALID",
                `Fotoğrafların nerede yayımlanacağını ${world.program.term("client.plural")} › Kurallar'da yazın.`,
                "photoPublish"
              );
          }
          // Health answers are kept only when the client allowed it (KVKK art. 6).
          const isKept =
            form.template !== null && (!isHealth || input.healthConsent);
          const signing = signings.insert({
            client_id: input.client,
            form_id: form.id,
            form_revision_no: form.revision,
            status: "signed",
            appointment_id: input.appointment,
            service_id: input.service,
            staff_id: input.staff,
            dynamicform_response_id: isKept
              ? keeper.answer({
                  template: form.template as string,
                  response: null,
                  client: input.client,
                  values: input.answers,
                })
              : null,
            health_consent: isHealth && input.healthConsent,
            outcome: isHealth ? input.outcome : null,
            photo_keep: input.photoKeep || input.photoPublish,
            photo_publish: input.photoPublish,
            signed_on: clock.today(),
            signed_at: clock.now(),
            signer_name: input.signerName,
            guardian_name: input.guardianName,
            signature: input.signature ?? "",
          })["id"] as string;
          // The document is what was signed: it is kept as it reads now (ORTAK section 15).
          outputs.render({ output: "consent", record: signing });
          return { id: signing };
        },
      }),
      "documents.withdraw": operation({
        input: z.object({ signing: id }),
        write: true,
        run: ({ signing }) => {
          const row = signings.require(signing);
          if (row["status"] !== "signed")
            throw salonError("WRONG_STATUS", "Bu onay zaten geri alınmış.");
          signings.update(signing, row["version"] as number, {
            status: "withdrawn",
            withdrawn_at: clock.now(),
          });
        },
      }),
      "documents.ofClient": operation({
        input: z.object({ client: id }),
        run: ({ client }) =>
          (
            db
              .prepare(
                `SELECT s.id AS id, f.name AS name, f.kind AS kind, f.id AS form, s.status AS status,
                 s.signed_at AS signedAt, s.withdrawn_at AS withdrawnAt, s.signer_name AS signer,
                 s.outcome AS outcome, s.photo_keep AS photoKeep, s.photo_publish AS photoPublish,
                 s.signature = '' AS isOnPaper, q.name AS service
               FROM salon_signing s JOIN salon_form_template f ON f.id = s.form_id
               LEFT JOIN product_product q ON q.id = s.service_id
               WHERE s.client_id = ? AND s.deleted_at IS NULL
               ORDER BY s.signed_at DESC, s.id`
              )
              .all(client) as Record<string, unknown>[]
          ).map((row) => ({
            ...row,
            isOnPaper: row["isOnPaper"] === 1,
            photoKeep: row["photoKeep"] === 1,
            photoPublish: row["photoPublish"] === 1,
          })),
      }),
    }),
  };
};

export { documentsModule };
