/** Why somebody is called again (engine document section 7.3), in the words of ux section 5. */
const FOLLOWUP_KINDS = Object.freeze([
  {
    id: "rhythm_late",
    label: "Ritmi uzayan",
    rule: "Her zamanki aralığı yüzde kaç aşınca",
    value: 50,
  },
  {
    id: "lapsed",
    label: "Ara veren",
    rule: "Son gelişinden kaç gün sonra",
    value: 30,
  },
  {
    id: "interval_due",
    label: "Aralığı dolan",
    rule: "Seans günü geçince kaç gün daha beklensin",
    value: 14,
  },
  {
    id: "postponement_ended",
    label: "Ertelemesi biten",
    rule: "Dönüş gününden kaç gün önce",
    value: 0,
  },
  {
    id: "package_ending",
    label: "Paketi biten",
    rule: "Kaç seans kalınca",
    value: 2,
  },
  {
    id: "touch_up",
    label: "Rötuş zamanı gelen",
    rule: "Son seanstan kaç gün sonra",
    value: 180,
  },
  {
    id: "product_renewal",
    label: "Ürünü biten",
    rule: "Ürün bitmeden kaç gün önce",
    value: 7,
  },
  {
    id: "decision_pending",
    label: "Karar bekleyen",
    rule: "Dönüş günü yazılmamışsa görüşmeden kaç gün sonra",
    value: 3,
  },
  {
    id: "gap_offer",
    label: "Boşalan saat",
    rule: "Beklenen gününe en çok kaç gün kala ya da geçe",
    value: 14,
  },
] as const);
type FollowupKind = (typeof FOLLOWUP_KINDS)[number]["id"];

/** One that a person wrote by hand, for a reason of their own. */
const MANUAL_FOLLOWUP = Object.freeze({ id: "manual", label: "Elle eklenen" });

/** What a follow-up is at (ux section 3). */
const FOLLOWUP_STATUSES = Object.freeze({
  open: "Aranacak",
  contacted: "Arandı",
  retry: "Tekrar ara",
  booked: "Randevu verildi",
  dismissed: "Vazgeçti",
  closed: "Kapandı",
} as const);
type FollowupStatusId = keyof typeof FOLLOWUP_STATUSES;

const followupKindLabel = (kind: string): string =>
  FOLLOWUP_KINDS.find(({ id }) => id === kind)?.label ?? MANUAL_FOLLOWUP.label;

export type { FollowupKind, FollowupStatusId };
export {
  FOLLOWUP_KINDS,
  FOLLOWUP_STATUSES,
  followupKindLabel,
  MANUAL_FOLLOWUP,
};
