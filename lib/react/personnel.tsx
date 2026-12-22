import { useEngine } from "@handijitcom/app-kit/program-react";
import { useNavigation } from "@handijitcom/app-kit/react";
import { CommissionProvider } from "@handijitcom/domain-commission/react";
import { StaffProvider } from "@handijitcom/domain-employee/react";
import type { ReactElement, ReactNode } from "react";

import type { Route } from "./routes";

/** The dialogs are named as the buttons that open them. */
const DIALOG_TITLES = {
  adjust: { title: "Düzeltme yaz" },
  rent: { title: "Kirayı tahsil et" },
};

/** The staff accounts' and the prim's screens, in the program's words and on its pages. */
const Personnel = ({
  children,
}: {
  readonly children: ReactNode;
}): ReactElement => {
  const { call, print, term } = useEngine();
  const navigation = useNavigation<Route>();
  return (
    <StaffProvider
      call={call}
      person={term("staff")}
      people={term("staff.plural")}
      hasPlanning={false}
      hasRent
      texts={DIALOG_TITLES}
    >
      <CommissionProvider
        call={call}
        person={term("staff")}
        base="Tutar (KDV dahil)"
        onOpenPerson={(id) =>
          navigation.navigate({ view: "employee", id, tab: "commission" })
        }
        onOpenSource={(id) => navigation.navigate({ view: "receipt", id })}
        onPrint={(period) =>
          void print({ output: "commission-statement", record: period })
        }
      >
        {children}
      </CommissionProvider>
    </StaffProvider>
  );
};

export { Personnel };
