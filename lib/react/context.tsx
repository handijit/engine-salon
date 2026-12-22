import type { AttachmentApi } from "@handijitcom/domain-attachment";
import type { SalonProgramDefinition } from "@handijitcom/engine-salon";
import { createContext, useContext } from "react";

import type { BookingAsk, WalkInAsk } from "./dialogs/booking";
import type { SalonSlots } from "./slots";

/** What every screen of the program reaches beside the engine's calls. */
type Salon = {
  /** The program as the business it was set up for: its menu, its words. */
  readonly program: SalonProgramDefinition;
  readonly slots: SalonSlots;
  /** The clients' photos and papers, kept by main. */
  readonly documents: AttachmentApi;
  /** Grows when a visit is booked over a screen: what it shows is read again. */
  readonly revision: number;
  /** Opens Randevu ver over the open screen. */
  readonly book: (ask?: BookingAsk) => void;
  /** Opens Kapıdan gelen over the open screen. */
  readonly walkIn: (ask?: WalkInAsk) => void;
};

const SalonContext = createContext<Salon | null>(null);

const useSalon = (): Salon => {
  const salon = useContext(SalonContext);
  if (salon === null) throw new Error("useSalon needs SalonProgram above it");
  return salon;
};

export type { Salon };
export { SalonContext, useSalon };
