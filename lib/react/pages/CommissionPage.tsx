import { useNavigation } from "@handijitcom/app-kit/react";
import { CommissionPeriodWizard } from "@handijitcom/domain-commission/react";
import type { ReactElement } from "react";

import { Personnel } from "../personnel";
import type { Route } from "../routes";

/** Ayın primi: the month, each person's prim, then the approval that writes it to the accounts. */
const CommissionPage = ({
  month,
}: {
  readonly month?: string;
}): ReactElement => {
  const navigation = useNavigation<Route>();
  return (
    <Personnel>
      <CommissionPeriodWizard
        {...(month === undefined ? {} : { month })}
        onClose={() =>
          navigation.navigate({ view: "staff", tab: "commission" })
        }
      />
    </Personnel>
  );
};

export { CommissionPage };
