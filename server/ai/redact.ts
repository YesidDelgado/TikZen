/** Quita datos personales con forma reconocible antes de enviar texto a un proveedor de IA. No reconoce nombres. */
const RULES: [RegExp, string][] = [
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[correo]"],
  [/((?:\bc\.?\s?c\.?|c[ée]dula|\bnit|\bdocumento|identificaci[óo]n|pasaporte)[^\d\n]{0,20})\d[\d.\s-]{3,}\d/gi, "$1[documento]"],
  [/(?<!\d)(?:\+?57[\s-]?)?3\d{2}[\s-]?\d{3}[\s-]?\d{4}(?!\d)/g, "[teléfono]"],
];

export const redact = (text: string): string => RULES.reduce((t, [re, to]) => t.replace(re, to), text);

/** Aplica la misma regla a todos los textos de un valor. */
export function redactDeep<T>(value: T): T {
  if (typeof value === "string") return redact(value) as T;
  if (Array.isArray(value)) return value.map(redactDeep) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactDeep(v)])) as T;
  return value;
}
