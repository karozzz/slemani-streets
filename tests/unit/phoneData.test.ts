import { describe, expect, it } from 'vitest';
import { STORY_CHAPTERS } from '../../src/content/missions';
import { phoneContacts, phoneMessages } from '../../src/ui/features/phone/phoneData';

describe('phone messages and contacts', () => {
  const [ch1, ch2] = STORY_CHAPTERS;

  it('a new game has one invitation from the first chapter contact and knows only them', () => {
    const msgs = phoneMessages([]);
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ textKey: 'phone.msgNext', titleKey: ch1?.titleKey });
    expect(phoneContacts([]).map((c) => c.id)).toEqual([ch1?.giver]);
  });

  it('lists the next invitation first, then thanks for finished chapters, latest first', () => {
    if (!ch1 || !ch2) throw new Error('story too short');
    const msgs = phoneMessages([ch1.id, ch2.id]);
    expect(msgs[0]?.textKey).toBe('phone.msgNext');
    expect(msgs.slice(1).map((m) => m.titleKey)).toEqual([ch2.titleKey, ch1.titleKey]);
    const contacts = phoneContacts([ch1.id, ch2.id]).map((c) => c.id);
    expect(contacts).toContain(ch1.giver);
    expect(contacts).toContain(ch2.giver);
  });

  it('the finished story has no invitation and never lists the rival crew boss', () => {
    const all = STORY_CHAPTERS.map((m) => m.id);
    expect(phoneMessages(all).every((m) => m.textKey === 'phone.msgDone')).toBe(true);
    expect(phoneContacts(all).some((c) => c.id === 'tofan')).toBe(false);
  });
});
