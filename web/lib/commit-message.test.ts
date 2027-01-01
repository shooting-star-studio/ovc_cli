import { expect, test } from "bun:test";
import { parseBody } from "./commit-message";

test("turns a squash body into one list and names each co-author once", () => {
  const body = `
* docs: add the plan

Co-Authored-By: Claude <noreply@anthropic.com>

* feat(web): manage secrets

Values are sealed.

---------

Co-authored-by: Claude <noreply@anthropic.com>`;
  expect(parseBody(body)).toEqual({
    parts: [
      {
        type: "list",
        items: [
          { kind: "docs", text: "add the plan", detail: [] },
          { kind: "feat", text: "manage secrets", detail: ["Values are sealed."] },
        ],
      },
    ],
    coAuthors: [{ name: "Claude", email: "noreply@anthropic.com" }],
  });
});

test("keeps paragraphs and headings of an ordinary message", () => {
  const { parts } = parseBody("## Why\nThe page ran out\nof memory.\n\n- one\n\nAfter the list.");
  expect(parts.map((p) => p.type)).toEqual(["h", "p", "list", "p"]);
  expect(parts[1]).toEqual({ type: "p", text: "The page ran out of memory." });
});
