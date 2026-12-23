import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { loadConfig } from "../server/config.ts";

test("el nombre nuevo no mueve los datos y acepta las opciones con el prefijo anterior", () => {
  assert.equal(loadConfig({}).dataDir, path.join(os.homedir(), ".docum"));
  assert.equal(loadConfig({ DOCUM_PORT: "5001" }).port, 5001);
  assert.equal(loadConfig({ DOCUM_PORT: "5001", TIKZEN_PORT: "5002" }).port, 5002);
  assert.equal(loadConfig({ DOCUM_OPEN_BROWSER: "0" }).openBrowser, false);
});
