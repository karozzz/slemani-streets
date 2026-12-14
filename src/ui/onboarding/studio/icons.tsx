import type { Silhouette } from '../../../content/studio';
import type { HairStyle } from '../../../content/character';

/** Small drawings for the studio: outfit silhouettes, head icons and interface glyphs. Colours come from CSS variables. */

const LEFT_SHOE = 'M17 90 H31 V96 Q31 98 29 98 H19 Q17 98 17 96 Z';
const RIGHT_SHOE = 'M33 90 H47 V96 Q47 98 45 98 H35 Q33 98 33 96 Z';
const LEGS = 'M19 54 H31 V91 H19 Z M33 54 H45 V91 H33 Z';

function Head({ children }: { readonly children?: React.ReactNode }) {
  return (
    <>
      <path className="stu-skin" d="M29 20 H35 V27 H29 Z" />
      <circle className="stu-skin" cx="32" cy="14" r="8" />
      {children}
    </>
  );
}

function Shoes() {
  return (
    <>
      <path className="stu-shoes" d={LEFT_SHOE} />
      <path className="stu-shoes" d={RIGHT_SHOE} />
    </>
  );
}

const DRAWINGS: Readonly<Record<Silhouette, () => React.ReactNode>> = {
  casual: () => (
    <>
      <path className="stu-bottom" d={LEGS} />
      <Shoes />
      <path className="stu-skin" d="M11 40 L8 58 L14 59 L17 45 Z M53 40 L56 58 L50 59 L47 45 Z" />
      <path
        className="stu-top"
        d="M20 26 Q32 22 44 26 L47 56 L17 56 Z M20 26 L11 40 L17 45 L23 34 Z M44 26 L53 40 L47 45 L41 34 Z"
      />
      <Head />
    </>
  ),
  tracksuit: () => (
    <>
      <path className="stu-bottom" d={LEGS} />
      <path className="stu-trim-line" d="M21 58 V89 M43 58 V89" />
      <Shoes />
      <circle className="stu-skin" cx="13" cy="58" r="3.6" />
      <circle className="stu-skin" cx="51" cy="58" r="3.6" />
      <path
        className="stu-top"
        d="M20 26 Q32 22 44 26 L47 56 L17 56 Z M20 26 L10 52 L16 55 L24 34 Z M44 26 L54 52 L48 55 L40 34 Z"
      />
      <path className="stu-trim-line" d="M32 24 V56" />
      <Head />
    </>
  ),
  suit: () => (
    <>
      <path className="stu-bottom" d="M19 62 H31 V91 H19 Z M33 62 H45 V91 H33 Z" />
      <Shoes />
      <circle className="stu-skin" cx="13" cy="60" r="3.6" />
      <circle className="stu-skin" cx="51" cy="60" r="3.6" />
      <path
        className="stu-top"
        d="M19 26 Q32 22 45 26 L48 66 L16 66 Z M19 26 L10 54 L16 57 L24 34 Z M45 26 L54 54 L48 57 L40 34 Z"
      />
      <path className="stu-shirt" d="M26 24 L38 24 L32 46 Z" />
      <path className="stu-tie" d="M31 30 H33 L34.5 44 L32 49 L29.5 44 Z" />
      <path className="stu-trim-line" d="M26 24 L32 46 L38 24" />
      <Head />
    </>
  ),
  rank_choxa: () => (
    <>
      <path className="stu-top" d="M16 56 H48 L53 91 H34 L32 72 L30 91 H11 Z" />
      <Shoes />
      <circle className="stu-skin" cx="12" cy="56" r="3.6" />
      <circle className="stu-skin" cx="52" cy="56" r="3.6" />
      <path
        className="stu-top"
        d="M20 26 Q32 22 44 26 L47 52 L17 52 Z M20 26 L9 50 L15 54 L24 34 Z M44 26 L55 50 L49 54 L40 34 Z"
      />
      <path className="stu-sash" d="M16 48 H48 V57 H16 Z" />
      <path className="stu-trim-line" d="M20 52.5 H44" />
      <Head>
        <path className="stu-wrap" d="M23 12 Q24 2 32 2 Q40 2 41 12 Q43 17 40 20 H24 Q21 17 23 12 Z" />
        <path className="stu-trim-line" d="M25 10 Q32 6 39 10 M24 14 Q32 10 40 14" />
      </Head>
    </>
  ),
  modern: () => (
    <>
      <path className="stu-hair" d="M23 12 Q23 3 32 3 Q41 3 41 12 L43 36 H21 Z" />
      <path className="stu-bottom" d="M21 52 H31 V91 H21 Z M33 52 H43 V91 H33 Z" />
      <Shoes />
      <circle className="stu-skin" cx="14" cy="55" r="3.2" />
      <circle className="stu-skin" cx="50" cy="55" r="3.2" />
      <path
        className="stu-top"
        d="M22 26 Q32 23 42 26 L44 54 Q32 57 20 54 Z M22 26 L13 48 L18 51 L25 34 Z M42 26 L51 48 L46 51 L39 34 Z"
      />
      <Head>
        <path className="stu-hair" d="M24 14 Q24 5 32 5 Q40 5 40 14 Q36 9 32 9 Q28 9 24 14 Z" />
      </Head>
    </>
  ),
  hijab: () => (
    <>
      <path className="stu-bottom" d="M21 70 H31 V91 H21 Z M33 70 H43 V91 H33 Z" />
      <Shoes />
      <circle className="stu-skin" cx="13" cy="62" r="3.2" />
      <circle className="stu-skin" cx="51" cy="62" r="3.2" />
      <path className="stu-top" d="M32 3 C22 3 20 13 21 21 L15 37 Q32 44 49 37 L43 21 C44 13 42 3 32 3 Z" />
      <ellipse className="stu-skin" cx="32" cy="15" rx="5.6" ry="7.2" />
      <path
        className="stu-top"
        d="M19 34 Q32 29 45 34 L49 76 H15 Z M19 34 L11 58 L17 61 L25 42 Z M45 34 L53 58 L47 61 L39 42 Z"
      />
    </>
  ),
  kras: () => (
    <>
      <path className="stu-hair" d="M23 12 Q23 3 32 3 Q41 3 41 12 L43 38 H21 Z" />
      <path className="stu-shoes" d="M16 92 H28 V97 H16 Z M36 92 H48 V97 H36 Z" />
      <circle className="stu-skin" cx="13" cy="57" r="3.2" />
      <circle className="stu-skin" cx="51" cy="57" r="3.2" />
      <path
        className="stu-top"
        d="M22 26 Q32 23 42 26 L46 52 L56 93 H8 L18 52 Z M22 26 L11 52 L17 55 L25 34 Z M42 26 L53 52 L47 55 L39 34 Z"
      />
      <path className="stu-vest" d="M22 27 L30 31 L29 68 L17 68 Z M42 27 L34 31 L35 68 L47 68 Z" />
      <path className="stu-trim-line" d="M32 30 V92" />
      <Head>
        <path className="stu-hair" d="M24 14 Q24 5 32 5 Q40 5 40 14 Q36 9 32 9 Q28 9 24 14 Z" />
      </Head>
    </>
  ),
  abaya: () => (
    <>
      <path className="stu-shoes" d="M18 94 H30 V98 H18 Z M34 94 H46 V98 H34 Z" />
      <circle className="stu-skin" cx="12" cy="74" r="3.2" />
      <circle className="stu-skin" cx="52" cy="74" r="3.2" />
      <path className="stu-top" d="M32 3 C22 3 20 13 21 21 L15 37 Q32 44 49 37 L43 21 C44 13 42 3 32 3 Z" />
      <ellipse className="stu-skin" cx="32" cy="15" rx="5.6" ry="7.2" />
      <path
        className="stu-top"
        d="M19 34 Q32 29 45 34 L54 95 H10 Z M19 34 L8 72 L16 76 L25 46 Z M45 34 L56 72 L48 76 L39 46 Z"
      />
    </>
  ),
};

