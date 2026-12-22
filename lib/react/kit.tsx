import { fieldError, ProgramRefusalError } from "@handijitcom/app-kit";
import { useOpen as useOpenRoute } from "@handijitcom/app-kit/react";
import type { PaymentMethod } from "@handijitcom/app-kit/react";
import {
  sayError,
  useEngine,
  useLoad,
} from "@handijitcom/app-kit/program-react";
import type { Load } from "@handijitcom/app-kit/program-react";
import { Combobox, Field, toast } from "@handijitcom/ui";
import type { StatusTone } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import type { Route } from "./routes";

/** A record list's page as `<record>:list` answers it. */
type Page<Row> = { readonly rows: readonly Row[]; readonly total: number };
type Named = { readonly id: string; readonly name: string };

/** The most rows a list draws; past it the search narrows. */
const LIST_LIMIT = 200;

/** What opens a record's page, for a `Reference`; nothing without an id. */
const useOpen = (): ReturnType<typeof useOpenRoute<Route>> =>
  useOpenRoute<Route>();

/** app-kit's ways to pay as the till's own. */
const METHOD_OF: Readonly<Record<PaymentMethod, string>> = {
  cash: "cash",
  card: "card",
  transfer: "wire_transfer",
};
const METHOD_LABELS: Readonly<Record<string, string>> = {
  cash: "Nakit",
  card: "Kart",
  wire_transfer: "Havale",
};

/** The badge of a receipt's state (ux/salon.md section 3). */
const RECEIPT_BADGES: Readonly<
  Record<string, { readonly label: string; readonly tone: StatusTone }>
> = {
  open: { label: "Açık", tone: "info" },
  credit: { label: "Veresiye", tone: "warning" },
  overdue: { label: "Vadesi geçti", tone: "danger" },
  paid: { label: "Ödendi", tone: "success" },
  refund: { label: "İade", tone: "neutral" },
};
const receiptBadge = (status: string): { label: string; tone: StatusTone } =>
  RECEIPT_BADGES[status] as { label: string; tone: StatusTone };

/** A receipt as Kasa and the client's visits list it (`billing.receipt:list`). */
type ReceiptListRow = {
  readonly id: string;
  readonly version: number;
  readonly number: string;
  readonly date: string;
  readonly time: string;
  readonly client: string | null;
  readonly client_name: string;
  readonly walk_in_name: string | null;
  readonly kind: "sale" | "refund";
  readonly status: string;
  readonly total: number;
  readonly open_debt: number;
};

/** A client as the program lists it (`party.client:list`). */
type ClientRow = {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly phone: string | null;
  readonly email: string | null;
  readonly client_no: string;
  readonly balance: number | null;
  readonly last_visit: string | null;
  readonly visit_count: number | null;
  readonly birth_date: string | null;
  readonly warning_note: string | null;
  readonly client_status: string;
  readonly deposit_required: boolean;
};

/** A client's account now (`party.account.state`). */
type AccountNow = {
  readonly balance: number;
  readonly overdue: number;
  readonly dueDate: string | null;
};

/** A person who works here, for a choice (`staff.employee:list`). */
type StaffChoice = Named;

/** Everyone who works here now. */
const useStaff = (): readonly StaffChoice[] => {
  const { call } = useEngine();
  const page = useLoad(
    () =>
      call<Page<StaffChoice>>("staff.employee:list", {
        filters: { active: true },
        limit: LIST_LIMIT,
      }),
    []
  );
  return page.data?.rows ?? [];
};

/**
 * A form's save: busy while it runs, a refusal said on its field (`fields`, those the form
 * draws) or else over the buttons; `run` answers whether it was saved.
 */
