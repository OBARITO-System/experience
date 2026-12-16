export type WakeState =
  | 'off'
  | 'listening'
  | 'armed'
  | 'unavailable'
  | 'downloadable'
  | 'blocked'
  | 'secure-context';

export type WakeController = {
  readonly enabled: boolean;
  start: (tag: string) => Promise<void>;
  stop: () => void;
};

export function wakeWord(handlers: {
  onCommand: (command: string) => void;
  onState: (state: WakeState) => void;
}): WakeController;

export function wakeCommand(transcript: string): string | undefined;
