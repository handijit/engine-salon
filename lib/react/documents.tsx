import type { ProgramBridge } from "@handijitcom/app-kit";
import { formatDateTime } from "@handijitcom/app-kit";
import {
  Comparison,
  ContentCard,
  TableCard,
  useNavigation,
  WriteButton,
  WriteFormDialog,
} from "@handijitcom/app-kit/react";
import {
  readAll,
  useEngine,
  useFormSave,
  useLoad,
} from "@handijitcom/app-kit/program-react";
import { createAttachmentClient } from "@handijitcom/domain-attachment";
import type {
  AttachmentApi,
  AttachmentDocument,
} from "@handijitcom/domain-attachment";
import { AttachmentPanel } from "@handijitcom/domain-attachment/react";
import {
  FORM_KINDS,
  SALON_BRIDGE_CHANNELS,
  SALON_RECORD_TYPES,
} from "@handijitcom/engine-salon";
import {
  Alert,
  ChipGroup,
  ConfirmDialog,
  DataTable,
  Field,
  FormGrid,
  FormGridItem,
  Select,
  StatusBadge,
  toast,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { closedColumns } from "./cells";
import { useSalon } from "./context";
import { act } from "./kit";

import type { Route } from "./routes";

/** The page's half of the clients' photos and papers; main keeps the files. */
const createDocuments = ({ invoke }: ProgramBridge): AttachmentApi =>
  createAttachmentClient((method, args) =>
    invoke(SALON_BRIDGE_CHANNELS.attachments, { method, args })
  );

const entityOf = (client: string) =>
  ({ type: SALON_RECORD_TYPES.client, id: client }) as const;

/** When a photo was taken, for the two sides of a comparison. */
const PHOTO_TAGS = [
  { value: "before", label: "Önce" },
  { value: "after", label: "Sonra" },
  { value: "progress", label: "Ara" },
  { value: "adverse", label: "Yan etki" },
];

type Pair = {
  readonly angle: string | null;
  readonly label: string;
  readonly before: AttachmentDocument | null;
  readonly after: AttachmentDocument | null;
};
/** `attachments.compare`. */
type Compared = {
  readonly pairs: readonly Pair[];
  readonly angles: readonly { readonly code: string; readonly label: string }[];
};
type Signed = {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly form: string;
  readonly status: "signed" | "withdrawn";
  readonly signedAt: string;
  readonly withdrawnAt: string | null;
  readonly signer: string;
  readonly outcome: "suitable" | "postponed" | null;
  readonly photoKeep: boolean;
  readonly photoPublish: boolean;
  readonly isOnPaper: boolean;
  readonly service: string | null;
};

/** A kept photo as large as main gives it. */
const Photo = ({
  document,
  label,
}: {
  readonly document: AttachmentDocument | null;
  readonly label: string;
}): ReactElement => {
  const { documents } = useSalon();
  const preview = useLoad(
    () =>
      document === null
        ? Promise.resolve(null)
        : documents.preview({ documentId: document.id }),
    [document?.id]
  );
  const image = preview.data?.image ?? null;
  return (
    <figure className="salon-photo">
      {image === null ? (
        <span className="salon-photo__none">
          {document === null
            ? "Çekilmedi"
            : preview.isLoading
              ? "Açılıyor"
              : (preview.error ?? "Gösterilemiyor")}
        </span>
      ) : (
        <img src={image} alt={label} />
      )}
      <figcaption>
        {document === null
          ? label
          : `${label} · ${formatDateTime(document.createdAt)}`}
      </figcaption>
    </figure>
  );
};

/** Fotoğraf ekle: before or after and from which side, then the files. */
const AddPhotos = ({
  client,
  angles,
  onClose,
  onAdded,
}: {
  readonly client: string;
  readonly angles: Compared["angles"];
  readonly onClose: () => void;
  readonly onAdded: () => void;
}): ReactElement => {
  const { documents } = useSalon();
  const [tag, setTag] = useState<string>("before");
  const [angle, setAngle] = useState<string | null>(null);
  const save = useFormSave();
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Fotoğraf ekle"
      submitLabel="Dosyaları seç"
      isSubmitting={save.isSaving}
      error={save.error}
      onSubmit={async () => {
        const isDone = await save.run(async () => {
          const outcomes = await documents.pick({
            entity: entityOf(client),
            purpose: "photo",
            tag,
            ...(angle === null ? {} : { angle }),
          });
          for (const outcome of outcomes)
            if (outcome.status === "rejected") toast.error(outcome.message);
        });
        if (isDone) onAdded();
      }}
      size="compact"
      testId="photo-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="Ne zaman">
            {({ id }) => (
              <ChipGroup<string>
                id={id}
                label="Ne zaman"
                options={PHOTO_TAGS}
                value={tag}
                onChange={(next) => {
                  if (next !== null) setTag(next);
                }}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field
            label="Hangi açıdan"
            hint="Önce ve sonra, aynı açıdan olanlarla yan yana gelir."
          >
            {({ id }) => (
              <Select<string>
                id={id}
                label="Hangi açıdan"
                placeholder="Seçin"
                options={angles.map((each) => ({
                  value: each.code,
                  label: each.label,
                }))}
                value={angle}
                onChange={setAngle}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/** Fotoğraflar: before and after side by side by angle, then every photo and paper. */
const ClientPhotos = ({
  client,
}: {
  readonly client: string;
}): ReactElement => {
  const { call, term } = useEngine();
  const { documents } = useSalon();
  const [round, setRound] = useState(0);
  const [isAdding, setAdding] = useState(false);
  const load = useLoad(
    () =>
      Promise.all([
        call<Compared>("attachments.compare", { client }),
        call<readonly Signed[]>("documents.ofClient", { client }),
      ]),
    [client, round]
  );
  const pairs = (load.data?.[0].pairs ?? []).filter(
    ({ before, after }) => before !== null || after !== null
  );
  const isAllowed = (load.data?.[1] ?? []).some(
    ({ status, photoKeep }) => status === "signed" && photoKeep
  );
  return (
    <>
      {load.data !== null && !isAllowed && (
        <Alert tone="warning">
          {`Bu ${term("client").toLocaleLowerCase("tr-TR")} fotoğraf izni vermedi. Çekmeden önce Formlar'dan fotoğraf iznini imzalatın.`}
        </Alert>
      )}
      <ContentCard
        title="Önce ve sonra"
        testId="photo-compare"
        actions={
          <WriteButton
            type="button"
            variant={UIVariant.SECONDARY}
            size={UISize.SMALL}
            onClick={() => setAdding(true)}
          >
            Fotoğraf ekle
          </WriteButton>
        }
      >
        {pairs.length === 0 ? (
          <p className="salon-note">
            Önce ve sonra fotoğraflarını aynı açıdan ekleyince burada yan yana
            durur.
          </p>
        ) : (
          <Comparison
            label="Önce ve sonra"
            fields={[]}
            sides={[
              { id: "before", title: "Önce", values: {} },
              { id: "after", title: "Sonra", values: {} },
            ]}
            media={pairs.map((pair) => ({
              id: pair.angle ?? pair.label,
              label: pair.label,
              items: [
                <Photo
                  key="before"
                  document={pair.before}
                  label={`Önce, ${pair.label}`}
                />,
                <Photo
                  key="after"
                  document={pair.after}
                  label={`Sonra, ${pair.label}`}
                />,
              ],
            }))}
          />
        )}
      </ContentCard>
      <ContentCard>
        <AttachmentPanel
          key={round}
          api={documents}
          entity={entityOf(client)}
          title="Bütün fotoğraflar ve belgeler"
          hasOpenButton
          isAddPrimary={false}
          canAddWithoutFile={false}
        />
      </ContentCard>
      {isAdding && (
        <AddPhotos
          client={client}
          angles={load.data?.[0].angles ?? []}
          onClose={() => setAdding(false)}
          onAdded={() => {
            setAdding(false);
            setRound((value) => value + 1);
          }}
        />
      )}
    </>
  );
};

type FormChoice = {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
};

/** Formlar: what was signed, each printed as it was signed, and the ones to sign now. */
const ClientForms = ({ client }: { readonly client: string }): ReactElement => {
  const { call, print, term, lower } = useEngine();
  const navigation = useNavigation<Route>();
  const [isChoosing, setChoosing] = useState(false);
  const [taking, setTaking] = useState<Signed | null>(null);
  const signed = useLoad(
    () => call<readonly Signed[]>("documents.ofClient", { client }),
    [client]
  );
  return (
    <>
      <TableCard
        title="Formlar"
        toolbar={
          <WriteButton
            type="button"
            variant={UIVariant.SECONDARY}
            onClick={() => setChoosing(true)}
          >
            Form imzalat
          </WriteButton>
        }
      >
        <DataTable<Signed>
          label="Formlar"
          rows={[...(signed.data ?? [])]}
          getRowKey={(row) => row.id}
          isLoading={signed.isLoading && signed.data === null}
          error={signed.error}
          emptyMessage="Henüz imzalanmış form yok."
          onRowActivate={(row) => print({ output: "consent", record: row.id })}
          columns={closedColumns<Signed>("final", [
            {
              key: "name",
              label: "Form",
              isAlwaysVisible: true,
              render: (row) =>
                row.service === null
                  ? row.name
                  : `${row.name} (${row.service})`,
            },
            {
              key: "at",
              label: "İmza",
              render: (row) => formatDateTime(row.signedAt),
            },
            { key: "signer", label: "İmzalayan", render: (row) => row.signer },
            {
              key: "state",
              label: "Durum",
              render: (row) =>
                row.status === "withdrawn" ? (
                  <StatusBadge tone="neutral">İzin geri alındı</StatusBadge>
                ) : row.outcome === "postponed" ? (
                  <StatusBadge tone="warning">Ertelendi</StatusBadge>
                ) : (
                  <StatusBadge tone="success">
                    {row.isOnPaper ? "Kâğıtta imzalı" : "İmzalandı"}
                  </StatusBadge>
                ),
            },
            {
              key: "actions",
              srLabel: "İşlemler",
              isPrintHidden: true,
              render: (row) => (
                <span className="salon-actions salon-actions--row">
                  <WriteButton
                    isWrite={false}
                    type="button"
                    variant={UIVariant.SECONDARY}
                    size={UISize.XSMALL}
                    onClick={(event) => {
                      event.stopPropagation();
                      return print({ output: "consent", record: row.id });
                    }}
                  >
                    Yazdır
                  </WriteButton>
                  {row.status === "signed" && (
                    <WriteButton
                      type="button"
                      variant={UIVariant.GHOST}
                      size={UISize.XSMALL}
                      onClick={(event) => {
                        event.stopPropagation();
                        setTaking(row);
                      }}
                    >
                      İzni geri al
                    </WriteButton>
                  )}
                </span>
              ),
            },
          ])}
        />
      </TableCard>
      {isChoosing && (
        <ChooseForm
          onClose={() => setChoosing(false)}
          onChosen={(form, service) => {
            // The client's page stays open behind the form's: nothing waits on it.
            setChoosing(false);
            navigation.navigate({
              view: "sign",
              form,
              client,
              ...(service === null ? {} : { service }),
            });
          }}
        />
      )}
      {taking !== null && (
        <ConfirmDialog
          isOpen
          variant="destructive"
          title={`“${taking.name}” izni geri alınsın mı?`}
          description={`İmzalı belge kayıtta durur; ${lower("client")} için bu izin artık geçerli sayılmaz.`}
          confirmLabel="İzni geri al"
          onClose={() => setTaking(null)}
          onConfirm={async () => {
            if (
              await act(() =>
                call("documents.withdraw", { signing: taking.id })
              )
            ) {
              toast.success(`${term("client")} izni geri aldı.`);
              setTaking(null);
              signed.reload();
            }
          }}
        />
      )}
    </>
  );
};

/** Which form is signed; one that informs of a service asks which. */
const ChooseForm = ({
  onClose,
  onChosen,
}: {
  readonly onClose: () => void;
  readonly onChosen: (form: string, service: string | null) => void;
}): ReactElement => {
  const { call, term } = useEngine();
  const [form, setForm] = useState<string | null>(null);
  const [service, setService] = useState<string | null>(null);
  const load = useLoad(
    () =>
      Promise.all([
        readAll<FormChoice>(call, "documents.form:list"),
        readAll<{ id: string; name: string }>(call, "catalog.service:list", {
          filters: { active: true },
        }),
      ]),
    []
  );
  const forms = load.data?.[0] ?? [];
  const isOfService =
    forms.find(({ id }) => id === form)?.kind === "info_consent";
  const isReady = form !== null && (!isOfService || service !== null);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Form imzalat"
      submitLabel="Formu aç"
      reads={[load]}
      {...(isReady
        ? {}
        : {
            isSubmitDisabled: true,
            submitDisabledReason:
              forms.length === 0
                ? `Önce ${term("client.plural")} › Formlar'dan form ekleyin.`
                : "Formu seçin.",
          })}
      onSubmit={() => {
        if (form !== null) onChosen(form, isOfService ? service : null);
      }}
      size="compact"
      testId="choose-form"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="Form" isRequired>
            {({ id }) => (
              <Select<string>
                id={id}
                label="Form"
                placeholder="Seçin"
                options={forms.map((each) => ({
                  value: each.id,
                  label: `${each.name} · ${FORM_KINDS.find(({ value }) => value === each.kind)?.label ?? ""}`,
                }))}
                value={form}
                onChange={setForm}
              />
            )}
          </Field>
        </FormGridItem>
        {isOfService && (
          <FormGridItem span={12}>
            <Field label={term("service")} isRequired>
              {({ id }) => (
                <Select<string>
                  id={id}
                  label={term("service")}
                  placeholder="Seçin"
                  options={(load.data?.[1] ?? []).map((each) => ({
                    value: each.id,
                    label: each.name,
                  }))}
                  value={service}
                  onChange={setService}
                />
              )}
            </Field>
          </FormGridItem>
        )}
      </FormGrid>
    </WriteFormDialog>
  );
};

export { ClientForms, ClientPhotos, createDocuments };
