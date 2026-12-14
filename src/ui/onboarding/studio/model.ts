import {
  CLOTH_COLORS,
  CharacterSchema,
  DEFAULT_CHARACTER,
  HAIR_COLORS,
  SKIN_TONE_COUNT,
  type Character,
  type HairStyle,
  type PlayerOutfit,
} from '../../../content/character';
import { NAME_RULES, isNameAllowed } from '../../../content/names';
import {
  HAIR_OPTIONS,
  OUTFIT_CARDS,
  STUDIO_TUNING,
  type ColorSlot,
  type Look,
  type OutfitCard,
} from '../../../content/studio';

/** Pure logic of the character studio: looks and outfits, name checks, the randomizer and the undo history. */

export type Rng = () => number;

export function cardOf(outfit: PlayerOutfit): OutfitCard {
  const card = OUTFIT_CARDS.find((c) => c.outfit === outfit);
  if (!card) throw new Error(`no studio card for outfit ${outfit}`);
  return card;
}

export function lookOf(outfit: PlayerOutfit): Look {
  return cardOf(outfit).look;
}

/** Whether the realistic-cast outfits are offered (ADR-045: only while `?chars=real` is on). */
let realisticOutfits = false;
export function offerRealisticOutfits(on: boolean): void {
  realisticOutfits = on;
}

export function outfitsOf(look: Look): readonly OutfitCard[] {
  return OUTFIT_CARDS.filter((c) => c.look === look && (realisticOutfits || !c.realistic));
}

/** The first outfit of a look (the default after choosing that look). */
export function defaultOutfit(look: Look): PlayerOutfit {
  const first = outfitsOf(look)[0];
  if (!first) throw new Error(`no outfit for look ${look}`);
  return first.outfit;
}

export function hairStylesOf(look: Look): readonly HairStyle[] {
  return HAIR_OPTIONS[look].map((o) => o.style);
}

/** Hijab and abaya cover the hair: hair style and colour have no effect. */
export function coversHair(outfit: PlayerOutfit): boolean {
  return cardOf(outfit).coversHair;
}

/** Rank u choxa and the abaya are one colour top to bottom. */
export function isOneColour(outfit: PlayerOutfit): boolean {
  return cardOf(outfit).oneColour;
}

export function hasSlot(outfit: PlayerOutfit, slot: ColorSlot): boolean {
  return cardOf(outfit).slots.includes(slot);
}

/** The hair style kept if the look offers it, otherwise the look's first style. */
function validHair(look: Look, hair: HairStyle): HairStyle {
  const styles = hairStylesOf(look);
  return styles.includes(hair) ? hair : (styles[0] ?? 'short');
}

/** Puts a character into an outfit: hair stays valid for the look and only men keep a moustache or beard. */
export function withOutfit(c: Character, outfit: PlayerOutfit): Character {
  const look = lookOf(outfit);
  const man = look === 'man';
  return { ...c, outfit, hair: validHair(look, c.hair), moustache: man && c.moustache, beard: man && c.beard };
}

/** Switches look: the look's default outfit, same colours and skin, a hair style the look offers. */
export function switchLook(c: Character, look: Look): Character {
  return lookOf(c.outfit) === look ? c : withOutfit(c, defaultOutfit(look));
}

/** The starting character of a look. */
export function defaultCharacter(look: Look, name: string): Character {
  return switchLook({ ...DEFAULT_CHARACTER, name }, look);
}

function pickIndex(count: number, rng: Rng): number {
  return Math.min(count - 1, Math.floor(rng() * count));
}

function pickWeighted<T>(items: readonly T[], weight: (item: T) => number, rng: Rng): T {
  const total = items.reduce((sum, item) => sum + weight(item), 0);
  let at = rng() * total;
  for (const item of items) {
    at -= weight(item);
    if (at < 0) return item;
  }
  const last = items[items.length - 1];
  if (last === undefined) throw new Error('nothing to pick from');
  return last;
}

/** A random character inside one look (outfit, hair, skin, colours); the name is kept as given. Always valid. */
export function randomCharacter(look: Look, name: string, rng: Rng): Character {
  const card = pickWeighted(outfitsOf(look), (o) => o.weight, rng);
  const hair = pickWeighted(HAIR_OPTIONS[look], (o) => o.weight, rng).style;
  const skin = pickIndex(SKIN_TONE_COUNT, rng);
  const hairColor = pickIndex(HAIR_COLORS.length, rng);
  const moustache = look === 'man' && rng() < STUDIO_TUNING.moustacheChance;
  const beard = moustache && rng() < STUDIO_TUNING.beardChance;
  const build = pickIndex(3, rng);
  const top = pickIndex(CLOTH_COLORS.length, rng);
  const bottom = pickIndex(CLOTH_COLORS.length, rng);
  const shoes = pickIndex(CLOTH_COLORS.length, rng);
  const built = CharacterSchema.parse({
    name: DEFAULT_CHARACTER.name,
    outfit: card.outfit,
    skin,
    hair,
    hairColor,
    moustache,
    beard,
    build,
    top,
    bottom,
    shoes,
  });
  return { ...built, name };
}

