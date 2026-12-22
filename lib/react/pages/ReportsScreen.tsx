import { useEngine } from "@handijitcom/app-kit/program-react";
import { useNavigation } from "@handijitcom/app-kit/react";
import type {
  CatalogueModule,
  OpenedReport,
  ReportPage as ReportRows,
} from "@handijitcom/report";
import { ReportScreen, ReportsPage } from "@handijitcom/report/react";
import type { ProgramPart } from "@handijitcom/engine-salon";
import type { FC } from "react";

import { useSalon } from "../context";
import type { Route } from "../routes";

/** The headings a kind of business without the part does not see. */
const PART_OF: Readonly<Record<string, ProgramPart | "packages">> = {
  packages: "packages",
  leads: "packages",
  resources: "skinTypes",
};

/** Raporlar (TASARIM section 3): reports by subject, each a name and one sentence. */
const ReportsScreen: FC = () => {
  const navigation = useNavigation<Route>();
  const { call } = useEngine();
  const { program } = useSalon();
  return (
    <ReportsPage
      load={async () =>
        (
          await call<readonly CatalogueModule[]>("dashboard.report.list")
        ).filter(({ module }) => {
          const part = PART_OF[module];
          return part === undefined || program.shows(part);
        })
      }
      onOpen={(id) => navigation.navigate({ view: "report", id })}
    />
  );
};

/** A report on its own page: filters, the table, Yazdır and Excel, all from its definition. */
const ReportDetailScreen: FC<{ readonly id: string }> = ({ id }) => {
  const { call, print, excel } = useEngine();
  return (
    <ReportScreen
      id={id}
      load={(report) =>
        call<OpenedReport>("dashboard.report.get", { id: report })
      }
      fetchPage={(report, request) =>
        call<ReportRows>("dashboard.report.page", { id: report, request })
      }
      onPrint={print}
      onExport={excel}
    />
  );
};

export { ReportDetailScreen, ReportsScreen };
