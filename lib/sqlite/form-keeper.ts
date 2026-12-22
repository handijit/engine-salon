import type {
  AnswersInput,
  Field,
  ResponseDetail,
  TemplateId,
} from "@handijitcom/domain-dynamic-form";
import { fromFormFields, toFormFields } from "@handijitcom/engine-salon";
import type { FormFieldRow } from "@handijitcom/engine-salon";

import type { SalonWorld } from "./world";

/** The forms' and the cards' fields over domain-dynamic-form: a save is a new revision. */
type FormKeeper = {
  /** Keeps the fields under a template; answers its id. */
  readonly keep: (
    templateId: string | null,
    name: string,
    kind: string,
    rows: readonly FormFieldRow[]
  ) => { readonly id: string; readonly isChanged: boolean };
  readonly rowsOf: (templateId: string) => readonly FormFieldRow[];
  readonly fieldsOf: (templateId: string) => readonly Field[];
  readonly remove: (templateId: string) => void;
  /** Fills a form of a client, or changes one that was filled; every required field answered. */
  readonly answer: (input: {
    readonly template: string;
    readonly response: string | null;
    readonly client: string;
    readonly values: Readonly<Record<string, unknown>>;
  }) => string;
  readonly read: (responseId: string) => ResponseDetail;
};

const CLIENT_TYPE = "salon.client";

const createFormKeeper = ({
  services,
}: Pick<SalonWorld, "services">): FormKeeper => {
  const { templates, responses } = services.forms;
  const need = (id: string) =>
    templates.get(id as TemplateId) as NonNullable<
      ReturnType<typeof templates.get>
    >;
  const inForce = (id: string) =>
    templates.latestRevision(id as TemplateId) as NonNullable<
      ReturnType<typeof templates.latestRevision>
    >;
  return {
    keep: (templateId, name, kind, rows) => {
      const draft = templateId === null ? null : need(templateId);
      const fields = toFormFields(rows);
      const isChanged =
        draft === null ||
        JSON.stringify(rows) !== JSON.stringify(fromFormFields(draft.fields));
      if (draft !== null && !isChanged && draft.name === name)
        return { id: draft.id, isChanged };
      const saved = templates.save({
        id: draft?.id ?? null,
        ...(draft === null ? {} : { version: draft.version }),
        code: draft?.code ?? name,
        name,
        kind,
        targetType: CLIENT_TYPE,
        fields,
      });
      templates.publish(saved.id, saved.version);
      return { id: saved.id, isChanged };
    },
    rowsOf: (templateId) => fromFormFields(need(templateId).fields),
    fieldsOf: (templateId) => inForce(templateId).fields,
    remove: (templateId) => {
      const { id, version } = need(templateId);
      templates.remove(id, version);
    },
    answer: ({ template, response, client, values }) => {
      const stored =
        response === null
          ? null
          : (responses.get(response as never) as ResponseDetail);
      const saved = responses.save(
        stored?.revisionId ?? inForce(template).id,
        values as AnswersInput,
        {
          target: { type: CLIENT_TYPE, id: client },
          ...(stored === null
            ? {}
            : { id: stored.id, version: stored.version }),
        }
      );
      // An unfilled required field refuses the whole save, named by its field.
      const { version } = responses.complete(saved.id, saved.version);
      responses.reopen(saved.id, version);
      return saved.id;
    },
    read: (responseId) => responses.get(responseId as never) as ResponseDetail,
  };
};

export type { FormKeeper };
export { createFormKeeper };
