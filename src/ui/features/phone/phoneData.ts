import { GIVERS, STORY_CHAPTERS, giverById } from '../../../content/missions';

/** A text in the Messages app: from a story contact, about a chapter (a key + its title key). */
export interface PhoneMessage {
  readonly id: string;
  readonly fromKey: string;
  readonly textKey: 'phone.msgDone' | 'phone.msgNext';
  readonly titleKey: string;
}

/**
 * Messages, newest first: an invitation from the next chapter's contact, then a thank-you from the contact of every
 * finished chapter (latest first). Pure: derived from the finished mission ids.
 */
export function phoneMessages(completed: readonly string[]): PhoneMessage[] {
  const done = new Set(completed);
  const out: PhoneMessage[] = [];
  const next = STORY_CHAPTERS.find((m) => !done.has(m.id));
  const nextGiver = next ? giverById(next.giver) : undefined;
  if (next && nextGiver) {
    out.push({ id: `next_${next.id}`, fromKey: nextGiver.nameKey, textKey: 'phone.msgNext', titleKey: next.titleKey });
  }
  for (let i = STORY_CHAPTERS.length - 1; i >= 0; i--) {
    const m = STORY_CHAPTERS[i];
    const giver = m && done.has(m.id) ? giverById(m.giver) : undefined;
    if (m && giver)
      out.push({ id: `done_${m.id}`, fromKey: giver.nameKey, textKey: 'phone.msgDone', titleKey: m.titleKey });
  }
  return out;
}

/** Contacts: the story's people the player has met (givers of finished chapters, plus the next one's). */
export function phoneContacts(completed: readonly string[]): Array<{ id: string; nameKey: string }> {
  const done = new Set(completed);
  const met = new Set<string>();
  for (const m of STORY_CHAPTERS) {
    met.add(m.giver);
    if (!done.has(m.id)) break;
  }
  return GIVERS.filter((g) => met.has(g.id)).map((g) => ({ id: g.id, nameKey: g.nameKey }));
}
