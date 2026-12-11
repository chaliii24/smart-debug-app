/**
 * CSS analysis built on PostCSS. Catches syntax errors, unknown properties,
 * duplicate declarations, !important usage and a few mechanical style issues.
 */
import postcss from 'postcss';

const CSS_PROPERTIES = new Set(
  `accent-color align-content align-items align-self alignment-baseline all anchor-name animation
  animation-composition animation-delay animation-direction animation-duration animation-fill-mode
  animation-iteration-count animation-name animation-play-state animation-timing-function
  appearance aspect-ratio backdrop-filter backface-visibility background background-attachment
  background-blend-mode background-clip background-color background-image background-origin
  background-position background-position-x background-position-y background-repeat background-size
  baseline-shift block-size border border-block border-block-color border-block-end
  border-block-end-color border-block-end-style border-block-end-width border-block-start
  border-block-start-color border-block-start-style border-block-start-width border-block-style
  border-block-width border-bottom border-bottom-color border-bottom-left-radius
  border-bottom-right-radius border-bottom-style border-bottom-width border-collapse border-color
  border-end-end-radius border-end-start-radius border-image border-image-outset border-image-repeat
  border-image-slice border-image-source border-image-width border-inline border-inline-color
  border-inline-end border-inline-end-color border-inline-end-style border-inline-end-width
  border-inline-start border-inline-start-color border-inline-start-style border-inline-start-width
  border-inline-style border-inline-width border-left border-left-color border-left-style
  border-left-width border-radius border-right border-right-color border-right-style
  border-right-width border-spacing border-start-end-radius border-start-start-radius border-style
  border-top border-top-color border-top-left-radius border-top-right-radius border-top-style
  border-top-width border-width bottom box-decoration-break box-shadow box-sizing break-after
  break-before break-inside caption-side caret-color clear clip clip-path color color-scheme
  column-count column-fill column-gap column-rule column-rule-color column-rule-style
  column-rule-width column-span column-width columns contain contain-intrinsic-size container
  container-name container-type content content-visibility counter-increment counter-reset counter-set
  cursor direction display dominant-baseline empty-cells field-sizing fill fill-opacity fill-rule
  filter flex flex-basis flex-direction flex-flow flex-grow flex-shrink flex-wrap float flood-color
  flood-opacity font font-family font-feature-settings font-kerning font-language-override
  font-optical-sizing font-palette font-size font-size-adjust font-stretch font-style font-synthesis
  font-variant font-variant-alternates font-variant-caps font-variant-east-asian font-variant-ligatures
  font-variant-numeric font-variant-position font-variation-settings font-weight forced-color-adjust
  gap grid grid-area grid-auto-columns grid-auto-flow grid-auto-rows grid-column grid-column-end
  grid-column-gap grid-column-start grid-gap grid-row grid-row-end grid-row-gap grid-row-start
  grid-template grid-template-areas grid-template-columns grid-template-rows hanging-punctuation
  height hyphenate-character hyphens image-orientation image-rendering inline-size inset inset-block
  inset-block-end inset-block-start inset-inline inset-inline-end inset-inline-start isolation
  justify-content justify-items justify-self left letter-spacing lighting-color line-break line-height
  list-style list-style-image list-style-position list-style-type margin margin-block margin-block-end
  margin-block-start margin-bottom margin-inline margin-inline-end margin-inline-start margin-left
  margin-right margin-top marker marker-end marker-mid marker-start mask mask-border mask-clip
  mask-composite mask-image mask-mode mask-origin mask-position mask-repeat mask-size mask-type
  max-block-size max-height max-inline-size max-width min-block-size min-height min-inline-size
  min-width mix-blend-mode object-fit object-position offset offset-anchor offset-distance offset-path
  offset-position offset-rotate opacity order orphans outline outline-color outline-offset
  outline-style outline-width overflow overflow-anchor overflow-block overflow-clip-margin
  overflow-inline overflow-wrap overflow-x overflow-y overscroll-behavior overscroll-behavior-block
  overscroll-behavior-inline overscroll-behavior-x overscroll-behavior-y padding padding-block
  padding-block-end padding-block-start padding-bottom padding-inline padding-inline-end
  padding-inline-start padding-left padding-right padding-top page page-break-after page-break-before
  page-break-inside paint-order perspective perspective-origin place-content place-items place-self
  pointer-events position print-color-adjust quotes resize right rotate row-gap ruby-align
  ruby-position scale scroll-behavior scroll-margin scroll-margin-block scroll-margin-block-end
  scroll-margin-block-start scroll-margin-bottom scroll-margin-inline scroll-margin-inline-end
  scroll-margin-inline-start scroll-margin-left scroll-margin-right scroll-margin-top scroll-padding
  scroll-padding-block scroll-padding-block-end scroll-padding-block-start scroll-padding-bottom
  scroll-padding-inline scroll-padding-inline-end scroll-padding-inline-start scroll-padding-left
  scroll-padding-right scroll-padding-top scroll-snap-align scroll-snap-stop scroll-snap-type
  scrollbar-color scrollbar-gutter scrollbar-width shape-image-threshold shape-margin shape-outside
  shape-rendering speak stop-color stop-opacity stroke stroke-dasharray stroke-dashoffset
  stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-width tab-size table-layout
  text-align text-align-last text-anchor text-combine-upright text-decoration text-decoration-color
  text-decoration-line text-decoration-skip-ink text-decoration-style text-decoration-thickness
  text-emphasis text-emphasis-color text-emphasis-position text-emphasis-style text-indent
  text-justify text-orientation text-overflow text-rendering text-shadow text-transform text-underline-offset
  text-underline-position text-wrap text-wrap-mode text-wrap-style top touch-action transform
  transform-box transform-origin transform-style transition transition-behavior transition-delay
  transition-duration transition-property transition-timing-function translate unicode-bidi
  user-select vertical-align visibility white-space white-space-collapse widows width will-change
  word-break word-spacing word-wrap writing-mode z-index zoom
  composes compose-with`.split(/\s+/)
);

