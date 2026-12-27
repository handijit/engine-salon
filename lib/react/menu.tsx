import type { MenuItemId } from "@handijitcom/engine-salon";
import type { ReactNode } from "react";
import {
  BarChart,
  Box2Heart,
  BoxSeam,
  Calendar3,
  CashStack,
  DoorOpen,
  Gear,
  House,
  People,
  PersonBadge,
  Scissors,
  TelephoneOutbound,
} from "react-bootstrap-icons";

import type { Route } from "./routes";

type MenuItem = {
  readonly label: string;
  /** The engine's word it is called by, where a sector may say it its own way. */
  readonly term?: string;
  readonly route: Route;
  /** The other screens the item is current on (a record's page under its list). */
  readonly matches?: readonly Route["view"][];
  readonly icon: ReactNode;
};

/** Every item of the sidebar; the program's menu names those it has, in its order. */
const MENU: Readonly<Record<MenuItemId, MenuItem>> = {
  today: { label: "Bugün", route: { view: "today" }, icon: <House /> },
  calendar: {
    label: "Takvim",
    route: { view: "calendar" },
    matches: ["appointment", "visit-sign"],
    icon: <Calendar3 />,
  },
  till: {
    label: "Kasa",
    route: { view: "till" },
    matches: ["receipt", "invoice", "day-end", "day-ends"],
    icon: <CashStack />,
  },
  clients: {
    label: "Müşteriler",
    term: "client.plural",
    route: { view: "clients" },
    matches: ["client", "sign"],
    icon: <People />,
  },
  followups: {
    label: "Takip",
    route: { view: "followups" },
    matches: ["lead"],
    icon: <TelephoneOutbound />,
  },
  packages: {
    label: "Paketler",
    term: "package.plural",
    route: { view: "packages" },
    matches: ["package", "package-sell", "event-file"],
    icon: <Box2Heart />,
  },
  products: {
    label: "Ürün ve stok",
    route: { view: "products" },
    matches: ["product", "goods"],
    icon: <BoxSeam />,
  },
  staff: {
    label: "Personel",
    term: "staff.plural",
    route: { view: "staff" },
    matches: ["employee", "commission", "commission-periods"],
    icon: <PersonBadge />,
  },
  services: {
    label: "Hizmetler",
    term: "service.plural",
    route: { view: "services" },
    icon: <Scissors />,
  },
  places: {
    label: "Yer ve cihazlar",
    term: "resource.plural",
    route: { view: "places" },
    icon: <DoorOpen />,
  },
  reports: {
    label: "Raporlar",
    route: { view: "reports" },
    matches: ["report"],
    icon: <BarChart />,
  },
};

const SETTINGS_ITEM = {
  id: "settings",
  route: { view: "settings" } as Route,
  matches: ["import"] as const,
  icon: <Gear />,
};

export { MENU, SETTINGS_ITEM };
