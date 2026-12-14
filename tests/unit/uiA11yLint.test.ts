/**
 * Static UI lint: every button / form field in the React overlay has an accessible name, and UI CSS uses logical
 * properties for side-dependent layout so ckb/ar (RTL) mirror correctly.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const UI = join(__dirname, '../../src/ui');

function walk(dir: string, ext: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? walk(p, ext) : p.endsWith(ext) ? [p] : [];
  });
}

const NAME_ATTRS = ['aria-label', 'aria-labelledby', 'title'];

function attrNames(el: ts.JsxOpeningLikeElement): Set<string> {
  const names = new Set<string>();
  for (const a of el.attributes.properties) {
    if (ts.isJsxAttribute(a)) names.add(a.name.getText());
    // A spread may carry the name; trust it rather than guess.
    else names.add('...');
  }
  return names;
}

function unnamedControls(file: string): string[] {
  const src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const bad: string[] = [];
  const insideLabel = (n: ts.Node): boolean => {
    for (let p = n.parent; p; p = p.parent) {
      if (ts.isJsxElement(p) && p.openingElement.tagName.getText() === 'label') return true;
    }
    return false;
  };
  const visit = (n: ts.Node): void => {
    const opening = ts.isJsxElement(n) ? n.openingElement : ts.isJsxSelfClosingElement(n) ? n : null;
    if (opening) {
      const tag = opening.tagName.getText();
      const attrs = attrNames(opening);
      const named = attrs.has('...') || NAME_ATTRS.some((a) => attrs.has(a));
      const line = src.getLineAndCharacterOfPosition(opening.getStart()).line + 1;
      // <Trans components={{ x: <button /> }}> fills the children from the translation.
      const transSlot = ts.findAncestor(n, (p) => ts.isJsxAttribute(p) && p.name.getText() === 'components');
      if (tag === 'button' && !named && !transSlot) {
        const hasContent = ts.isJsxElement(n) && n.children.some((c) => !ts.isJsxText(c) || c.text.trim() !== '');
        if (!hasContent) bad.push(`${file}:${line} <button> without text or aria-label`);
      }
      if ((tag === 'input' || tag === 'select' || tag === 'textarea') && !named) {
        const hidden = opening.attributes.properties.some(
          (a) => ts.isJsxAttribute(a) && a.name.getText() === 'type' && a.initializer?.getText() === "'hidden'",
        );
        if (!hidden && !attrs.has('id') && !insideLabel(n)) bad.push(`${file}:${line} <${tag}> without a label`);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(src);
  return bad;
}

/** Physical side properties; `left`/`right` positioning is allowed only where a comment marks it physical on purpose. */
const PHYSICAL =
  /^\s*(margin|padding|border)-(left|right)\b|^\s*text-align:\s*(left|right)\b|^\s*float:\s*(left|right)\b/;

describe('UI static lint', () => {
  it('every button and form field has an accessible name', () => {
    expect(walk(UI, '.tsx').flatMap(unnamedControls)).toEqual([]);
  });

  it('UI CSS uses logical margin/padding/border/text-align', () => {
    const bad = walk(UI, '.css').flatMap((f) =>
      readFileSync(f, 'utf8')
        .split('\n')
        .flatMap((l, i) => (PHYSICAL.test(l) ? [`${f}:${i + 1} ${l.trim()}`] : [])),
    );
    expect(bad).toEqual([]);
  });
});
