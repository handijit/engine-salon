import type { SettingsSectionId } from "@handijitcom/app-kit/react";

// A page's tabs: its states first, then its small lists, "rules" last.
type CalendarTab = "calendar" | "places" | "reasons" | "rules";
type TillTab = "pending" | "today" | "all" | "invoices";
type ClientsTab =
  | "clients"
  | "debtors"
  | "cards"
  | "forms"
  | "alert-kinds"
  | "source-channels"
  | "photo-angles"
  | "rules";
type FollowupsTab =
  "due" | "later" | "done" | "leads" | "objections" | "lost-reasons" | "rules";
type PackagesTab =
  | "packages"
  | "events"
  | "installments"
  | "frozen"
  | "finished"
  | "templates"
  | "event-kinds"
  | "rules";
type ProductsTab = "products" | "used" | "to-order" | "goods" | "count";
type StaffTab = "people" | "left" | "roles" | "skills" | "rules";
type ServicesTab = "services" | "sets" | "regions" | "groups" | "rules";
type PlacesTab = "places" | "skin-types";

/** Every screen of the program: one route per screen, a record's page carries its id. */
type Route =
  | { readonly view: "today" }
  | {
      readonly view: "calendar";
      readonly date?: string;
      /** Opens on the day it is, whatever day was looked at last. */
      readonly isToday?: true;
      readonly tab?: CalendarTab;
    }
  | { readonly view: "appointment"; readonly id: string }
  | {
      /** A form read, filled and signed by a client, asked for on their card. */
      readonly view: "sign";
      readonly form: string;
      readonly client: string;
      readonly service?: string;
    }
  | {
      /** The same, asked for by a visit. */
      readonly view: "visit-sign";
      readonly form: string;
      readonly client: string;
      readonly appointment: string;
      readonly service?: string;
    }
  | { readonly view: "till"; readonly tab?: TillTab }
  | {
      readonly view: "receipt";
      readonly id: string;
      /** Opened to be paid: the payment's window comes with it. */
      readonly isPaying?: boolean;
      /** The package just sold on it: its contract is shown over the payment, to be signed first. */
      readonly contractOf?: string;
    }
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
  | { readonly view: "followups"; readonly tab?: FollowupsTab }
  | { readonly view: "lead"; readonly id: string }
  | { readonly view: "packages"; readonly tab?: PackagesTab }
  | { readonly view: "package"; readonly id: string }
  | { readonly view: "package-sell"; readonly client?: string }
  | { readonly view: "event-file"; readonly id: string }
  | { readonly view: "products"; readonly tab?: ProductsTab }
  | { readonly view: "product"; readonly id: string }
  | { readonly view: "goods"; readonly id?: string }
  | { readonly view: "services"; readonly tab?: ServicesTab }
  | { readonly view: "places"; readonly tab?: PlacesTab }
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
  | { readonly view: "settings"; readonly section?: SettingsSectionId };

export type {
  CalendarTab,
  ClientsTab,
  FollowupsTab,
  PackagesTab,
  PlacesTab,
  ProductsTab,
  Route,
  ServicesTab,
  StaffTab,
  TillTab,
};
