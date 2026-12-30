import {
  DuplicateNotice,
  useNavigation,
  useShellNavigate,
  WriteFormDialog,
} from "@handijitcom/app-kit/react";
import {
  ProgramRecordDialog,
  useEngine,
  useFormSave,
  useLoad,
  useTakenBack,
} from "@handijitcom/app-kit/program-react";
import {
  ConfirmDialog,
  formatPhone,
  FormGrid,
  FormGridItem,
  toast,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { act, ClientField } from "../kit";
import type { Named } from "../kit";
import type { Route } from "../routes";

/** What a new client is asked for: at most seven fields (ux/salon.md section 2). */
const NEW_FIELDS = [
  "name",
  "phone",
  "gender",
  "birth_date",
  "source_channel",
  "opening_balance",
  "warning_note",
] as const;

type Duplicate = {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly phone: string | null;
  readonly client_no: string;
};

/** Yeni müşteri: saved, and a card that looks the same is offered to be made one with it. */
const NewClientDialog = ({
  onClose,
}: {
  readonly onClose: () => void;
}): ReactElement => {
  const { call, lower } = useEngine();
  const navigation = useNavigation<Route>();
  const openInShell = useShellNavigate<Route>();
  return (
    <ProgramRecordDialog
      record="client"
      fields={NEW_FIELDS}
      title={`Yeni ${lower("client")}`}
      onClose={onClose}
      onSaved={(row) => {
        const id = String(row.id);
        onClose();
        navigation.navigate({ view: "client", id });
        void call<readonly Duplicate[]>("party.duplicates.find", {
          name: String(row["name"]),
          phone: String(row["phone"]),
          exclude: id,
        }).then(
          (found) => {
            const [first] = found;
            if (first !== undefined)
              toast.warning(`Benzer bir kayıt var: ${first.name}`, {
                description: `${first.client_no} · aynı kişiyse iki kaydı birleştirin.`,
                action: {
                  label: "Kaydı aç",
                  onClick: () => openInShell({ view: "client", id: first.id }),
                },
              });
          },
          // The card is saved; only the hint is missing.
          () => undefined
        );
      }}
    />
  );
};

/** The message of each merge by the card that went: its "Geri al" goes with the merge. */
const offered = new Map<string, number>();

/** Takes a merge back: the card that went opens again with what was its own. */
const useUnmerge = (onDone: () => void): ((merge: string) => Promise<void>) => {
  const { call } = useEngine();
  const takenBack = useTakenBack();
  return async (merge) => {
    const isDone = await act(async () => {
      const { name } = await call<Named>("party.duplicates.unmerge", { merge });
      const message = offered.get(merge);
      if (message !== undefined) toast.dismiss(message);
      offered.delete(merge);
      toast.success(`Birleştirme geri alındı, ${name} yeniden açıldı.`);
    });
    if (!isDone) return;
    onDone();
    takenBack();
  };
};

/** Birleştirmeyi geri al of a client's Diğer işlemler, there while a merged card can come back. */
const useMergeBack = (
  client: string,
  /** Changes when the page read again. */
  round: unknown,
  onDone: () => void
): {
  readonly actions: readonly {
    readonly id: string;
    readonly label: string;
    readonly isWrite: boolean;
    readonly onSelect: () => void;
  }[];
  readonly dialog: ReactElement | null;
} => {
  const { call } = useEngine();
  const unmerge = useUnmerge(onDone);
  const [isAsked, setAsked] = useState(false);
  const { data: merged } = useLoad(
    () => call<Named | null>("party.duplicates.merged", { client }),
    [client, round]
  );
  if (merged === null) return { actions: [], dialog: null };
  return {
    actions: [
      {
        id: "unmerge",
        label: "Birleştirmeyi geri al",
        isWrite: true,
        onSelect: () => setAsked(true),
      },
    ],
    dialog: (
      <ConfirmDialog
        isOpen={isAsked}
        title="Birleştirme geri alınsın mı?"
        description={`${merged.name} yeniden açılır; kendi randevuları, fişleri ve hesabı ona döner.`}
        confirmLabel="Birleştirmeyi geri al"
        onClose={() => setAsked(false)}
        onConfirm={async () => {
          await unmerge(merged.id);
          setAsked(false);
        }}
      />
    ),
  };
};

/**
 * Aynı kişiyi birleştir: the other card's receipts, account, deposits and alerts come to this
 * one and it goes away, until the merge is taken back.
 */
const MergeDialog = ({
  keep,
  phone,
  onClose,
  onMerged,
}: {
  readonly keep: Named;
  readonly phone: string | null;
  readonly onClose: () => void;
  readonly onMerged: () => void;
}): ReactElement => {
  const { call, lower } = useEngine();
  const navigation = useNavigation<Route>();
  const [other, setOther] = useState<Named | null>(null);
  const save = useFormSave(["merge"]);
  const unmerge = useUnmerge(onMerged);
  // eslint-disable-next-line handijit/form-waits-for-its-reads -- it only proposes; whom to merge is chosen in the field
  const found = useLoad(
    () =>
      call<readonly Duplicate[]>("party.duplicates.find", {
        name: keep.name,
        ...(phone === null ? {} : { phone }),
        exclude: keep.id,
      }),
    [keep.id]
  );
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={`${keep.name} ile birleştir`}
      description={`Seçilen kaydın fişleri, borcu, kaporaları ve uyarıları bu ${lower("client")} kaydına geçer; o kayıt kalkar. Yanlış kaydı seçtiyseniz, bu kayda yeni bir işlem yazılana kadar “Birleştirmeyi geri al” ile dönersiniz.`}
      submitLabel="Birleştir"
      isSubmitting={save.isSaving}
      isSubmitDisabled={other === null}
      submitDisabledReason="Birleştirilecek kaydı seçin."
      error={save.error}
      onSubmit={async () => {
        if (other === null) return;
        const isDone = await save.run(async () => {
          const { version } = await call<{ version: number }>(
            "party.client:get",
            other.id
          );
          await call("party.duplicates.merge", {
            keep: keep.id,
            merge: other.id,
            version,
          });
        });
        if (!isDone) return;
        offered.set(
          other.id,
          toast.success("İki kayıt birleştirildi.", {
            action: { label: "Geri al", onClick: () => void unmerge(other.id) },
          })
        );
        onMerged();
      }}
      size="standard"
      testId="merge-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <DuplicateNotice
            title="Aynı kişi olabilecek kayıtlar"
            candidates={(found.data ?? []).map((row) => ({
              id: row.id,
              label: row.name,
              detail:
                row.phone === null
                  ? row.client_no
                  : `${row.client_no} · ${formatPhone(row.phone)}`,
            }))}
            onOpen={(id) => {
              onClose();
              navigation.navigate({ view: "client", id });
            }}
            onUse={(id) => {
              const row = found.data?.find((each) => each.id === id);
              if (row !== undefined) setOther({ id, name: row.name });
            }}
          />
        </FormGridItem>
        <FormGridItem span={12}>
          <ClientField
            label="Birleştirilecek kayıt"
            value={other}
            onChange={setOther}
            exclude={keep.id}
            error={save.fieldError("merge")}
            isRequired
          />
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

export { MergeDialog, NewClientDialog, useMergeBack };
