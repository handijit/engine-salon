import type { MenuItemId } from "@handijitcom/engine-salon";
import type { ReactNode } from "react";
import {
  BarChart,
  BoxSeam,
  CashStack,
  Gear,
  House,
  People,
  PersonBadge,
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
    matches: ["client"],
    icon: <People />,
  },
  products: {
    label: "Ürün ve stok",
    route: { view: "products" },
    icon: <BoxSeam />,
  },
  staff: {
    label: "Personel",
    term: "staff.plural",
    route: { view: "staff" },
    matches: ["employee"],
    icon: <PersonBadge />,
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
