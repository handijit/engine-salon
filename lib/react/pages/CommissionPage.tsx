import { Page, useNavigation, WriteButton } from "@handijitcom/app-kit/react";
import {
  CommissionPeriodsCard,
  CommissionPeriodWizard,
} from "@handijitcom/domain-commission/react";
import type { ReactElement } from "react";

import { Personnel } from "../personnel";
import type { Route } from "../routes";

/** Ayın primi, one screen: the month, each person's prim and the approval that writes it. */
const CommissionPage = ({
  month,
}: {
  readonly month?: string;
}): ReactElement => {
  const navigation = useNavigation<Route>();
  return (
    <Personnel>
      <CommissionPeriodWizard
        // Another month's page starts on that month.
        key={month ?? ""}
        {...(month === undefined ? {} : { month })}
        onClose={() => navigation.navigate({ view: "commission-periods" })}
      />
    </Personnel>
  );
};

/** Prim dönemleri: the months whose prim was counted, the latest first. */
const CommissionPeriodsPage = (): ReactElement => {
  const navigation = useNavigation<Route>();
  return (
    <Page
      title="Çalışan primi"
      actions={
        <WriteButton
          type="button"
          onClick={() => navigation.navigate({ view: "commission" })}
        >
          Ayın primini hesapla
        </WriteButton>
      }
    >
      <Personnel>
        <CommissionPeriodsCard
          onOpen={({ startsOn }) =>
            navigation.navigate({
              view: "commission",
              month: startsOn.slice(0, 7),
            })
          }
        />
      </Personnel>
    </Page>
  );
};

export { CommissionPage, CommissionPeriodsPage };
