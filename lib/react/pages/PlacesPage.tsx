import { Page, useNavigation } from "@handijitcom/app-kit/react";
import { useEngine } from "@handijitcom/app-kit/program-react";
import { StatusTabs } from "@handijitcom/ui";
import type { ReactElement } from "react";

import { PlaceList, ValueList } from "../lists";
import type { PlacesTab, Route } from "../routes";

/** Yer ve cihazlar: the chairs, rooms and devices, and the skin types a device suits. */
const PlacesPage = ({
  tab = "places",
}: {
  readonly tab?: PlacesTab;
}): ReactElement => {
  const { term } = useEngine();
  const navigation = useNavigation<Route>();
  return (
    <Page
      title={term("resource.plural")}
      layout="scroll"
      toolbar={
        <StatusTabs
          ariaLabel={term("resource.plural")}
          items={[
            { id: "places", label: term("resource.plural") },
            { id: "skin-types", label: term("eligibilityTag.plural") },
          ]}
          activeId={tab}
          onChange={(id) =>
            navigation.replace({ view: "places", tab: id as PlacesTab })
          }
        />
      }
      testId="places"
    >
      {tab === "places" ? (
        <PlaceList />
      ) : (
        <ValueList record="eligibility_tag" term="eligibilityTag" />
      )}
    </Page>
  );
};

export { PlacesPage };