/** Standing figure of an outfit, dressed in the current colours (set `--stu-*` variables on an ancestor). */
export function OutfitIcon({ silhouette }: { readonly silhouette: Silhouette }) {
  return (
    <svg className="stu-figure" viewBox="0 0 64 100" aria-hidden="true" focusable="false">
      {DRAWINGS[silhouette]()}
    </svg>
  );
}

const CAP = 'M13.5 23 Q14 6 24 6 Q34 6 34.5 23 Q29 12 24 12 Q19 12 13.5 23 Z';

/** Hair drawn behind the head and neck, per style. */
const HAIR_BEHIND: Partial<Record<HairStyle, string>> = {
  long: 'M10 46 Q6 7 24 5 Q42 7 38 46 Z',
  bob: 'M11 35 Q6 8 24 5 Q42 8 37 35 Q31 32 24 33 Q17 32 11 35 Z',
  ponytail: 'M33 12 Q43 16 41 36 Q38 29 35 22 Z',
  braid: 'M32 22 Q39 28 37 46 L32.5 46 Q35 32 31 25 Z',
};

/** Hair drawn over the forehead and crown, per style. */
const HAIR_FRONT: Partial<Record<HairStyle, string>> = {
  short: 'M13.5 22 Q11 6 24 6 Q37 6 34.5 22 Q31 13 24 13 Q17 13 13.5 22 Z',
  long: CAP,
  bob: CAP,
  ponytail: CAP,
  braid: CAP,
  bun: CAP,
  sidepart: 'M13.5 23 Q10 7 24 6 Q38 6 34.5 22 Q33 14 26 11 Q19 13 13.5 23 Z',
  full: 'M12 24 Q8 4 24 4.5 Q40 4 36 24 Q32 11.5 24 11.5 Q16 11.5 12 24 Z',
  buzz: 'M13.5 21 Q13 8 24 8 Q35 8 34.5 21 Q31 14.5 24 14.5 Q17 14.5 13.5 21 Z',
  elder: 'M13.5 23 Q10 6 25 5.5 Q39 6 34.5 22 Q35 15 29 12 Q20 10 15 19 Z',
};

