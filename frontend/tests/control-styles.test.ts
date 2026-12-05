/** `controlStyles` draws every native control of the secondary screens on
 *  the kitchen tablet: each of its text/background pairs must reach WCAG AA
 *  under HA light, HA dark and Graphite (orange accent). Colours are read
 *  from the rules themselves and resolved through `tokens.ts`, so a rule
 *  that changes colour is measured, not a constant copied here. */
import { describe, expect, it } from 'vitest';
import { css, LitElement } from 'lit';
import { controlStyles } from '../src/shell/ui/control-styles';
import { tokens } from '../src/shell/ui/tokens';
import { contraste, parseRgb } from '../src/shell/ui/on-color';
import { declarationValue, regleDe, resolveVar, THEMES, variablesSous } from './aides-style';

const SHEET = controlStyles.cssText;
const ALL_THEMES: Record<string, Record<string, string>> = { 'HA light (defaults)': {}, ...THEMES };

/** [selector holding the text colour, selector holding the background,
 *  what the pair is]. `null` background: the control sits on its card. */
const PAIRS: ReadonlyArray<[string, string | null, string]> = [
  [':where(button)', ':where(button)', 'default button'],
  ['.hs-neutral', '.hs-neutral', 'neutral button'],
  ['.hs-primary', '.hs-primary', 'primary button'],
  ['.hs-danger', '.hs-danger', 'danger button'],
  ['.hs-plain', null, 'plain button'],
  [':where(input:not([type="checkbox"], [type="radio"], [type="range"]), select, textarea)',
   ':where(input:not([type="checkbox"], [type="radio"], [type="range"]), select, textarea)', 'field'],
  [':where(input, select, textarea)::placeholder',
   ':where(input:not([type="checkbox"], [type="radio"], [type="range"]), select, textarea)', 'placeholder'],
  ['.hs-field', null, 'field label'],
  ['.hs-secondary', null, 'secondary line'],
  ['.hs-error', null, 'error line'],
  ['.hs-empty', null, 'empty state'],
];

function colour(selector: string, property: string, variables: Record<string, string>) {
  const rule = regleDe(SHEET, selector);
  expect(rule, `no ${selector} rule`).not.toBe('');
  const value = declarationValue(rule, property);
  expect(value, `${selector} declares no ${property}`).not.toBe('');
  return parseRgb(resolveVar(value, variables));
}

describe('controlStyles contrast', () => {
  for (const [theme, overrides] of Object.entries(ALL_THEMES)) {
    for (const [textSelector, backgroundSelector, what] of PAIRS) {
      it(`${what} reaches 4.5:1 under ${theme}`, () => {
        const variables = variablesSous(overrides);
        const text = colour(textSelector, 'color', variables);
        const background = backgroundSelector
          ? colour(backgroundSelector, 'background', variables)
          : parseRgb(resolveVar('var(--hs-surface)', variables));
        expect(text).not.toBeNull();
        expect(background).not.toBeNull();
        expect(contraste(text!, background!)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }

  it('never fills under text with the danger colour', () => {
    for (const selector of ['.hs-danger', '.hs-error']) {
      expect(declarationValue(regleDe(SHEET, selector), 'background') ?? '').not.toContain('--hs-danger');
    }
  });
});

describe('controlStyles on the tablet (Chrome 100)', () => {
  it('gives buttons, fields and rows the 62 px touch target', () => {
    for (const selector of [':where(button)', '.hs-row',
      ':where(input:not([type="checkbox"], [type="radio"], [type="range"]), select, textarea)']) {
      expect(declarationValue(regleDe(SHEET, selector), 'min-height'), selector).toBe('var(--hs-touch)');
    }
  });

  it('uses nothing Chrome 100 lacks, and no physical side', () => {
    for (const absent of [':has(', 'dvh', 'inset', 'color-mix(', '&', 'margin-left', 'margin-right',
      'padding-left', 'padding-right', 'border-left', 'border-right', 'text-align: left', 'text-align: right']) {
      expect(SHEET, absent).not.toContain(absent);
    }
  });

  it('loses to any screen class: element rules carry no specificity', () => {
    // A screen composes [tokens, controlStyles, its own css]: a class of its
    // own must win over the shared element rule without !important.
    class Probe extends LitElement {
      static styles = [tokens, controlStyles, css`.mine { min-height: 20px; }`];
    }
    expect(Probe.styles).toHaveLength(3);
    expect(SHEET).not.toContain('!important');
    expect(SHEET).not.toMatch(/(^|[}\s])button\s*[{,]/);
  });
});
