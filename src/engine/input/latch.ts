/** How a held action (sprint, aim, crouch) follows its button (comfort setting, G19). */
export type LatchMode = 'hold' | 'toggle';

/**
 * Whether the action is on after this step. `hold`: exactly while the button is held. `toggle`: each fresh press
 * (`pressed`, the down edge) flips it; holding does nothing more.
 */
export function latch(mode: LatchMode, on: boolean, pressed: boolean, held: boolean): boolean {
  return mode === 'hold' ? held : pressed ? !on : on;
}
