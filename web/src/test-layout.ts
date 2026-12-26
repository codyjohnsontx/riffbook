import { onTestFinished } from 'vitest';

/** Whether a media query holds on a screen of this size. It knows the width and height limits, which is all these sheets use. */
function holds(query: string, width: number, height: number) {
  return query.split(',').some((part) => {
    const limits = Array.from(part.matchAll(/\((min|max)-(width|height): (\d+)px\)/g));
    return (
      limits.length > 0 &&
      limits.every(([, limit, side, px]) => {
        const size = side === 'width' ? width : height;
        return limit === 'min' ? size >= Number(px) : size <= Number(px);
      })
    );
  });
}

/**
 * The rules of style sheets that hold on a screen of this size. jsdom has no screen, so the media rules that hold are
 * picked here, and so are the rules for a box of a width: every box the sheets ask the width of counts as `boxWidth` wide.
 */
function rulesAt(css: string, width: number, height: number, boxWidth?: number) {
  const style = document.head.appendChild(document.createElement('style'));
  style.textContent = css;
  const rules = Array.from(style.sheet!.cssRules).flatMap((rule) => {
    if (rule instanceof CSSMediaRule) {
      return holds(rule.media.mediaText, width, height) ? Array.from(rule.cssRules, (inner) => inner.cssText) : [];
    }
    if (rule instanceof CSSContainerRule && boxWidth !== undefined) {
      return holds(rule.conditionText, boxWidth, height) ? Array.from(rule.cssRules, (inner) => inner.cssText) : [];
    }
    return [rule.cssText];
  });
  style.remove();
  return rules;
}

/**
 * Applies style sheets as on a screen of this size, for one test. With `boxWidth`, the rules that
 * depend on the width of a box and not of the screen are applied as for a box that wide.
 */
export function applyLayout(css: string, width: number, height: number, boxWidth?: number) {
  const style = document.head.appendChild(document.createElement('style'));
  style.textContent = rulesAt(css, width, height, boxWidth).join('\n');
  onTestFinished(() => style.remove());
}
