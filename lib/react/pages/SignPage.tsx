import {
  PatternState,
  SignatureField,
  useNavigation,
  useOnScreen,
  Wizard,
} from "@handijitcom/app-kit/react";
import type { FormRead } from "@handijitcom/app-kit/react";
import { useEngine, useLoad } from "@handijitcom/app-kit/program-react";
import type { Field as FormField } from "@handijitcom/domain-dynamic-form";
import { FormFill, useFormFill } from "@handijitcom/domain-dynamic-form/react";
import {
  Checkbox,
  ChipGroup,
  Field,
  FormGrid,
  FormGridItem,
  Input,
  toast,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { useWizardSave } from "../kit";
import type { ClientRow } from "../kit";
import type { Route } from "../routes";

type Form = {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly body: string | null;
  readonly isHealth: boolean;
  readonly fields: readonly FormField[];
};
type SignRoute = Extract<Route, { readonly view: "sign" | "visit-sign" }>;

const OUTCOMES = [
  { value: "suitable", label: "Uygun" },
  { value: "postponed", label: "Ertelendi" },
];

const Signing = ({
  route,
  form,
  client,
  reads,
}: {
  readonly route: SignRoute;
  readonly form: Form;
  readonly client: ClientRow;
  /** What the form and the client came by. */
  readonly reads: readonly FormRead[];
}): ReactElement => {
  const { call, print, term, lower } = useEngine();
  const navigation = useNavigation<Route>();
  const isOnScreen = useOnScreen();
  const fill = useFormFill({ fields: form.fields });
  const [healthConsent, setHealthConsent] = useState(false);
  const [outcome, setOutcome] = useState<string | null>(null);
  const [photoKeep, setPhotoKeep] = useState(false);
  const [photoPublish, setPhotoPublish] = useState(false);
  const [signerName, setSignerName] = useState(client.name);
  const [guardianName, setGuardianName] = useState("");
  const [signature, setSignature] = useState<string | null>(null);
  const save = useWizardSave([
    "outcome",
    "signerName",
    "guardianName",
    "photoPublish",
  ]);
  const back = (): void => {
    if (route.view === "visit-sign")
      navigation.navigate({ view: "appointment", id: route.appointment });
    else
      navigation.navigate({ view: "client", id: route.client, tab: "forms" });
  };
  const sign = async (): Promise<void> => {
    let record = "";
    await save.attempt(async () => {
      const { id } = await call<{ id: string }>("documents.sign", {
        form: form.id,
        client: client.id,
        appointment: route.view === "visit-sign" ? route.appointment : null,
        service: route.service ?? null,
        answers: fill.values,
        healthConsent,
        outcome: form.isHealth ? outcome : null,
        photoKeep,
        photoPublish,
        signerName,
        guardianName,
        signature,
      });
      record = id;
    });
    toast.success(`${form.name} kaydedildi.`, {
      action: {
        label: "Yazdır",
        onClick: () => void print({ output: "consent", record }),
      },
    });
    if (isOnScreen()) back();
  };
  const render = (): ReactElement => (
    <>
      {form.body !== null && <p className="salon-body-text">{form.body}</p>}
      {form.fields.length > 0 && <FormFill form={fill} />}
      <FormGrid>
        {form.isHealth && (
          <>
            <FormGridItem span={12}>
              <Checkbox
                label={`${term("client")} sağlık bilgilerinin saklanmasına ayrıca izin verdi`}
                hint="İzin yoksa yanıtlar saklanmaz; yalnız sonuç kalır."
                checked={healthConsent}
                onChange={(event) => setHealthConsent(event.target.checked)}
              />
            </FormGridItem>
            <FormGridItem span={12}>
              <Field
                label="Sonuç"
                isRequired
                error={save.fieldError("outcome")}
              >
                {(props) => (
                  <ChipGroup<string>
                    {...props}
                    label="Sonuç"
                    options={OUTCOMES}
                    value={outcome}
                    onChange={setOutcome}
                  />
                )}
              </Field>
            </FormGridItem>
          </>
        )}
        {form.kind === "photo_permission" && (
          <FormGridItem span={12}>
            <Checkbox
              label="Fotoğrafların kayıtta saklanmasına izin verdi"
              checked={photoKeep || photoPublish}
              onChange={(event) => setPhotoKeep(event.target.checked)}
            />
            <Checkbox
              label="Fotoğrafların yayımlanmasına da izin verdi"
              checked={photoPublish}
              {...(save.fieldError("photoPublish") === undefined
                ? {}
                : { error: save.fieldError("photoPublish") as string })}
              onChange={(event) => setPhotoPublish(event.target.checked)}
            />
          </FormGridItem>
        )}
        <FormGridItem span={6}>
          <Field
            label="İmzalayan"
            isRequired
            error={save.fieldError("signerName")}
          >
            {(props) => (
              <Input
                {...props}
                value={signerName}
                onChange={(event) => setSignerName(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field
            label="Veli ya da vasi"
            hint={`${term("client")} 18 yaşından küçükse yazın.`}
            error={save.fieldError("guardianName")}
          >
            {(props) => (
              <Input
                {...props}
                value={guardianName}
                onChange={(event) => setGuardianName(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <SignatureField
            label="İmza"
            hint={`Boş bırakırsanız ${lower("client")} yazdırılan kâğıdı elle imzalar.`}
            onChange={setSignature}
          />
        </FormGridItem>
      </FormGrid>
    </>
  );
  return (
    <Wizard
      title={`${form.name} · ${client.name}`}
      steps={[
        {
          id: "sign",
          label: form.name,
          render,
          validate: () =>
            fill.check() === null ? "İşaretli alanları doldurun." : null,
        },
      ]}
      finishLabel={signature === null ? "Kaydet" : "İmzalandı olarak kaydet"}
      isDirty={fill.isDirty || signature !== null}
      reads={reads}
      onFinish={sign}
      onCancel={back}
      testId="sign"
    />
  );
};

/** Form imzala, one screen: the text, the questions, the consents, the names and the signature. */
const SignPage = ({ route }: { readonly route: SignRoute }): ReactElement => {
  const { call } = useEngine();
  const load = useLoad(
    () =>
      Promise.all([
        call<Form>("documents.form.fields", { form: route.form }),
        call<ClientRow>("party.client:get", route.client),
      ]),
    [route.form, route.client]
  );
  return (
    <PatternState
      isLoading={load.data === null}
      error={load.error}
      onRetry={load.reload}
    >
      {load.data !== null && (
        <Signing
          route={route}
          form={load.data[0]}
          client={load.data[1]}
          reads={[load]}
        />
      )}
    </PatternState>
  );
};

export { SignPage };
