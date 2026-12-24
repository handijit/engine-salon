import { useEngine, useLoad } from "@handijitcom/app-kit/program-react";
import { formatDay } from "@handijitcom/app-kit";
import {
  Button,
  DataTable,
  Drawer,
  formatPhone,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { closedColumns } from "../cells";
import { timeOf } from "../visit";
import type { VisitRow } from "../visit";
import { Message, visitAsks } from "./message";
import type { MessageTo } from "./message";

/** Hatırlatılacaklar: tomorrow's visits nobody has written to yet, each with its ready text. */
const RemindersDrawer = ({
  onClose,
}: {
  readonly onClose: () => void;
}): ReactElement => {
  const { call, term } = useEngine();
  const [message, setMessage] = useState<MessageTo | null>(null);
  const list = useLoad(
    () => call<readonly VisitRow[]>("calendar.reminders.list", {}),
    []
  );
  const rows = list.data ?? [];
  const [first] = rows;
  return (
    <>
      <Drawer
        isOpen
        onClose={onClose}
        size="lg"
        title={
          first === undefined
            ? "Hatırlatılacaklar"
            : `Hatırlatılacaklar · ${formatDay(first.startsAt.slice(0, 10))}`
        }
        testId="reminders"
      >
        <DataTable<VisitRow>
          label="Hatırlatılacaklar"
          rows={[...rows]}
          getRowKey={(row) => row.id}
          isLoading={list.isLoading && list.data === null}
          error={list.error}
          emptyMessage="Yarın için hatırlatılacak randevu kalmadı."
          columns={closedColumns<VisitRow>("page", [
            {
              key: "time",
              label: "Saat",
              isAlwaysVisible: true,
              render: (row) => timeOf(row.startsAt),
            },
            {
              key: "name",
              label: term("client"),
              isAlwaysVisible: true,
              render: (row) => row.name,
            },
            {
              key: "phone",
              label: "Telefon",
              render: (row) =>
                row.phone === null ? "–" : formatPhone(row.phone),
            },
            {
              key: "services",
              label: term("service"),
              render: (row) => row.services ?? "–",
            },
            {
              key: "actions",
              srLabel: "İşlemler",
              isAlwaysVisible: true,
              render: (row) => (
                <Button
                  type="button"
                  variant={UIVariant.SECONDARY}
                  size={UISize.XSMALL}
                  onClick={() =>
                    setMessage({
                      name: row.name,
                      phone: row.phone,
                      asks: visitAsks(row, "appointmentReminder"),
                      remind: row.id,
                    })
                  }
                >
                  Mesaj yaz
                </Button>
              ),
            },
          ])}
        />
      </Drawer>
      {message !== null && (
        <Message
          to={message}
          onClose={() => {
            setMessage(null);
            list.reload();
          }}
        />
      )}
    </>
  );
};

export { RemindersDrawer };
