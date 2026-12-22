import { useEngine, useLoad } from "@handijitcom/app-kit/program-react";
import { Combobox, Field } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import type { Named, Page } from "../kit";

/** A product picked by its name or barcode. */
const ProductField = ({
  value,
  onChange,
  error,
}: {
  readonly value: Named | null;
  readonly onChange: (product: Named | null) => void;
  readonly error?: string | undefined;
}): ReactElement => {
  const { call, term } = useEngine();
  const [search, setSearch] = useState("");
  const page = useLoad(
    () =>
      call<Page<Named>>("catalog.product:list", {
        ...(search === "" ? {} : { search }),
        limit: 20,
      }),
    [search]
  );
  const rows = page.data?.rows ?? [];
  const options = [
    ...(value === null || rows.some(({ id }) => id === value.id)
      ? []
      : [value]),
    ...rows,
  ].map(({ id, name }) => ({ value: id, label: name }));
  return (
    <Field label={term("product")} isRequired error={error}>
      {({ id, ...aria }) => (
        <Combobox<string>
          {...aria}
          id={id}
          label={term("product")}
          options={options}
          value={value?.id ?? null}
          onChange={(picked) => {
            const row = options.find((each) => each.value === picked);
            onChange(
              row === undefined ? null : { id: row.value, name: row.label }
            );
          }}
          onSearch={setSearch}
          isLoading={page.isLoading}
          labels={{
            placeholder: "Seçin",
            searchPlaceholder: "Ürün adı ya da barkod",
            emptyMessage: "Bulunamadı.",
            clearLabel: "Seçimi kaldır",
          }}
        />
      )}
    </Field>
  );
};

export { ProductField };
