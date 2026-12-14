import { describe, expect, it } from 'vitest';
import { isPhoneCall } from '../../src/game/systems/Missions';

const player = { x: 0, y: 0, z: 0 };
const BEYOND = 15;

describe('isPhoneCall', () => {
  it('is in person when the speaker is close', () => {
    expect(isPhoneCall('shilan', null, { x: 5, y: 0.5, z: 5 }, player, BEYOND)).toBe(false);
  });
  it('is a call when the speaker is far', () => {
    expect(isPhoneCall('shilan', null, { x: 40, y: 0, z: 0 }, player, BEYOND)).toBe(true);
  });
  it('is in person at exactly the limit', () => {
    expect(isPhoneCall('shilan', null, { x: BEYOND, y: 0, z: 0 }, player, BEYOND)).toBe(false);
  });
  it('is never a call for the companion, however far the position says', () => {
    expect(isPhoneCall('mam_rahim', 'mam_rahim', { x: 90, y: 0, z: 0 }, player, BEYOND)).toBe(false);
    expect(isPhoneCall('mam_rahim', 'mam_rahim', null, player, BEYOND)).toBe(false);
  });
  it('is never a call for the player', () => {
    expect(isPhoneCall('player', null, null, player, BEYOND)).toBe(false);
  });
  it('is a call when the speaker cannot be located', () => {
    expect(isPhoneCall('tofan', null, null, player, BEYOND)).toBe(true);
  });
  it('is a call on another floor even when directly above', () => {
    expect(isPhoneCall('kak_azad', null, { x: 1, y: 6, z: 0 }, player, BEYOND)).toBe(true);
    expect(isPhoneCall('kak_azad', null, { x: 1, y: 3.5, z: 0 }, player, BEYOND)).toBe(false);
  });
  it('another companion does not exempt a far speaker', () => {
    expect(isPhoneCall('shilan', 'mam_rahim', { x: 50, y: 0, z: 0 }, player, BEYOND)).toBe(true);
  });
});
