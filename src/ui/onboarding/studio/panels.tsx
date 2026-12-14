import { useId, type CSSProperties, type Dispatch } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CLOTH_COLORS,
  FACIAL_HAIR,
  facialHairOf,
  HAIR_COLORS,
  SKIN_TONE_COUNT,
  withFacialHair,
  type Character,
} from '../../../content/character';
import { NAME_RULES } from '../../../content/names';
import { SKIN_TONES } from '../../../content/pedestrians';
import { LOOKS, type ColorSlot, type Look } from '../../../content/studio';
import { formatNumber } from '../../i18n';
import { RadioGroup, type RadioItem } from './controls';
import { HairIcon, OutfitIcon } from './icons';
import {
  cardOf,
  coversHair,
  hairStylesOf,
  isOneColour,
  lookOf,
  nameMessageKey,
  outfitsOf,
  type NameCheck,
  type StudioAction,
} from './model';

type Rgb = readonly [number, number, number];

const css = (c: Rgb): string => `rgb(${Math.round(c[0] * 255)} ${Math.round(c[1] * 255)} ${Math.round(c[2] * 255)})`;

/** Colours the figures and head icons are drawn in (CSS variables read by `OutfitIcon` / `HairIcon`). */
export function figureVars(c: Character): CSSProperties {
  const top = CLOTH_COLORS[c.top] ?? CLOTH_COLORS[0];
  const bottom = isOneColour(c.outfit) ? top : (CLOTH_COLORS[c.bottom] ?? CLOTH_COLORS[0]);
  const vars: Record<string, string> = {
    '--stu-skin': css(SKIN_TONES[c.skin] ?? SKIN_TONES[0] ?? [0.8, 0.62, 0.5]),
    '--stu-hair': css(HAIR_COLORS[c.hairColor] ?? HAIR_COLORS[0] ?? [0.1, 0.1, 0.1]),
    '--stu-top': css(top ?? [0.5, 0.5, 0.5]),
    '--stu-bottom': css(bottom ?? [0.5, 0.5, 0.5]),
    '--stu-shoes': css(CLOTH_COLORS[c.shoes] ?? CLOTH_COLORS[0] ?? [0.1, 0.1, 0.1]),
  };
  return vars as CSSProperties;
}

interface PanelProps {
  readonly character: Character;
  readonly dispatch: Dispatch<StudioAction>;
}

function swatchItems(colors: readonly Rgb[], labelOf: (n: number) => string): readonly RadioItem<number>[] {
  return colors.map((color, i) => ({
    value: i,
    label: labelOf(i + 1),
    content: <span className="stu-swatch-dot" style={{ background: css(color) }} />,
  }));
}

function Section({
  title,
  children,
  id,
}: {
  readonly title: string;
  readonly children: React.ReactNode;
  readonly id?: string;
}) {
  return (
    <section className="stu-section">
      <h3 className="stu-section-title" id={id}>
        {title}
      </h3>
      {children}
    </section>
  );
}

export interface IdentityProps extends PanelProps {
  readonly check: NameCheck;
  readonly showProblem: boolean;
  readonly onBlurName: () => void;
  readonly nameRef: React.RefObject<HTMLInputElement | null>;
}

export function IdentityPanel({ character: c, dispatch, check, showProblem, onBlurName, nameRef }: IdentityProps) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const messageId = useId();
  const problem = showProblem && !check.ok ? check.reason : null;
  const look = lookOf(c.outfit);
  return (
    <div className="stu-stack">
      <Section title={t('creator.name')}>
        <div className={`stu-field${problem ? ' is-invalid' : ''}`}>
          <input
            ref={nameRef}
            className="stu-input"
            data-testid="creator-name"
            value={c.name}
            maxLength={NAME_RULES.max}
            autoComplete="off"
            autoCapitalize="words"
            spellCheck={false}
            enterKeyHint="done"
            placeholder={t('creator.namePlaceholder')}
            aria-label={t('creator.name')}
            aria-invalid={problem !== null}
            aria-describedby={messageId}
            onChange={(e) => dispatch({ type: 'name', name: e.target.value })}
            onBlur={onBlurName}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
          <span className="stu-counter" aria-hidden="true">
            {t('studio.counter', { n: formatNumber(c.name.length, lang), max: formatNumber(NAME_RULES.max, lang) })}
          </span>
        </div>
        <p id={messageId} className={`stu-message${problem ? ' is-error' : ''}`} role={problem ? 'alert' : undefined}>
          {problem ? t(nameMessageKey(problem)) : t('studio.nameHint')}
        </p>
      </Section>

      <Section title={t('studio.look.label')}>
        <RadioGroup
          label={t('studio.look.label')}
          className="stu-looks"
          itemClassName="stu-look"
          value={look}
          onChange={(v: Look) => dispatch({ type: 'look', look: v })}
          items={LOOKS.map((l) => ({
            value: l,
            label: t(`studio.look.${l}`),
            testId: `creator-look-${l}`,
            content: (
              <>
                <span className="stu-look-art" style={figureVars(c)}>
                  <HairIcon style={l === 'man' ? 'short' : 'long'} />
                </span>
                <span className="stu-look-name">{t(`studio.look.${l}`)}</span>
              </>
            ),
          }))}
        />
      </Section>

      <Section title={t('creator.skin')}>
        <RadioGroup
          label={t('creator.skin')}
          className="stu-swatches stu-skins"
          itemClassName="stu-swatch stu-swatch-lg"
          value={c.skin}
          onChange={(skin) => dispatch({ type: 'patch', patch: { skin }, key: 'skin', at: Date.now() })}
          items={swatchItems(SKIN_TONES.slice(0, SKIN_TONE_COUNT), (n) =>
            t('studio.skinTone', { n: formatNumber(n, lang), total: formatNumber(SKIN_TONE_COUNT, lang) }),
          )}
        />
      </Section>
    </div>
  );
}

