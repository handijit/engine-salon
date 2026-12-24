import type { ProgramBridge } from "@handijitcom/app-kit";
import {
  BackupSettings,
  ExportSettings,
  ImportSettings,
  LICENSE_SECTION,
  LicenseSettingsSection,
  SampleSettings,
  useCompanySettings,
  useDocumentChoiceSettings,
  useEngine,
  useLoad,
  useMessageTextSettings,
} from "@handijitcom/app-kit/program-react";
import { SettingsPage, useNavigation } from "@handijitcom/app-kit/react";
import type { SettingsSectionId } from "@handijitcom/app-kit/react";
import {
  ALL_RECORDS,
  isImported,
  MESSAGE_TEXTS,
} from "@handijitcom/engine-salon";
import { Alert } from "@handijitcom/ui";
import type { FC } from "react";

import type { Route } from "../routes";

type SettingsScreenProps = {
  readonly bridge: ProgramBridge;
  readonly section?: SettingsSectionId;
};

/** What the law keeps off a salon's papers: they say "güzellik salonu". */
const FORBIDDEN_NAME = "güzellik merkezi";

const HAS_IMPORT = ALL_RECORDS.some(isImported);

/**
 * Ayarlar: the program itself and nothing of the salon (TASARIM section 2). A record has its menu
 * item, a small list and a rule stand on the page they are about.
 */
const SettingsScreen: FC<SettingsScreenProps> = ({
  bridge,
  section = "company",
}) => {
  const navigation = useNavigation<Route>();
  const { call } = useEngine();
  const company = useCompanySettings();
  // Read again once a save is over.
  const saved = useLoad(
    () => call<{ readonly name?: string } | null>("core.company.get"),
    [company.isSaving]
  );
  const isNameForbidden = (saved.data?.name ?? "")
    .toLocaleLowerCase("tr-TR")
    .includes(FORBIDDEN_NAME);
  const documents = useDocumentChoiceSettings();
  const messages = useMessageTextSettings({ texts: MESSAGE_TEXTS });
  return (
    <SettingsPage
      sections={[
        {
          id: "company",
          ...company,
          content: (
            <>
              {isNameForbidden && (
                <Alert tone="warning">
                  Firma adında “güzellik merkezi” geçiyor. Basılı belgelerde bu
                  söz yazılamaz; ruhsatınızdaki gibi “güzellik salonu” yazın.
                </Alert>
              )}
              {company.content}
            </>
          ),
        },
        { id: "documents", ...documents },
        ...(MESSAGE_TEXTS.length === 0
          ? []
          : [{ id: "messages" as const, ...messages }]),
        {
          id: "transfer",
          content: (
            <>
              {HAS_IMPORT && (
                <ImportSettings
                  onStart={() => navigation.navigate({ view: "import" })}
                />
              )}
              <ExportSettings />
            </>
          ),
        },
        {
          id: "backup",
          content: <BackupSettings bridge={bridge} />,
        },
        { id: "sample", content: <SampleSettings /> },
        {
          id: LICENSE_SECTION,
          content: <LicenseSettingsSection />,
        },
      ]}
      current={section}
      onSelect={(next) =>
        navigation.replace({ view: "settings", section: next })
      }
    />
  );
};

export { SettingsScreen };
