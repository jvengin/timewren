import { expect, it } from "vitest";
import {
  compileAdminTemplates,
  renderAdminTemplate,
} from "../template-variables";

it("substitutes each recipient's values without reinterpreting their text", async () => {
  const template = "Hi {name} ({email}), from {agent_name}.";
  expect(
    await renderAdminTemplate(template, {
      name: "$& {email}",
      email: "first@example.test",
      agent_name: "Agent",
    }),
  ).toBe("Hi $& {email} (first@example.test), from Agent.");
  expect(
    await renderAdminTemplate(template, {
      name: "Second",
      email: "second@example.test",
      agent_name: "Agent",
    }),
  ).toBe("Hi Second (second@example.test), from Agent.");
});

it("rejects unknown and context-specific variables", async () => {
  await expect(
    renderAdminTemplate("{ticket_subject} {constructor}", {}),
  ).rejects.toMatchObject({ code: "BAD_REQUEST" });
});

it("rejects unknown dotted and underscored variables", async () => {
  await expect(
    renderAdminTemplate("Hej {first.name} {_x} {Name}", { name: "Ada" }),
  ).rejects.toMatchObject({
    code: "BAD_REQUEST",
    message: expect.stringContaining("{first.name}, {_x}, {Name}"),
  });
});

it("preserves literal braces in support replies and bulk mail", async () => {
  const template =
    'Hi {name}. JSON: {"enabled": true}. Code: if (ready) { start(); } ' +
    "Set {first name} {1st} {} {{name}}.";
  const render = await compileAdminTemplates([template], ["name"]);
  const expected =
    'Hi Ada. JSON: {"enabled": true}. Code: if (ready) { start(); } ' +
    "Set {first name} {1st} {} {Ada}.";
  expect(render(template, { name: "Ada" })).toBe(expected);
  expect(await renderAdminTemplate(template, { name: "Ada" })).toBe(expected);
});
