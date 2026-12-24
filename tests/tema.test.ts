/** Los dos temas: que el texto se lea y que cada bloque se distinga del que tiene detrás. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const css = readFileSync(new URL("../web/src/styles.css", import.meta.url), "utf8");
function theme(selector: string): (name: string) => number {
  const start = css.indexOf("\n" + selector + " {");
  const body = css.slice(start, css.indexOf("\n}", start));
  return (name) => {
    const hex = new RegExp("--" + name + ": #([0-9a-f]{6});").exec(body)?.[1];
    assert.ok(hex, "falta --" + name + " en " + selector);
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
}
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

for (const [name, selector] of [["claro", ":root"], ["oscuro", ':root[data-theme="oscuro"]']]) {
  test("el texto se lee en el tema " + name, () => {
    const c = theme(selector);
    const pairs: [string, string][] = [["accent-ink", "accent"], ["ink-2", "warn-soft"], ["ink-2", "accent-soft"]];
    for (const back of ["bg", "surface", "sunken"]) for (const text of ["ink", "ink-2"]) pairs.push([text, back]);
    for (const tone of ["good", "warn", "bad", "blue"]) pairs.push([tone, tone + "-soft"], [tone, "surface"]);
    for (const [text, back] of pairs) assert.ok(contrast(c(text), c(back)) >= 4.5, text + " sobre " + back + ": " + contrast(c(text), c(back)).toFixed(2));
  });
}

test("en oscuro los bloques y la nota interna se distinguen", () => {
  const c = theme(':root[data-theme="oscuro"]');
  assert.ok(c("bg") < c("sunken") && c("sunken") < c("surface"), "lo más cercano es más claro");
  assert.ok(contrast(c("surface"), c("bg")) >= 1.35);
  assert.ok(contrast(c("surface"), c("sunken")) >= 1.2);
  assert.ok(contrast(c("line"), c("surface")) >= 1.5);
  for (const tone of ["good", "warn", "bad", "blue", "accent"]) assert.ok(contrast(c(tone + "-soft"), c("surface")) >= 1.2, tone);
  assert.ok(contrast(c("note-line"), c("surface")) >= 3);
});