export type NameProblem = 'empty' | 'tooShort' | 'tooLong' | 'badChars' | 'blocked';
export type NameCheck =
  { readonly ok: true; readonly name: string } | { readonly ok: false; readonly reason: NameProblem };

/** Checks a typed name the way the schema and the server do, but says what is wrong. */
export function checkName(raw: string): NameCheck {
  const name = raw.trim();
  if (name.length === 0) return { ok: false, reason: 'empty' };
  if (name.length < NAME_RULES.min) return { ok: false, reason: 'tooShort' };
  if (name.length > NAME_RULES.max) return { ok: false, reason: 'tooLong' };
  if (!CharacterSchema.shape.name.safeParse(name).success) return { ok: false, reason: 'badChars' };
  if (!isNameAllowed(name)) return { ok: false, reason: 'blocked' };
  return { ok: true, name };
}

export function nameMessageKey(reason: NameProblem): string {
  return `studio.nameProblem.${reason}`;
}

/** Name for the live preview while the typed one is empty or invalid. */
export function previewOf(c: Character): Character {
  const check = checkName(c.name);
  return { ...c, name: check.ok ? check.name : DEFAULT_CHARACTER.name };
}

export interface StudioState {
  readonly character: Character;
  /** Earlier looks, newest last. The name is not part of the history. */
  readonly history: readonly Character[];
  /** The control changed last and when, so a run of changes to it is one undo step. */
  readonly lastEdit: { readonly key: string; readonly at: number } | null;
}

export type StudioAction =
  | { readonly type: 'name'; readonly name: string }
  | {
      readonly type: 'patch';
      readonly patch: Partial<Omit<Character, 'name' | 'outfit'>>;
      readonly key: string;
      readonly at: number;
    }
  | { readonly type: 'outfit'; readonly outfit: PlayerOutfit }
  | { readonly type: 'look'; readonly look: Look }
  | { readonly type: 'replace'; readonly character: Character }
  | { readonly type: 'undo' };

export function initialState(): StudioState {
  return { character: { ...DEFAULT_CHARACTER, name: '' }, history: [], lastEdit: null };
}

/** Same look, ignoring the name. */
export function sameLook(a: Character, b: Character): boolean {
  return (
    a.outfit === b.outfit &&
    a.skin === b.skin &&
    a.hair === b.hair &&
    a.hairColor === b.hairColor &&
    a.moustache === b.moustache &&
    a.beard === b.beard &&
    a.build === b.build &&
    a.top === b.top &&
    a.bottom === b.bottom &&
    a.shoes === b.shoes
  );
}

/** Adds an undo step (dropping the oldest beyond the cap). */
export function pushHistory(
  history: readonly Character[],
  c: Character,
  cap: number = STUDIO_TUNING.historyCap,
): Character[] {
  const next = [...history, c];
  return next.length > cap ? next.slice(next.length - cap) : next;
}

/** Takes the newest undo step: the remaining history and the character to go back to; null when empty. */
export function popHistory(history: readonly Character[]): { history: Character[]; character: Character } | null {
  const character = history[history.length - 1];
  return character === undefined ? null : { history: history.slice(0, -1), character };
}

function commit(state: StudioState, next: Character, edit: StudioState['lastEdit']): StudioState {
  if (sameLook(state.character, next)) return { ...state, character: next };
  const coalesce =
    edit !== null &&
    state.lastEdit !== null &&
    state.lastEdit.key === edit.key &&
    edit.at - state.lastEdit.at < STUDIO_TUNING.coalesceMs;
  return {
    character: next,
    history: coalesce ? state.history : pushHistory(state.history, state.character),
    lastEdit: edit,
  };
}

export function studioReducer(state: StudioState, action: StudioAction): StudioState {
  switch (action.type) {
    case 'name':
      return { ...state, character: { ...state.character, name: action.name } };
    case 'patch':
      return commit(state, { ...state.character, ...action.patch }, { key: action.key, at: action.at });
    case 'outfit':
      return commit(state, withOutfit(state.character, action.outfit), null);
    case 'look':
      return commit(state, switchLook(state.character, action.look), null);
    case 'replace':
      return commit(state, { ...action.character, name: state.character.name }, null);
    case 'undo': {
      const popped = popHistory(state.history);
      if (!popped) return state;
      return {
        character: { ...popped.character, name: state.character.name },
        history: popped.history,
        lastEdit: null,
      };
    }
  }
}