const useSave = (
  fields: readonly string[] = []
): {
  readonly isSaving: boolean;
  readonly error: string | null;
  /** The last refusal's code (`CONFLICT`: a reason goes past it). */
  readonly code: string | null;
  readonly fieldError: (field: string) => string | undefined;
  readonly run: (work: () => Promise<unknown>) => Promise<boolean>;
  /** The same for a wizard's finish, which says a refusal itself. */
  readonly attempt: (work: () => Promise<unknown>) => Promise<void>;
} => {
  const [isSaving, setSaving] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const attempt = async (work: () => Promise<unknown>): Promise<void> => {
    setSaving(true);
    setFailure(null);
    try {
      await work();
    } catch (cause) {
      setFailure(cause);
      throw cause;
    } finally {
      setSaving(false);
    }
  };
  const isOnField =
    failure instanceof ProgramRefusalError &&
    failure.fields.some((issue) => fields.includes(issue.field));
  return {
    isSaving,
    error: failure === null || isOnField ? null : sayError(failure),
    code: failure instanceof ProgramRefusalError ? failure.code : null,
    fieldError: (field) =>
      failure === null ? undefined : fieldError(failure, field),
    attempt,
    run: (work) =>
      attempt(work).then(
        () => true,
        () => false
      ),
  };
};

/** A client picked by searching name, phone or number. */
const ClientField = ({
  label,
  value,
  onChange,
  error,
  exclude,
  isRequired = false,
}: {
  readonly label: string;
  readonly value: Named | null;
  readonly onChange: (client: Named | null) => void;
  readonly error?: string | undefined;
  /** A client that is not offered (the one already kept). */
  readonly exclude?: string;
  readonly isRequired?: boolean;
}): ReactElement => {
  const { call } = useEngine();
  const [search, setSearch] = useState("");
  const page = useLoad(
    () =>
      call<Page<ClientRow>>("party.client:list", {
        ...(search === "" ? {} : { search }),
        limit: 20,
      }),
    [search]
  );
  const rows = (page.data?.rows ?? []).filter((row) => row.id !== exclude);
  const options = rows.map((row) => ({
    value: row.id,
    label:
      row.phone === null ? row.name : `${row.name} · ${row.phone.slice(-4)}`,
  }));
  const chosen =
    value === null || options.some((option) => option.value === value.id)
      ? options
      : [{ value: value.id, label: value.name }, ...options];
  return (
    <Field label={label} isRequired={isRequired} error={error}>
      {({ id, ...aria }) => (
        <Combobox<string>
          {...aria}
          id={id}
          label={label}
          options={chosen}
          value={value?.id ?? null}
          onChange={(picked) => {
            const row = rows.find((each) => each.id === picked);
            onChange(row === undefined ? null : { id: row.id, name: row.name });
          }}
          onSearch={setSearch}
          isLoading={page.isLoading}
          labels={{
            placeholder: "Seçin",
            searchPlaceholder: "Ad, telefon ya da müşteri no",
            emptyMessage: "Bulunamadı.",
            clearLabel: "Seçimi kaldır",
          }}
        />
      )}
    </Field>
  );
};

/** "12 kayıt", or how many of them are drawn when the list is longer. */
const countText = (page: Page<unknown> | null, noun: string): string =>
  page === null
    ? ""
    : page.total > page.rows.length
      ? `${String(page.total)} ${noun}; ilk ${String(page.rows.length)} gösteriliyor, aramayla daraltın`
      : `${String(page.total)} ${noun}`;

/** Does an act of a page; a refusal is said in a message. */
const act = async (work: () => Promise<unknown>): Promise<boolean> => {
  try {
    await work();
    return true;
  } catch (cause) {
    toast.error(sayError(cause));
    return false;
  }
};

/** The rows of a value list (`core.<list>`), for a choice. */
const useValues = (
  channel: string
): readonly { readonly id: string; readonly label: string }[] => {
  const { call } = useEngine();
  const page = useLoad(
    () =>
      call<Page<{ id: string; label: string; active?: boolean }>>(
        `${channel}:list`,
        { limit: LIST_LIMIT }
      ),
    [channel]
  );
  return (page.data?.rows ?? []).filter(({ active }) => active !== false);
};

export type {
  AccountNow,
  ClientRow,
  Load,
  Named,
  Page,
  ReceiptListRow,
  StaffChoice,
};
export {
  act,
  ClientField,
  countText,
  LIST_LIMIT,
  METHOD_LABELS,
  METHOD_OF,
  receiptBadge,
  useOpen,
  useSave,
  useStaff,
  useValues,
};