export function AppearancePanel({ character: c, dispatch }: PanelProps) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const look = lookOf(c.outfit);
  const covered = coversHair(c.outfit);
  const at = (): number => Date.now();
  return (
    <div className="stu-stack">
      {covered && (
        <p className="stu-note" role="note" data-testid="creator-hair-note">
          <span className="stu-note-mark" aria-hidden="true" />
          {t(`studio.hairCovered.${c.outfit}`)}
        </p>
      )}
      <Section title={t('creator.hair')}>
        <RadioGroup
          label={t('creator.hair')}
          className="stu-cards stu-hairs"
          itemClassName="stu-card stu-hair-card"
          value={c.hair}
          disabled={covered}
          onChange={(hair) => dispatch({ type: 'patch', patch: { hair }, key: 'hair', at: at() })}
          items={hairStylesOf(look).map((h) => ({
            value: h,
            label: t(`creator.hairStyles.${h}`),
            testId: `creator-hair-${h}`,
            content: (
              <>
                <span className="stu-card-art" style={figureVars(c)}>
                  <HairIcon style={h} />
                </span>
                <span className="stu-card-name">{t(`creator.hairStyles.${h}`)}</span>
              </>
            ),
          }))}
        />
      </Section>
      <Section title={t('creator.hairColor')}>
        <RadioGroup
          label={t('creator.hairColor')}
          className="stu-swatches"
          itemClassName="stu-swatch"
          value={c.hairColor}
          disabled={covered}
          onChange={(hairColor) => dispatch({ type: 'patch', patch: { hairColor }, key: 'hairColor', at: at() })}
          items={swatchItems(HAIR_COLORS, (n) =>
            t('creator.swatch', { label: t('creator.hairColor'), n: formatNumber(n, lang) }),
          )}
        />
      </Section>
      {look === 'man' && (
        <Section title={t('creator.facialHair')}>
          <RadioGroup
            label={t('creator.facialHair')}
            className="stu-cards stu-choices"
            itemClassName="stu-card"
            testId="creator-facial-hair"
            value={facialHairOf(c)}
            onChange={(f) => {
              const { moustache, beard } = withFacialHair(c, f);
              dispatch({ type: 'patch', patch: { moustache, beard }, key: 'facialHair', at: at() });
            }}
            items={FACIAL_HAIR.map((f) => ({
              value: f,
              label: t(`creator.facialHairs.${f}`),
              testId: `creator-facial-hair-${f}`,
              content: <span className="stu-card-name">{t(`creator.facialHairs.${f}`)}</span>,
            }))}
          />
        </Section>
      )}
    </div>
  );
}

/** Names of `REALISTIC_HUMANS.builds`, slim to heavy (the saved `build` index). */
const BUILDS = ['slim', 'average', 'heavy'] as const;

const SLOT_FIELD: Readonly<Record<ColorSlot, 'top' | 'bottom' | 'shoes'>> = {
  top: 'top',
  bottom: 'bottom',
  shoes: 'shoes',
};

export function ClothingPanel({ character: c, dispatch }: PanelProps) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const look = lookOf(c.outfit);
  const card = cardOf(c.outfit);
  return (
    <div className="stu-stack">
      <Section title={t('creator.outfit')}>
        <RadioGroup
          label={t('creator.outfit')}
          className="stu-cards stu-outfits"
          itemClassName="stu-card stu-outfit-card"
          value={c.outfit}
          onChange={(outfit) => dispatch({ type: 'outfit', outfit })}
          items={outfitsOf(look).map((o) => ({
            value: o.outfit,
            label: t(`creator.outfits.${o.outfit}`),
            testId: `creator-outfit-${o.outfit}`,
            content: (
              <>
                <span className="stu-card-art stu-card-figure" style={figureVars(c)}>
                  <OutfitIcon silhouette={o.silhouette} />
                </span>
                <span className="stu-card-name">{t(`creator.outfits.${o.outfit}`)}</span>
              </>
            ),
          }))}
        />
      </Section>
      <Section title={t('studio.colours')}>
        {card.slots.map((slot) => {
          const field = SLOT_FIELD[slot];
          const label = slot === 'top' && card.oneColour ? t('studio.colour') : t(`creator.${slot}`);
          return (
            <div className="stu-colour-row" key={slot}>
              <span className="stu-row-label" id={`stu-row-${slot}`}>
                {label}
              </span>
              <RadioGroup
                label={label}
                className="stu-swatches"
                itemClassName="stu-swatch"
                value={c[field]}
                onChange={(v) => dispatch({ type: 'patch', patch: { [field]: v }, key: field, at: Date.now() })}
                items={swatchItems(CLOTH_COLORS, (n) => t('creator.swatch', { label, n: formatNumber(n, lang) }))}
              />
            </div>
          );
        })}
        {card.oneColour && <p className="stu-message">{t('studio.oneColour')}</p>}
      </Section>
      <Section title={t('creator.build')}>
        <RadioGroup
          label={t('creator.build')}
          className="stu-cards stu-choices"
          itemClassName="stu-card"
          testId="creator-build"
          value={c.build}
          onChange={(build) => dispatch({ type: 'patch', patch: { build }, key: 'build', at: Date.now() })}
          items={BUILDS.map((b, i) => ({
            value: i,
            label: t(`creator.builds.${b}`),
            testId: `creator-build-${b}`,
            content: <span className="stu-card-name">{t(`creator.builds.${b}`)}</span>,
          }))}
        />
      </Section>
    </div>
  );
}
