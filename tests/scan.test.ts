import assert from "node:assert/strict";
import { test } from "node:test";
import { problem } from "../scripts/scan.ts";

test("la revisión previa detecta claves y archivos personales sin marcar los ejemplos", () => {
  assert.equal(problem("a.ts", "const k = '" + "sk-" + "a".repeat(40) + "'"), "clave de IA");
  assert.equal(problem("a.md", "_zendesk_" + "session=" + "Ab1".repeat(20)), "sesión de Zendesk");
  assert.equal(problem("a.md", "https://ana:" + "clave@ejemplo.com"), "dirección con contraseña");
  for (const name of ["Iniciar-TikZen.bat", "datos/base.xlsx", ".env", ".claude/settings.local.json", "docum.db"]) assert.equal(problem(name, ""), "archivo personal", name);
  for (const text of ["sk-prueba-secreta", "_zendesk_session=sesion-demo-1", "https://tuempresa.zendesk.com"]) assert.equal(problem("a.ts", text), null, text);
  assert.equal(problem("CLAUDE.md", "@AGENTS.md"), null);
});