const VENDOR_PREFIX = /^-(?:webkit|moz|ms|o)-/i;

function humanize(property) {
  return property.replace(/-/g, ' ');
}

function declarationFix(declaration, nextValue) {
  const start = declaration.source?.start?.offset;
  const end = declaration.source?.end?.offset;
  if (typeof start !== 'number' || typeof end !== 'number') return null;
  const between = declaration.raws?.between ?? ': ';
  const important = declaration.important ? ' !important' : '';
  return {
    range: [start, end],
    text: `${declaration.prop}${between}${nextValue}${important}`,
  };
}

export function analyzeCss({ content }) {
  const diagnostics = [];
  let root;

  try {
    root = postcss.parse(content, { from: undefined });
  } catch (error) {
    return [
      {
        ruleId: 'css-parse-error',
        errorType: 'CSS syntax',
        severity: 'error',
        description: error.reason ?? (error instanceof Error ? error.message : String(error)),
        explanation:
          'PostCSS could not parse this stylesheet. Invalid syntax can invalidate every rule that follows it.',
        line: error.line ?? 1,
        column: error.column ?? 1,
        confidence: 0.97,
        fix: null,
      },
    ];
  }

  root.walkDecls((declaration) => {
    const property = declaration.prop.toLowerCase();
    const line = declaration.source?.start?.line ?? 1;
    const column = declaration.source?.start?.column ?? 1;

    if (!property.startsWith('--') && !VENDOR_PREFIX.test(property)) {
      if (!CSS_PROPERTIES.has(property) && !/^\$|@|#\{/.test(property)) {
        diagnostics.push({
          ruleId: 'unknown-css-property',
          errorType: 'CSS',
          severity: 'info',
          description: `Unknown CSS property "${declaration.prop}".`,
          explanation:
            'The browser will ignore this declaration. Check the spelling; if it is a new or vendor-specific property, ignore this hint.',
          line,
          column,
          confidence: 0.55,
          fix: null,
        });
      }
    }

    if (declaration.important) {
      diagnostics.push({
        ruleId: 'css-important',
        errorType: 'Maintainability',
        severity: 'info',
        description: '!important overrides the cascade.',
        explanation:
          'Repeated !important usage makes styles harder to override and usually hides a specificity problem. Prefer more specific selectors or layers.',
        line,
        column,
        confidence: 0.7,
        fix: null,
      });
    }

    const value = declaration.value.trim();
    const zeroWithUnit = /^0(?:px|em|rem|ex|ch|vh|vw|vmin|vmax|cm|mm|in|pt|pc|q|%)$/i.exec(value);
    if (zeroWithUnit) {
      diagnostics.push({
        ruleId: 'css-zero-unit',
        errorType: 'Code quality',
        severity: 'info',
        description: `Zero value "${value}" does not need a unit.`,
        explanation: '0 is the same in every unit, so the unit is noise. Write 0 instead.',
        line,
        column,
        confidence: 0.95,
        fix: declarationFix(declaration, '0'),
      });
    }

    if (/^#[0-9a-z]+$/i.test(value) && !/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)) {
      diagnostics.push({
        ruleId: 'invalid-hex-color',
        errorType: 'CSS',
        severity: 'error',
        description: `Invalid hex colour "${value}".`,
        explanation: 'Hex colours must have 3, 4, 6 or 8 digits. The browser will discard this declaration.',
        line,
        column,
        confidence: 0.95,
        fix: null,
      });
    }

    if (declaration.parent?.type === 'rule') {
      const siblings = declaration.parent.nodes ?? [];
      const earlier = siblings.find(
        (node) =>
          node.type === 'decl' &&
          node !== declaration &&
          node.prop.toLowerCase() === property &&
          node.value.trim() !== value &&
          (node.source?.start?.offset ?? 0) < (declaration.source?.start?.offset ?? 0)
      );
      if (earlier) {
        diagnostics.push({
          ruleId: 'duplicate-css-property',
          errorType: 'Bug risk',
          severity: 'warning',
          description: `"${declaration.prop}" is declared more than once in this rule.`,
          explanation:
            'The later declaration wins, which often means an intended value is being silently overridden. Remove the duplicate or merge the values.',
          line,
          column,
          confidence: 0.8,
          fix: null,
        });
      }
    }
  });

  root.walkRules((rule) => {
    if (rule.nodes?.length === 0) {
      const parentName = rule.parent?.type === 'atrule' ? String(rule.parent.name).toLowerCase() : '';
      if (!parentName.includes('keyframes')) {
        diagnostics.push({
          ruleId: 'empty-css-rule',
          errorType: 'Code quality',
          severity: 'info',
          description: `Empty rule "${rule.selector}".`,
          explanation: 'The rule has no declarations and can be removed.',
          line: rule.source?.start?.line ?? 1,
          column: rule.source?.start?.column ?? 1,
          confidence: 0.9,
          fix: null,
        });
      }
    }
  });

  return diagnostics;
}

export { CSS_PROPERTIES, humanize };
