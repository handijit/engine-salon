/**
 * The engine's own main-side channels. The preload writes the same names itself, so that it stays
 * one small file; a test holds the two equal.
 */
const SALON_BRIDGE_CHANNELS = Object.freeze({
  /** A call of the photos' and papers' panel (`createAttachmentClient`): method and arguments. */
  attachments: "attachments:call",
} as const);

export { SALON_BRIDGE_CHANNELS };
