import type { LICENSE_SECTION } from "@handijitcom/app-kit/program-react";

/** Ayarlar's sections. */
type SettingsSection =
  | "company"
  | "hours"
  | "places"
  | "skills"
  | "services"
  | "sets"
  | "regions"
  | "intervals"
  | "packages"
  | "commission"
  | "cards"
  | "followups"
  | "events"
  | "lists"
  | "till"
  | "messages"
  | "import"
  | "sample"
  | "backup"
  | typeof LICENSE_SECTION;

type TillTab = "pending" | "today" | "invoices";
type ClientsTab = "clients" | "debtors";
type PackagesTab =
  "packages" | "events" | "installments" | "frozen" | "finished";
type ProductsTab = "products" | "used" | "to-order" | "goods" | "count";
type StaffTab = "people" | "left";

/** Every screen of the program: one route per screen, a record's page carries its id. */
type Route =
  | { readonly view: "today" }
  | { readonly view: "calendar"; readonly date?: string }
  | { readonly view: "appointment"; readonly id: string }
  | {
      /** A form read, filled and signed by a client. */
      readonly view: "sign";
      readonly form: string;
      readonly client: string;
      readonly appointment?: string;
      readonly service?: string;
    }
  | { readonly view: "till"; readonly tab?: TillTab }
  | { readonly view: "receipt"; readonly id: string }
  | { readonly view: "invoice"; readonly id: string }
  | { readonly view: "day-end" }
  | { readonly view: "day-ends" }
  | { readonly view: "clients"; readonly tab?: ClientsTab }
  | {
      readonly view: "client";
      readonly id: string;
      /** The page's tab (`summary`, `visits`, `account`, or a later module's). */
      readonly tab?: string;
    }
  | {
      readonly view: "followups";
      /** A kind of the calls, `all`, or `leads`. */
      readonly tab?: string;
    }
  | { readonly view: "lead"; readonly id: string }
  | { readonly view: "packages"; readonly tab?: PackagesTab }
  | { readonly view: "package"; readonly id: string }
  | { readonly view: "package-sell"; readonly client?: string }
  | { readonly view: "event-file"; readonly id: string }
  | { readonly view: "products"; readonly tab?: ProductsTab }
  | { readonly view: "product"; readonly id: string }
  | { readonly view: "goods"; readonly id?: string }
  | { readonly view: "staff"; readonly tab?: StaffTab }
  | { readonly view: "commission"; readonly month?: string }
  | { readonly view: "commission-periods" }
  | {
      readonly view: "employee";
      readonly id: string;
      readonly tab?: string;
    }
  | { readonly view: "reports" }
  | { readonly view: "report"; readonly id: string }
  | { readonly view: "import" }
  | { readonly view: "settings"; readonly section?: SettingsSection };

export type {
  ClientsTab,
  PackagesTab,
  ProductsTab,
  Route,
  SettingsSection,
  StaffTab,
  TillTab,
};
