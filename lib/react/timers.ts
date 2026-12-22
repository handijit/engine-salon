import { useEngine } from "@handijitcom/app-kit/program-react";
import { useEffect, useRef } from "react";

/** A waiting step whose time is over (`calendar.timers.due`). */
type DueStep = {
  readonly step: string;
  readonly appointment: string;
  readonly name: string;
  readonly stepName: string;
};

const EVERY = 30_000;

/** Two short notes, so that the one at the chair hears it. */
const ring = (): void => {
  const audio = new AudioContext();
  const volume = audio.createGain();
  volume.gain.value = 0.15;
  volume.connect(audio.destination);
  for (const [at, pitch] of [
    [0, 880],
    [0.25, 1175],
  ] as const) {
    const note = audio.createOscillator();
    note.frequency.value = pitch;
    note.connect(volume);
    note.start(audio.currentTime + at);
    note.stop(audio.currentTime + at + 0.18);
  }
  setTimeout(() => void audio.close(), 1000);
};

/** Says each waiting step whose time is over, once, over any screen. */
const useTimers = (
  isOn: boolean,
  onDue: (steps: readonly DueStep[]) => void
): void => {
  const { call } = useEngine();
  const said = useRef(new Set<string>());
  const tell = useRef(onDue);
  useEffect(() => {
    tell.current = onDue;
  });
  useEffect(() => {
    if (!isOn) return;
    const look = async (): Promise<void> => {
      const due = await call<readonly DueStep[]>("calendar.timers.due");
      const fresh = due.filter(({ step }) => !said.current.has(step));
      for (const { step } of fresh) said.current.add(step);
      if (fresh.length === 0) return;
      ring();
      tell.current(fresh);
    };
    // The next look tries again; a screen that cannot read says so itself.
    const run = (): void => void look().catch(() => undefined);
    run();
    const timer = setInterval(run, EVERY);
    return () => clearInterval(timer);
  }, [call, isOn]);
};

export { useTimers };
