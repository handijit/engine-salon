import { formatDay } from "@handijitcom/app-kit";
import {
  RecordPage,
  useNavigation,
  useTabTitle,
} from "@handijitcom/app-kit/react";
import { useEngine } from "@handijitcom/app-kit/program-react";
import type { ReactElement } from "react";

import type { Route } from "../routes";
import { visitBadge } from "../visit";
import { useVisit } from "../visit-view";

/** Randevu: a visit with its one next step, its steps, forms and cards. */
const AppointmentPage = ({ id }: { readonly id: string }): ReactElement => {
  const { term } = useEngine();
  const navigation = useNavigation<Route>();
  const { load, visit, nextStep, actions, body, dialogs } = useVisit(id);
  // The client's own page is named by the client alone.
  useTabTitle(
    visit === null
      ? null
      : `${term("appointment")} · ${visit.appointment.client_name}`
  );
  return (
    <>
      <RecordPage
        title={visit?.appointment.client_name ?? term("appointment")}
        {...(visit === null
          ? {}
          : {
              status: visitBadge(visit.appointment.status),
              meta: [
                `${formatDay(visit.appointment.date)} ${visit.appointment.time}–${visit.appointment.ends}`,
                visit.appointment.services,
                visit.appointment.staff_names,
              ]
                .filter(Boolean)
                .join(" · "),
            })}
        back={{
          label: "Takvim",
          onClick: () =>
            navigation.navigate({
              view: "calendar",
              ...(visit === null ? {} : { date: visit.appointment.date }),
            }),
        }}
        {...(nextStep === null ? {} : { nextStep })}
        actions={actions}
        isLoading={load.isLoading && visit === null}
        error={load.error}
        onRetry={load.reload}
        testId="appointment"
        tabs={[
          {
            id: "visit",
            label: term("appointment"),
            frame: "cards",
            content: body,
          },
        ]}
      />
      {dialogs}
    </>
  );
};

export { AppointmentPage };
