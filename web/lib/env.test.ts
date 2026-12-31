// node --test lib/env.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseEnv } from "./env.ts";

test("parseEnv reads .env lines, keeping the typed case and '=' inside values", () => {
  const { entries, bad } = parseEnv('# c\r\n\r\nexport api_Key=abc==\r\nURL="http://x/#a" # note\nQ=\'a\\nb\'\nPLAIN=v # note\nHASH=a#b\nEMPTY=\n');
  assert.deepEqual(bad, []);
  assert.deepEqual(entries.map((e) => [e.name, e.value]), [["api_Key", "abc=="], ["URL", "http://x/#a"], ["Q", "a\\nb"], ["PLAIN", "v"], ["HASH", "a#b"], ["EMPTY", ""]]);
});

test("parseEnv takes multi-line quoted values and \\n in double quotes", () => {
  const { entries } = parseEnv('KEY="-----BEGIN\nabc\n-----END"\nB="x\\ny"');
  assert.deepEqual(entries.map((e) => e.value), ["-----BEGIN\nabc\n-----END", "x\ny"]);
});

test("parseEnv reports bad lines and keeps the last of a repeated name", () => {
  const r = parseEnv('a=1\nnot a line\nA=2\nX="open\n1BAD=3');
  assert.deepEqual(r.bad, [2, 4, 5]);
  assert.deepEqual(r.entries, [{ name: "A", value: "2" }]);
});
