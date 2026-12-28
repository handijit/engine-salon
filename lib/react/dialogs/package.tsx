import { formatDay, todayIso } from "@handijitcom/app-kit";
import { WriteFormDialog, useAcceptQuestion } from "@handijitcom/app-kit/react";
import {
  useEngine,
  useFormSave,
  useLoad,
} from "@handijitcom/app-kit/program-react";
import { addDays } from "@handijitcom/date";
import {
  DateField,
  Field,
  FormGrid,
  FormGridItem,
  formatMoney,
  Input,
  ReadOnlyValue,
  Select,
  toast,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { METHOD_OF, useStaff } from "../kit";
import type { PackageDetail } from "../package";
import { MethodField } from "./deposit";

type PackageDialogProps = {
  readonly detail: PackageDetail;
  readonly onClose: () => void;
  readonly onDone: () => void;
};
/** The most common reason for a rest: a month. */
const FREEZE_DAYS = 30;

/** Dondur: from which day to which, and why; its last day moves on by as much. */
const FreezeDialog = ({
  detail,
  onClose,
  onDone,
}: PackageDialogProps): ReactElement => {
  const { call } = useEngine();
  const today = todayIso();
  const [from, setFrom] = useState(today);
  const [until, setUntil] = useState(addDays(today, FREEZE_DAYS - 1));
  const [reason, setReason] = useState("");
  const save = useFormSave(["from", "until", "reason"]);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={`Dondur · ${detail.package.name}`}
      submitLabel="Dondur"
      isSubmitting={save.isSaving}
      isDirty={reason !== ""}
      error={save.error}
      onSubmit={async () => {
        const isDone = await save.run(() =>
          call("packages.freeze", {
            package: detail.package.id,
            from,
            until,
            reason,
          })
        );
        if (!isDone) return;
        toast.success(`Paket ${formatDay(until)} gününe kadar donduruldu.`);
        onDone();
      }}
      size="compact"
      testId="freeze-dialog"
    >
      <FormGrid>
        <FormGridItem span={6}>
          <Field label="İlk gün" isRequired error={save.fieldError("from")}>
            {(props) => (
              <DateField
                {...props}
                min={today}
                value={from}
                onChange={(event) => setFrom(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field
            label="Son gün"
            isRequired
            hint="Son kullanma günü de bu kadar uzar."
            error={save.fieldError("until")}
          >
            {(props) => (
              <DateField
                {...props}
                min={from}
                value={until}
                onChange={(event) => setUntil(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Neden" isRequired error={save.fieldError("reason")}>
            {(props) => (
              <Input
                {...props}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/** Süreyi uzat: the new last day, with its reason. */
const ExtendDialog = ({
  detail,
  onClose,
  onDone,
}: PackageDialogProps): ReactElement => {
  const { call } = useEngine();
  const ends = detail.package.expires_on as string;
  const [until, setUntil] = useState(addDays(ends, FREEZE_DAYS));
  const [reason, setReason] = useState("");
  const save = useFormSave(["until", "reason"]);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={`Süreyi uzat · ${detail.package.name}`}
      submitLabel="Süreyi uzat"
      isSubmitting={save.isSaving}
      isDirty={reason !== ""}
      error={save.error}
      onSubmit={async () => {
        const isDone = await save.run(() =>
          call("packages.extend", {
            package: detail.package.id,
            until,
            reason,
          })
        );
        if (!isDone) return;
        toast.success(`Son kullanma ${formatDay(until)} oldu.`);
        onDone();
      }}
      size="compact"
      testId="extend-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field
            label="Yeni son kullanma"
            isRequired
            hint={`Şimdiki: ${formatDay(ends)}`}
            error={save.fieldError("until")}
          >
            {(props) => (
              <DateField
                {...props}
                min={addDays(ends, 1)}
                value={until}
                onChange={(event) => setUntil(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Neden" isRequired error={save.fieldError("reason")}>
            {(props) => (
              <Input
                {...props}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/** İade et: the sessions left at the price they were sold for; no penalty is taken. */
const RefundPackageDialog = ({
  detail,
  onClose,
  onDone,
}: PackageDialogProps): ReactElement => {
  const { call } = useEngine();
  const ask = useAcceptQuestion();
  const [reason, setReason] = useState("");
  const save = useFormSave(["reason"]);
  const back = detail.lines.reduce((sum, line) => sum + line.back, 0);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={`Paketi iade et · ${detail.package.name}`}
      submitLabel="İade et"
      isSubmitting={save.isSaving}
      isDirty={reason !== ""}
      error={save.error}
      onSubmit={async () => {
        const givingBack = money.input();
        if (givingBack === null) return;
        const input = { package: detail.package.id, ...givingBack, reason };
        let isGiven = false;
        await save.run(async () => {
          await ask(async (yes) => {
            await call("packages.refund", { ...input, ...yes });
            isGiven = true;
          });
        });
        if (!isGiven) return;
        const { money: back = 0 } = totals.data ?? {};
        toast.success(
          back > 0 && !("keep" in givingBack)
            ? `Paket iade edildi; ${formatMoney(back)} geri verildi.`
            : "Paket iade edildi."
        );
        if (!isDone) return;
        toast.success("Paket iade edildi.");
        onDone();
      }}
      size="compact"
      testId="package-refund"
    >
      <FormGrid>
        {detail.lines.map((line) => (
          <FormGridItem key={line.id} span={12}>
            <ReadOnlyValue
              label={line.name}
              value={`${String(line.left)} seans × ${formatMoney(line.unit)} = ${formatMoney(line.back)}`}
            />
          </FormGridItem>
        ))}
        <FormGridItem span={12}>
          <ReadOnlyValue
            label="İade tutarı"
            value={`${formatMoney(back)}; önce kalan borçtan düşülür, artanı geri verilir.`}
          />
        </FormGridItem>
        <FormGridItem span={12}>
          <MethodField
            label="Para nasıl verilecek"
            value={method}
            onChange={setMethod}
          />
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Neden" isRequired error={save.fieldError("reason")}>
            {(props) => (
              <Input
                {...props}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/** Seans kullan: a session given now without an appointment; its receipt closes by itself. */
const UseSessionDialog = ({
  detail,
  onClose,
  onDone,
}: PackageDialogProps): ReactElement => {
  const { call, term } = useEngine();
  const staff = useStaff();
  const lines = detail.lines.filter(({ left }) => left > 0);
  const [line, setLine] = useState(lines[0]?.id ?? "");
  const [performer, setPerformer] = useState("");
  const save = useFormSave(["packageLine", "performer"]);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={`Seans kullan · ${detail.package.client_name}`}
      submitLabel="Seansı düş"
      isSubmitting={save.isSaving}
      error={save.error}
      onSubmit={async () => {
        const isDone = await save.run(() =>
          call("billing.receipt.useSession", {
            packageLine: line,
            performer: performer === "" ? null : performer,
          })
        );
        if (!isDone) return;
        toast.success("Seans paketten düşüldü.");
        onDone();
      }}
      size="compact"
      testId="use-session"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label={term("service")} error={save.fieldError("packageLine")}>
            {({ id }) => (
              <Select<string>
                id={id}
                label={term("service")}
                options={lines.map((each) => ({
                  value: each.id,
                  label: `${each.name} · ${String(each.left)} seans kaldı`,
                }))}
                value={line}
                onChange={setLine}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Yapan" error={save.fieldError("performer")}>
            {({ id }) => (
              <Select<string>
                id={id}
                label="Yapan"
                options={[
                  { value: "", label: "Seçilmedi" },
                  ...staff.map((person) => ({
                    value: person.id,
                    label: person.name,
                  })),
                ]}
                value={performer}
                onChange={setPerformer}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

export { ExtendDialog, FreezeDialog, RefundPackageDialog, UseSessionDialog };
