import { formatPct } from "@handijitcom/app-kit";
import type { Kurus, Pct2 } from "@handijitcom/decimal";
import {
  SuggestField,
  useOpen as useOpenRoute,
} from "@handijitcom/app-kit/react";
import type { PaymentMethod } from "@handijitcom/app-kit/react";
import {
  readAll,
  sayError,
  type FormSave,
  useEngine,
  useFormSave,
  useLoad,
  useVatRateHint,
} from "@handijitcom/app-kit/program-react";
import type { Load } from "@handijitcom/app-kit/program-react";
import {
  Combobox,
  Field,
  formatMoney,
  formatPhone,
  toast,
} from "@handijitcom/ui";
import type { StatusTone } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import type { Route } from "./routes";

/** A record list's page as `<record>:list` answers it. */
type Page<Row> = { readonly rows: readonly Row[]; readonly total: number };
type Named = { readonly id: string; readonly name: string };

/** A list's search; none while the box is empty. */
const searched = (search: string): { readonly search?: string } =>
  search === "" ? {} : { search };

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
  partly_returned: { label: "Kısmen iade edildi", tone: "warning" },
  returned: { label: "İade edildi", tone: "neutral" },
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
  /** What the whole receipt was discounted by, and how it was said. */
  readonly discount: number;
  readonly discount_amount: Kurus | null;
  readonly discount_rate: Pct2 | null;
  readonly open_debt: number;
  /** What was paid of a closed sale; null of the others. */
  readonly paid: number | null;
  /** The names of its lines. */
  readonly work: string;
  readonly phone: string | null;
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
  /** What was done on the last visit, what it came to, and when the next one is. */
  readonly last_work: string;
  readonly last_total: number | null;
  readonly next_visit: string | null;
  readonly birth_date: string | null;
  readonly warning_note: string | null;
  readonly client_status: string;
  readonly deposit_required: boolean;
};

/** A client's account now (`party.account.state`). */
type AccountNow = {
  readonly balance: number;
  readonly overdueAmount: number;
  readonly dueDate: string | null;
};

/** A person who works here, for a choice (`staff.employee:list`). */
type StaffChoice = Named;

/** Everyone who works here now. */
const useStaff = (): readonly StaffChoice[] => {
  const { call } = useEngine();
  const page = useLoad(
    () =>
      readAll<StaffChoice>(call, "staff.employee:list", {
        filters: { active: true },
      }),
    []
  );
  return page.data ?? [];
};

/** The lines under a card form's fields: what an empty VAT rate means. */
const useCardHints = (): Readonly<Record<string, string>> => {
  const vat = useVatRateHint();
  return vat === undefined ? {} : { vat_rate: vat };
};

/** The VAT in a paper's prices for its totals: one line, or one a rate when there are several. */
const vatItems = (
  rates: readonly { readonly rate: number; readonly amount: number }[]
): { term: string; description: string }[] =>
  rates.map(({ rate, amount }) => ({
    term:
      rates.length === 1
        ? "İçindeki KDV"
        : `İçindeki KDV ${formatPct(rate as Pct2)}`,
    description: formatMoney(amount),
  }));

/** A wizard's finish: a refusal is said on its field and by the wizard itself. */
const useWizardSave = (
  fields: readonly string[] = []
): Pick<FormSave, "error" | "fieldError" | "isSaving"> & {
  readonly attempt: (work: () => Promise<unknown>) => Promise<void>;
} => {
  const { run, ...save } = useFormSave(fields);
  return {
    ...save,
    attempt: async (work) => {
      let refusal: unknown;
      const isDone = await run(async () => {
        try {
          await work();
        } catch (cause) {
          refusal = cause;
          throw cause;
        }
      });
      if (!isDone) throw refusal;
    },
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
            // The one already chosen may not be among the rows found.
            const row = [...rows, value].find((each) => each?.id === picked);
            onChange(row == null ? null : { id: row.id, name: row.name });
          }}
          onSearch={setSearch}
          isLoading={page.isLoading}
          labels={{
            placeholder: "Seçin",
            searchPlaceholder: "Ad, telefon ya da numara",
            emptyMessage: "Bulunamadı.",
            clearLabel: "Seçimi kaldır",
          }}
        />
      )}
    </Field>
  );
};

/** Who a visit or a receipt is for: a client on the books, else a name alone. */
type Who = { readonly client: Named | null; readonly name: string };

/**
 * Who it is, in one field: the clients a name or a phone finds are offered while it is typed; one
 * not picked stays as the name of somebody without a card.
 */
const WhoField = ({
  value,
  onChange,
  error,
  hint,
}: {
  readonly value: Who;
  readonly onChange: (who: Who) => void;
  readonly error?: string | undefined;
  readonly hint?: string;
}): ReactElement => {
  const { call, term } = useEngine();
  const label = term("client");
  return (
    <Field label={label} error={error} hint={hint}>
      {(props) => (
        <SuggestField
          {...props}
          label={label}
          placeholder="Ad ya da telefon"
          value={value.client?.name ?? value.name}
          onChange={(name) => onChange({ client: null, name })}
          search={async (text) =>
            (
              await call<Page<ClientRow>>("party.client:list", {
                ...(text === "" ? {} : { search: text }),
                limit: 20,
              })
            ).rows.map((row) => ({
              value: row.id,
              label: row.name,
              description:
                row.phone === null ? undefined : formatPhone(row.phone),
            }))
          }
          onPick={({ label: name, value: id }) =>
            onChange({ client: { id, name }, name: "" })
          }
          newLabel={(text) => `Kaydı olmadan: ${text}`}
          onClear={
            value.client === null
              ? undefined
              : () => onChange({ client: null, name: "" })
          }
        />
      )}
    </Field>
  );
};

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

/** `act` for a button: its answer keeps the button at work until then. */
const press = async (work: () => Promise<unknown>): Promise<void> => {
  await act(work);
};

/** Whether a page's step is under way: its button says so and waits for the answer. */
const useBusy = (): {
  readonly isBusy: boolean;
  readonly during: <T>(work: () => Promise<T>) => Promise<T>;
} => {
  const [isBusy, setIsBusy] = useState(false);
  const during = async <T,>(work: () => Promise<T>): Promise<T> => {
    setIsBusy(true);
    try {
      return await work();
    } finally {
      setIsBusy(false);
    }
  };
  return { isBusy, during };
};

/** The rows of a value list (`core.<list>`), for a choice. */
const useValues = (
  channel: string
): readonly { readonly id: string; readonly label: string }[] => {
  const { call } = useEngine();
  const page = useLoad(
    () =>
      readAll<{ id: string; label: string; active?: boolean }>(
        call,
        `${channel}:list`
      ),
    [channel]
  );
  return (page.data ?? []).filter(({ active }) => active !== false);
};

export type {
  AccountNow,
  ClientRow,
  Load,
  Named,
  Page,
  ReceiptListRow,
  StaffChoice,
  Who,
};
export {
  act,
  press,
  ClientField,
  useCardHints,
  METHOD_LABELS,
  METHOD_OF,
  receiptBadge,
  searched,
  useBusy,
  useOpen,
  useWizardSave,
  useStaff,
  useValues,
  vatItems,
  WhoField,
};
