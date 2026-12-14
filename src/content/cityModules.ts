/**
 * Feature modules switched off in this city: their places (food stalls, homes, race routes, workshop yards, the
 * teahouse, bazaar shop and museum rooms, the day list's sights) were placed in Erbil and wait for Slemani spots.
 * An absent module hides its stat rows, milestones, list tasks, phone app and tips.
 */
export const MODULES_OFF: ReadonlySet<string> = new Set([
  'bazaarShop',
  'dayList',
  'food',
  'homes',
  'museum',
  'races',
  'teahouse',
  'workshop',
]);
