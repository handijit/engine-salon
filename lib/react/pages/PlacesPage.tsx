import { ListPage, useNavigation } from "@handijitcom/app-kit/react";
import { useEngine } from "@handijitcom/app-kit/program-react";
import type { ReactElement } from "react";

import { useSalon } from "../context";
import { PlaceList, ValueList } from "../lists";
import type { PlacesTab, Route } from "../routes";

/** Yer ve cihazlar: the chairs, rooms and devices, and the skin types a device suits. */
const PlacesPage = ({
  tab = "places",
}: {
  readonly tab?: PlacesTab;
}): ReactElement => {
  const { term } = useEngine();
  const { program } = useSalon();
  const navigation = useNavigation<Route>();
  return (
    <ListPage
      title={term("resource.plural")}
      tabs={{
        items: [
          { id: "places", label: term("resource.plural") },
          ...(program.shows("skinTypes")
            ? [{ id: "skin-types", label: term("eligibilityTag.plural") }]
            : []),
        ],
        activeId: tab,
        onChange: (id) =>
          navigation.replace({ view: "places", tab: id as PlacesTab }),
      }}
      panel={
        tab === "places" ? (
          <PlaceList />
        ) : (
          <ValueList record="eligibility_tag" term="eligibilityTag" />
        )
      }
      testId="places"
    />
  );
};

export { PlacesPage };
