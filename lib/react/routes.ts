import type { LICENSE_SECTION } from "@handijitcom/app-kit/program-react";

/** Ayarlar's sections. */
type SettingsSection =
  | "company"
  | "places"
  | "skills"
  | "services"
  | "sets"
  | "regions"
  | "intervals"
  | "packages"
  | "lists"
  | "till"
  | "messages"
  | "import"
  | "sample"
  | "backup"
  | typeof LICENSE_SECTION;

type TillTab = "pending" | "today" | "invoices";
type ClientsTab = "clients" | "debtors";

/** Every screen of the program: one route per screen, a record's page carries its id. */
type Route =
  | { readonly view: "today" }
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
  | { readonly view: "products" }
  | { readonly view: "staff" }
  | { readonly view: "employee"; readonly id: string }
  | { readonly view: "reports" }
  | { readonly view: "report"; readonly id: string }
  | { readonly view: "import" }
  | { readonly view: "settings"; readonly section?: SettingsSection };

export type { ClientsTab, Route, SettingsSection, TillTab };
