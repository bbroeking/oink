// The card flow's sensory contract, shared by the native hook
// (useCardSensory.ts) and its web build (useCardSensory.web.ts) so the two
// platform files cannot drift apart.
export type CardSensoryCue = "pickup" | "tear" | "reveal" | "receipt" | "inspect";

export interface CardSensoryOptions {
  soundEnabled: boolean;
  hapticsEnabled: boolean;
  reduceMotion: boolean;
  active: boolean;
}
