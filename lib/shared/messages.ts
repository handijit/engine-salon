import { VAT_RATE_SETTING } from "@handijitcom/app-kit";
import type { JsonValue } from "@handijitcom/data";

/** A ready text of Ayarlar › Mesaj metinleri, in app-kit's `MessageTextDefinition` shape. */
type MessageText = {
  readonly kind: string;
  readonly label: string;
  readonly setting: string;
  readonly marks: readonly string[];
};

/** What a text about an appointment fills. */
const VISIT = ["tarih", "saat", "hizmet"];

/**
 * The program's ready texts (ORTAK section 13: the program sends nothing, the user presses Send
 * in WhatsApp). Every text also has {müşteri}, {firma} and {telefon}.
 */
const MESSAGE_TEXTS: readonly MessageText[] = Object.freeze([
  {
    kind: "appointment",
    label: "Randevu teyidi",
    setting: "messaging.text.appointment",
    marks: VISIT,
  },
  {
    kind: "appointmentReminder",
    label: "Randevu hatırlatması",
    setting: "messaging.text.appointmentReminder",
    marks: VISIT,
  },
  {
    kind: "preSession",
    label: "Seans öncesi bilgilendirme",
    setting: "messaging.text.preSession",
    marks: VISIT,
  },
  {
    kind: "sessionsLeft",
    label: "Kalan seans",
    setting: "messaging.text.sessionsLeft",
    marks: ["paket", "kalan", "tarih"],
  },
  {
    kind: "invite",
    label: "Randevu daveti",
    setting: "messaging.text.invite",
    marks: ["hizmet"],
  },
]);

/** Every setting's value until the user changes it. */
const SETTING_DEFAULTS: Readonly<Record<string, JsonValue>> = Object.freeze({
  // Ayarlar › Firma › KDV oranı: a salon's services and products are at the general rate.
  [VAT_RATE_SETTING]: 2_000,
  "billing.discountLimitPct": 1_000,
  "calendar.cancelHours": 24,
  "calendar.depositNoShowLimit": 2,
  // What is done before an event, and how many days before it.
  "leads.eventSteps": [
    { title: "Sözleşme ve kapora", days: 60 },
    { title: "Prova randevusu", days: 30 },
    { title: "Prova ve son ayrıntılar", days: 14 },
    { title: "Ekip ve saatlerin teyidi", days: 7 },
    { title: "Organizasyon günü", days: 0 },
  ],
  "documents.publishPlace": "",
  "packages.lateRatePct": 0,
  "packages.refundDays": 14,
  "messaging.text.appointment":
    "Merhaba {müşteri}, {tarih} günü saat {saat} için {hizmet} randevunuz oluşturuldu. {firma} {telefon}",
  "messaging.text.appointmentReminder":
    "Merhaba {müşteri}, {tarih} günü saat {saat} için {hizmet} randevunuzu hatırlatırız. Gelemeyecekseniz bize yazın. {firma} {telefon}",
  "messaging.text.preSession":
    "Merhaba {müşteri}, {tarih} günü saat {saat} seansınızdan önce bölgeyi tıraşlayın, krem sürmeyin ve güneşlenmeyin. {firma} {telefon}",
  "messaging.text.sessionsLeft":
    "Merhaba {müşteri}, {paket} paketinizde {kalan} seansınız kaldı. Son kullanım: {tarih}. {firma} {telefon}",
  "messaging.text.invite":
    "Merhaba {müşteri}, {hizmet} için sizi yeniden bekliyoruz. Uygun gününüzü yazarsanız yer ayıralım. {firma} {telefon}",
});

export type { MessageText };
/** The kinds of business the file was set up as (`shell.setup`). */
const SETUP_SETTING = "shell.setup";

export { MESSAGE_TEXTS, SETTING_DEFAULTS, SETUP_SETTING };
