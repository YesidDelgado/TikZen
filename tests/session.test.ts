import assert from "node:assert/strict";
import { test } from "node:test";
import { redact } from "../server/ai/redact.ts";
import { checkBaseUrl } from "../server/ai/providers.ts";
import { checkZendeskUrl } from "../server/config.ts";
import { domainMatches, mergeSetCookie, parsePastedSession } from "../server/zendesk/session.ts";
import { createSealer } from "../server/vault.ts";

const BASE = "https://empresa.zendesk.com";

test("acepta la sesión copiada de las formas habituales y descarta la analítica", () => {
  const want = [{ name: "_zendesk_session", value: "abc==" }];
  assert.deepEqual(parsePastedSession("Cookie: _ga=1; _zendesk_session=abc==", BASE), want);
  assert.deepEqual(parsePastedSession("curl '" + BASE + "/api/v2/users/me.json' \\\n  -H 'accept: */*' \\\n  -b '_ga=1; _zendesk_session=abc=='", BASE), want);
  assert.deepEqual(parsePastedSession("curl '" + BASE + "/x' -H 'cookie: _ga=1; _zendesk_session=abc=='", BASE), want);
  assert.deepEqual(parsePastedSession('curl ^"' + BASE + '/x^" ^\n  -b ^"_ga=1; _zendesk_session=abc==^"', BASE), want);
  assert.deepEqual(parsePastedSession('$session = New-Object Microsoft.PowerShell.Commands.WebRequestSession\n$session.Cookies.Add((New-Object System.Net.Cookie("_zendesk_session", "abc==", "/", "empresa.zendesk.com")))\nInvoke-WebRequest -Uri "' + BASE + '/x"', BASE), want);
});

test("rechaza lo que no sirve o es de otro sitio", () => {
  assert.throws(() => parsePastedSession("", BASE), /nada/);
  assert.throws(() => parsePastedSession("curl 'https://otro.com/x' -b '_zendesk_session=a'", BASE), /otro sitio/);
  assert.throws(() => parsePastedSession("_ga=1", BASE), /no trae la sesión/);
});

test("renueva y vence cookies con lo que manda el servidor", () => {
  const jar = [{ name: "_zendesk_session", value: "a" }, { name: "_zendesk_otra", value: "b" }];
  assert.equal(mergeSetCookie(jar, ["_ga=9; Path=/"]), null);
  assert.deepEqual(mergeSetCookie(jar, ["_zendesk_session=n; Path=/; HttpOnly", "_zendesk_otra=; Max-Age=0"]), [{ name: "_zendesk_session", value: "n" }]);
});

test("solo toma cookies del sitio", () => {
  assert.ok(domainMatches(".zendesk.com", "empresa.zendesk.com"));
  assert.ok(domainMatches("empresa.zendesk.com", "empresa.zendesk.com"));
  assert.ok(!domainMatches("otra.zendesk.com", "empresa.zendesk.com"));
  assert.ok(!domainMatches(".google.com", "empresa.zendesk.com"));
});

test("las direcciones permitidas son estrictas", () => {
  assert.equal(checkZendeskUrl("https://soportemesadeayuda.zendesk.com/agent/tickets/1"), "https://soportemesadeayuda.zendesk.com");
  for (const bad of ["http://a.zendesk.com", "https://zendesk.com.malo.com", "https://malo.com/a.zendesk.com", "https://127.0.0.1", "x"]) assert.throws(() => checkZendeskUrl(bad));
  assert.equal(checkBaseUrl("http://localhost:1234/v1/"), "http://localhost:1234/v1");
  assert.throws(() => checkBaseUrl("http://ejemplo.com/v1"), /https/);
});

test("oculta datos personales sin tocar números de ticket", () => {
  const t = redact("Soy ana@example.com, cel 300 123 4567 o +57 3001234567, cédula No. 1.020.333.444. Ticket 10178994, radicado 2026-0457.");
  assert.equal(t, "Soy [correo], cel [teléfono] o [teléfono], cédula No. [documento]. Ticket 10178994, radicado 2026-0457.");
});

test("lo cifrado no se abre con otra clave ni con otro nombre", () => {
  const a = createSealer(Buffer.alloc(32, 1));
  const s = a.seal("x", "hola");
  assert.equal(a.open("x", s), "hola");
  assert.throws(() => a.open("y", s));
  assert.throws(() => createSealer(Buffer.alloc(32, 2)).open("x", s));
});
