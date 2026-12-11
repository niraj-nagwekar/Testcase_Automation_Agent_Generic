const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
process.env.PROJECT_PROFILE = path.join(__dirname, "profile.json");
require("tsx/cjs");
const { buildTestCasePayload, buildTestStepsPayload, validateForZephyr } = require("../src/zephyr/zephyrPreview.ts");
const { parseGeneratedTestCase } = require("../src/ai/testCaseParser.ts");
const { buildUserPrompt } = require("../src/ai/promptBuilder.ts");

const categories = ["Functional", "Negative", "Boundary", "Accessibility", "Regression"];
const story = { storyId: "EX-123", summary: "Exact Jira title" };
const draft = (applications = ["web"], includedCategories = categories) => ({
  objective: "Verify values < 10 & required behavior.\nRetain preferences.",
  preconditions: ["Use synthetic records with values < 10 & approved access."],
  scenarios: applications.flatMap((application) => includedCategories.map((category) => ({
    application, title: `Verify ${category}`, category,
    action: "Perform <script> literally", expectedResult: "Expected behavior & safe text",
    executionPriority: "P2", scenarioContext: { browser: "Test <browser>", role: "Test role" },
    automatable: category === "Functional", automationReason: "Repeatable deterministic test",
  }))),
});

test("preserves names, text, escaping and traceability; validates the 255-character name limit", () => {
  const tc = parseGeneratedTestCase(JSON.stringify(draft()), story, "web");
  const payload = buildTestCasePayload(tc, "EX", story.summary);
  assert.equal(payload.name, "EX-123 - Exact Jira title");
  assert.deepEqual(payload.labels, ["AI-Generated", "EX-123", "web", ...categories]);
  assert.equal(payload.objective, "<ul><li>Verify values &lt; 10 &amp; required behavior.</li><li>Retain preferences.</li></ul>");
  assert.match(payload.precondition, /Web access is available/);
  assert.doesNotMatch(payload.precondition, /Mobile access is available/);
  assert.match(payload.precondition, /values &lt; 10 &amp; approved access/);
  const multiline = buildTestCasePayload({
    ...tc, objective: "- Verify safe text.\r\n\r\n* Confirm <script> is displayed literally.",
    preconditions: ["First setup.\nSecond setup."],
  }, "EX", story.summary);
  assert.equal(multiline.objective, "<ul><li>Verify safe text.</li><li>Confirm &lt;script&gt; is displayed literally.</li></ul>");
  assert.match(multiline.precondition, /<li>First setup.<\/li><li>Second setup.<\/li><\/ul>$/);
  const paragraph = buildTestCasePayload({ ...tc, objective: "Verify safe text. Retain preferences." }, "EX", story.summary);
  assert.equal(paragraph.objective, "<ul><li>Verify safe text.</li><li>Retain preferences.</li></ul>");
  const prefixLength = "EX-123 - ".length;
  assert.deepEqual(validateForZephyr(tc, "x".repeat(255 - prefixLength)), []);
  assert.match(validateForZephyr(tc, "x".repeat(256 - prefixLength)).join(), /including story key exceeds 255/);
  const step = buildTestStepsPayload(tc).items[0].inline;
  assert.match(step.description, /EX-123-WEB-SC-001/);
  assert.match(step.description, /Perform &lt;script&gt; literally/);
  assert.match(step.testData, /Browser: Test &lt;browser&gt;/);
  assert.equal(step.expectedResult, "Expected behavior &amp; safe text");
});

test("rejects incomplete or malformed generated content and incorrect app ownership", () => {
  for (const change of [
    (value) => { delete value.objective; },
    (value) => { value.objective = story.summary; },
    (value) => { value.scenarios.push(value.scenarios[0]); },
    (value) => { value.scenarios[0].application = "mobile"; },
    (value) => { value.scenarios[0].automatable = "true"; },
    (value) => { value.scenarios[0].executionPriority = "P0"; },
    (value) => { value.scenarios[0].scenarioContext = { browser: 123 }; },
    (value) => { value.scenarios[0].scenarioContext = { constructor: "unsupported field" }; },
    (value) => { value.scenarios[0].category = { toString: "not a category" }; },
    (value) => { delete value.scenarios[0].action; },
    (value) => { delete value.scenarios[0].automationReason; },
    (value) => { value.preconditions = [123]; },
    (value) => { value.storyKey = "EX-999"; },
    (value) => { value.application = "mobile"; },
  ]) {
    const value = draft();
    change(value);
    assert.throws(() => parseGeneratedTestCase(JSON.stringify(value), story, "web"));
  }
  assert.throws(() => parseGeneratedTestCase("{}", story, "web"));
});

test("profile categories are required across the case, while optional categories can be included or omitted", () => {
  assert.doesNotThrow(() => parseGeneratedTestCase(JSON.stringify(draft()), story, "web"));
  assert.doesNotThrow(() => parseGeneratedTestCase(JSON.stringify(draft(["web"], [...categories, "Mobile"])), story, "web"));
  for (const missing of categories) {
    assert.throws(() => parseGeneratedTestCase(JSON.stringify(draft(["web"], categories.filter((c) => c !== missing))), story, "web"));
  }
  const both = draft(["web", "mobile"]);
  both.scenarios = both.scenarios.filter((s) => s.application !== "mobile" || s.category !== "Regression");
  assert.doesNotThrow(() => parseGeneratedTestCase(JSON.stringify(both), story, "web,mobile"));
  const complete = parseGeneratedTestCase(JSON.stringify(draft(["web", "mobile"])), story, "web,mobile");
  const descriptions = buildTestStepsPayload(complete).items.map((item) => item.inline.description);
  assert.ok(descriptions.some((text) => text.includes("EX-123-WEB-SC-001")));
  assert.ok(descriptions.some((text) => text.includes("EX-123-MOBILE-SC-")));
});

test("prompts reflect the selected applications, profile categories and supplied notes", () => {
  const prompt = buildUserPrompt("Description, requirements, AC and comments", "web,mobile", "Distinctive module notes");
  for (const value of [...categories, "web", "mobile", "Distinctive module notes"]) assert.ok(prompt.includes(value), value);
  assert.match(prompt, /"scenarios": \[\s*\{\s*"application":/);
});
