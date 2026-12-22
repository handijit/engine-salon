/** Each output's name, on screen and as a file, by the code a page asks for it with. */
const OUTPUT_NAMES: Readonly<Record<string, string>> = Object.freeze({
  receipt: "Fiş",
  payment: "Makbuz",
  invoice: "Fatura",
  "account-statement": "Hesap dökümü",
  "cash-close": "Gün sonu tutanağı",
  consent: "Onay formu",
  "package-contract": "Hizmet paketi sözleşmesi",
  "event-contract": "Organizasyon sözleşmesi",
  "sessions-left": "Kalan seans fişi",
  "color-card": "Uygulama kaydı",
  "event-plan": "Organizasyon planı",
  "day-schedule": "Günlük çizelge",
  "staff-statement": "Personel hesap dökümü",
  "commission-statement": "Prim dökümü",
  "call-list": "Arama listesi",
  "info-note": "Bilgi notu",
  "shelf-label": "Raf etiketi",
});

export { OUTPUT_NAMES };