/** Head and shoulders showing a hair style on the current skin and hair colours. */
export function HairIcon({ style }: { readonly style: HairStyle }) {
  const behind = HAIR_BEHIND[style];
  const front = HAIR_FRONT[style];
  return (
    <svg className="stu-head" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path className="stu-top" d="M5 48 Q7 37 24 37 Q41 37 43 48 Z" />
      {behind && <path className="stu-hair" d={behind} />}
      <path className="stu-skin" d="M20 30 H28 V38 H20 Z" />
      <ellipse className="stu-skin" cx="24" cy="22" rx="10" ry="12" />
      {style === 'bun' && <circle className="stu-hair" cx="24" cy="5.5" r="5" />}
      {front && <path className="stu-hair" d={front} />}
      {style === 'none' && <path className="stu-hair-faint" d="M14 18 Q24 4 34 18" />}
    </svg>
  );
}

type GlyphName = 'dice' | 'undo' | 'reset' | 'turn' | 'person' | 'face' | 'shirt' | 'check' | 'scarf';

const GLYPHS: Readonly<Record<GlyphName, string>> = {
  dice: 'M6 3 H18 A3 3 0 0 1 21 6 V18 A3 3 0 0 1 18 21 H6 A3 3 0 0 1 3 18 V6 A3 3 0 0 1 6 3 Z M8.5 8.5 h.01 M15.5 8.5 h.01 M12 12 h.01 M8.5 15.5 h.01 M15.5 15.5 h.01',
  undo: 'M9 14 L4 9 L9 4 M4 9 H14 A6 6 0 0 1 14 21 H9',
  reset: 'M3 12 A9 9 0 1 0 6 5.3 M3 3 V9 H9',
  turn: 'M21 12 A9 9 0 1 1 18 5.3 M21 3 V9 H15',
  person: 'M12 12 A4 4 0 1 0 12 4 A4 4 0 0 0 12 12 M4 21 C4 17 8 15 12 15 C16 15 20 17 20 21',
  face: 'M12 3 A9 9 0 1 0 12 21 A9 9 0 0 0 12 3 M9 10 V11 M15 10 V11 M8.5 15 C9.5 16.5 10.7 17 12 17 C13.3 17 14.5 16.5 15.5 15',
  shirt: 'M8 3 L3 7 L6 11 L8 10 V21 H16 V10 L18 11 L21 7 L16 3 C14 5 10 5 8 3 Z',
  check: 'M5 12.5 L10 17.5 L19 7',
  scarf:
    'M12 3 C7 3 5 8 5 12 C5 16 7 19 9 21 H15 C17 19 19 16 19 12 C19 8 17 3 12 3 Z M9 12 C9 9.5 10.4 8.5 12 8.5 C13.6 8.5 15 9.5 15 12 C15 14.5 13.6 16 12 16 C10.4 16 9 14.5 9 12 Z',
};

/** 24-unit line glyph; decorative (the control carries the label). */
export function Glyph({ name }: { readonly name: GlyphName }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="100%"
      height="100%"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={GLYPHS[name]} />
    </svg>
  );
}
