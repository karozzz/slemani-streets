/** One frame of a pending get-out: the throttle calls it off, a (nearly) stopped car lets the player out, else brake. */
export function exitStep(speed: number, throttle: number, walkOutSpeed: number): 'cancel' | 'exit' | 'brake' {
  if (throttle > 0.1) return 'cancel';
  return Math.abs(speed) <= walkOutSpeed ? 'exit' : 'brake';
}
