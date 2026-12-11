const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { createHash } = require("node:crypto");
const { spawn, spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const categories = ["Functional", "Negative", "Boundary", "Accessibility", "Regression"];
const inputFactories = new WeakMap();

function run(args, env, throughNpm = false, operation = "sync-story", suppliedInput) {
  return new Promise((resolve, reject) => {
    const npmArgs = args.some((arg) => arg.startsWith("--")) ? [args[0], "--", ...args.slice(1)] : args;
    const command = throughNpm ? (process.platform === "win32" ? process.env.ComSpec : "npm") : process.execPath;
    const commandArgs = throughNpm
      ? process.platform === "win32" ? ["/d", "/s", "/c", `npm run ${operation} ${npmArgs.join(" ")}`] : ["run", operation, ...npmArgs]
      : ["--import", "tsx", "src/index.ts", operation, ...args];
    const child = spawn(command, commandArgs, { cwd: root, env, windowsHide: true, timeout: 15000 });
    let output = "";
    child.stdout.on("data", (data) => { output += data; });
    child.stderr.on("data", (data) => { output += data; });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, output }));
    child.stdin.on("error", (error) => { if (error.code !== "EPIPE") reject(error); });
    child.stdin.end(operation === "story-context" ? "" : suppliedInput ?? inputFactories.get(env)());
  });
}

async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(__dirname, ".sync-story-fixture-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const outputDir = path.join(dir, "output");
  fs.mkdirSync(outputDir);
  const state = {
    cases: new Map(), requests: [], inputMissing: false, invalidAttempts: 0,
    missingCategory: false, allManual: false, stepFailure: false, linkFailure: false,
    verifyMismatch: false, createUncertain: false, components: ["MOBILE"], labels: [],
    labelsAppend: false, stepVerifyMismatch: false,
    description: "Description and requirements.\nAcceptance Criteria:\nPreserve test data.",
    holdJira: false, onJira: null, wrongFolderProject: false,
  };
  const server = http.createServer((req, res) => {
    let text = "";
    req.on("data", (chunk) => { text += chunk; });
    req.on("end", async () => {
      const body = text ? JSON.parse(text) : {};
      const url = new URL(req.url, "http://localhost");
      state.requests.push({ method: req.method, route: url.pathname, body });
      const send = (data, code = 200) => { res.statusCode = code; res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(data)); };
      const page = (values) => {
        const startAt = Number(url.searchParams.get("startAt") || 0);
        const selected = values.slice(startAt, startAt + 2);
        return { startAt, maxResults: 2, total: values.length, isLast: startAt + selected.length >= values.length, values: selected };
      };
      if (url.pathname === "/rest/api/2/issue/EX-123") {
        state.onJira?.();
        if (state.holdJira) await new Promise((resolve) => setTimeout(resolve, 1200));
        return send({
          id: "123", key: "EX-123", fields: {
            summary: "Exact Jira title", description: state.description,
            components: state.components.map((name) => ({ name })), labels: state.labels,
            comment: { total: 3, startAt: 0, maxResults: 1, comments: [{ id: "1", body: "First clarification" }] },
            attachment: [{ id: "1", filename: "synthetic.png", mimeType: "image/png", size: 10 }],
          },
        });
      }
      if (url.pathname === "/rest/api/2/issue/EX-123/comment") return send({
        startAt: 1, total: 3, comments: [{ id: "2", body: "Second clarification" }, { id: "3", body: "Last clarification" }],
      });
      if (url.pathname === "/folders/255") return send({ id: 255, folderType: "TEST_CASE", project: { id: 100 } });
      if (url.pathname === "/projects/100") return send({ id: 100, key: state.wrongFolderProject ? "OTHER" : "EX" });
      if (url.pathname === "/testcases" && req.method === "GET") return send(page([...state.cases.values()]));
      if (url.pathname === "/testcases" && req.method === "POST") {
        const key = `EX-T${state.cases.size + 1}`;
        state.cases.set(key, { ...body, key, project: { id: 100 }, folder: body.folderId ? { id: body.folderId } : null, links: { issues: [] }, steps: [] });
        if (state.createUncertain) return send({}, 503);
        return send({ key });
      }
      const match = url.pathname.match(/^\/testcases\/(EX-T\d+)(.*)$/);
      if (match) {
        const [, key, suffix] = match;
        const existing = state.cases.get(key);
        if (!existing) return send({}, 404);
        if (!suffix && req.method === "GET") return send({ ...existing, objective: state.verifyMismatch ? "Unexpected objective" : existing.objective });
        if (!suffix && req.method === "PUT") {
          if (state.labelsAppend) {
            body.labels = [...existing.labels.filter((label) => body.labels.includes(label)),
              ...body.labels.filter((label) => !existing.labels.includes(label))];
          }
          state.cases.set(key, { ...existing, ...body });
          return send({});
        }
        if (suffix === "/teststeps" && req.method === "POST") {
          if (state.stepFailure) return send({}, 503);
          existing.steps = body.items.map(({ inline }) => ({ inline }));
          return send({});
        }
        if (suffix === "/teststeps" && req.method === "GET") {
          const steps = state.stepVerifyMismatch
            ? existing.steps.map((step) => ({ inline: { ...step.inline, expectedResult: "Incorrect result" } }))
            : existing.steps;
          return send(page(steps));
        }
        if (suffix === "/links" && req.method === "GET") return send(existing.links);
        if (suffix === "/links/issues" && req.method === "POST") {
          if (state.linkFailure) return send({}, 503);
          existing.links.issues.push(body);
          return send({});
        }
      }
      send({}, 404);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;
  const profile = {
    jiraBaseUrl: url, jiraProjectKey: "EX", zephyrBaseUrl: url, zephyrProjectKey: "EX",
    applications: [
      { id: "web", components: ["WEB"], labels: ["web"], preconditions: ["Web access is available."] },
      { id: "mobile", components: ["MOBILE"], labels: ["mobile"], preconditions: ["Mobile access is available."] },
    ],
    requiredCategories: [...categories], optionalCategories: ["Mobile"],
    modules: [
      { id: "search", notesFile: path.join(__dirname, "search-notes.md") },
      { id: "checkout", notesFile: path.join(__dirname, "checkout-notes.md") },
    ],
  };
  const profileFile = path.join(dir, "profile.json");
  const saveProfile = () => fs.writeFileSync(profileFile, JSON.stringify(profile));
  saveProfile();
  const env = {
    ...process.env, OUTPUT_DIR: outputDir, PROJECT_PROFILE: profileFile,
    JIRA_BASE_URL: url, JIRA_EMAIL: "synthetic", JIRA_API_TOKEN: "synthetic",
    GITHUB_TOKEN: "", AI_BASE_URL: "", AI_MODEL: "", ZEPHYR_BASE_URL: url, ZEPHYR_API_TOKEN: "synthetic",
    ZEPHYR_PROJECT_KEY: "EX", ZEPHYR_FOLDER_ID: "", NO_PROXY: "127.0.0.1", no_proxy: "127.0.0.1",
  };
  inputFactories.set(env, () => {
    if (state.inputMissing) return "";
    const applications = profile.applications.filter((app) =>
      app.components.some((component) => state.components.includes(component)) ||
      app.labels.some((label) => state.labels.includes(label))).map((app) => app.id);
    const omitted = state.missingCategory || state.invalidAttempts-- > 0;
    return JSON.stringify({
      storyKey: "EX-123",
      objective: "Verify all required behavior.\nConfirm data is preserved.",
      testCaseDescription: "Objective:\n- Verify all required behavior.",
      preconditions: ["Synthetic records are prepared."],
      scenarios: applications.flatMap((application) => profile.requiredCategories.filter((c) => !omitted || c !== profile.requiredCategories.at(-1)).map((category) => ({
        application, category, title: `Verify ${category}`, scenarioContext: { screen: "Test screen" },
        action: "Perform the test action", expectedResult: "Required behavior is verified",
        executionPriority: "P2", automatable: !state.allManual && category === "Functional",
        automationReason: "Synthetic repeatable workflow",
      }))),
    });
  });
  const namespace = createHash("sha256").update(JSON.stringify([url, "EX", url, "EX"])).digest("hex").slice(0, 24);
  const scopedOutput = path.join(outputDir, namespace);
  fs.mkdirSync(scopedOutput);
  return { state, env, profile, profileFile, saveProfile, dir: scopedOutput, candidateFile: path.join(scopedOutput, "EX-123", "automation-candidates.json") };
}

test("single command creates one verified case, paginates and writes self-contained candidates", async (t) => {
  const f = await fixture(t);
  const result = await run(["EX-123"], f.env, true);
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /Ask the user to select a relevant module/);
  assert.doesNotMatch(result.output, /First clarification/);
  assert.equal(f.state.cases.size, 1);
  const remote = [...f.state.cases.values()][0];
  assert.equal(remote.name, "EX-123 - Exact Jira title");
  assert.match(remote.objective, /^<ul><li>/);
  assert.match(remote.precondition, /Mobile access is available/);
  assert.doesNotMatch(remote.precondition, /Web access is available/);
  assert.equal(remote.labels[0], "AI-Generated");
  assert.equal(remote.steps.length, 5);
  assert.deepEqual(remote.links.issues, [{ issueId: 123 }]);
  const file = JSON.parse(fs.readFileSync(f.candidateFile, "utf8"));
  assert.equal(file.candidates.length, 1);
  assert.equal(file.candidates[0].automatable, true);
  assert.equal(file.candidates[0].action, "Perform the test action");
  assert.equal(file.candidates[0].expectedResult, "Required behavior is verified");
  assert.deepEqual(fs.readdirSync(path.dirname(f.candidateFile)), ["automation-candidates.json"]);
  const context = await run(["EX-123"], f.env, false, "story-context");
  assert.equal(context.code, 0, context.output);
  assert.match(context.output, /Last clarification/);
  assert.match(context.output, /synthetic.png/);
  assert.equal(f.state.requests.some((request) => request.route === "/chat/completions"), false);
  assert.ok(f.state.requests.filter((r) => r.route.endsWith("/teststeps") && r.method === "GET").length >= 3);
  fs.unlinkSync(f.candidateFile);
  remote.labels.push("Manual-Label");
  const rerun = await run(["EX-123"], f.env);
  assert.equal(rerun.code, 0, rerun.output);
  assert.equal(f.state.cases.size, 1);
  assert.ok([...f.state.cases.values()][0].labels.includes("Manual-Label"));
  assert.equal([...f.state.cases.values()][0].links.issues.length, 1);
});

test("different project identities isolate outputs for the same story key", async (t) => {
  const f = await fixture(t);
  const source = "require('tsx/cjs'); console.log(require('./src/utils/fileStore.ts').storyOutputDir('EX-123'))";
  const runOutputDir = () => spawnSync(process.execPath, ["-e", source], { cwd: root, env: f.env, encoding: "utf8" });
  const first = runOutputDir();
  assert.equal(first.status, 0, first.stderr);
  f.profile.jiraBaseUrl = "https://another-example.invalid";
  f.saveProfile();
  const second = runOutputDir();
  assert.equal(second.status, 0, second.stderr);
  assert.notEqual(first.stdout.trim(), second.stdout.trim());
  assert.ok(fs.existsSync(first.stdout.trim()));
  assert.ok(fs.existsSync(second.stdout.trim()));
});

test("connectivity diagnostic is read-only and rejects a mismatched project", async (t) => {
  const f = await fixture(t);
  const result = await run([], f.env, false, "zephyr-diagnose");
  assert.equal(result.code, 0, result.output);
  assert.ok(f.state.requests.length > 0);
  assert.ok(f.state.requests.every((request) => request.method === "GET"));
  f.state.requests.length = 0;
  f.env.ZEPHYR_PROJECT_KEY = "OTHER";
  const mismatch = await run([], f.env, false, "zephyr-diagnose");
  assert.notEqual(mismatch.code, 0);
  assert.equal(f.state.requests.length, 0);
});

test("combined selected apps share one case and retain scenario ownership", async (t) => {
  const f = await fixture(t);
  f.state.components = ["MOBILE", "WEB"];
  const result = await run(["EX-123", "--app=web,mobile"], f.env);
  assert.equal(result.code, 0, result.output);
  assert.equal(f.state.cases.size, 1);
  const file = JSON.parse(fs.readFileSync(f.candidateFile, "utf8"));
  assert.deepEqual(file.applications, ["web", "mobile"]);
  assert.deepEqual(file.candidates.map((c) => c.application), ["web", "mobile"]);
  assert.equal([...f.state.cases.values()][0].steps.length, 10);
});

test("single-app selection excludes other apps and conflicting or unknown selections fail", async (t) => {
  const f = await fixture(t);
  f.state.components = ["WEB"];
  for (const app of ["mobile", "unknown", "web,mobile"]) {
    assert.notEqual((await run(["EX-123", `--app=${app}`], f.env)).code, 0);
  }
  assert.equal(f.state.cases.size, 0);
  const result = await run(["EX-123", "--app=web"], f.env);
  assert.equal(result.code, 0, result.output);
  const tc = [...f.state.cases.values()][0];
  assert.match(tc.precondition, /Web access is available/);
  assert.doesNotMatch(tc.precondition, /Mobile access is available/);
  assert.equal(tc.steps.length, 5);
  assert.deepEqual(JSON.parse(fs.readFileSync(f.candidateFile)).applications, ["web"]);
  f.state.missingCategory = true;
  const failed = await run(["EX-123", "--app=web"], f.env);
  assert.notEqual(failed.code, 0);
  assert.match(failed.output, /Regression/);
});

test("unknown scope and missing categories stop before writes; corrected content can be resubmitted", async (t) => {
  const f = await fixture(t);
  f.state.components = ["Unknown"];
  assert.notEqual((await run(["EX-123"], f.env)).code, 0);
  assert.equal(f.state.cases.size, 0);
  f.state.components = ["MOBILE"];
  f.state.missingCategory = true;
  const invalid = await run(["EX-123"], f.env);
  assert.notEqual(invalid.code, 0);
  assert.match(invalid.output, /Regression/);
  assert.equal(f.state.cases.size, 0);
  assert.equal(fs.existsSync(f.candidateFile), false);
  f.state.missingCategory = false;
  f.state.invalidAttempts = 1;
  assert.notEqual((await run(["EX-123"], f.env)).code, 0);
  assert.equal((await run(["EX-123"], f.env)).code, 0);
});

test("profile category changes apply independently to prompt and validation", async (t) => {
  const f = await fixture(t);
  f.profile.requiredCategories = ["Functional", "Exploratory"];
  f.profile.optionalCategories = ["Regression"];
  f.saveProfile();
  const prompt = await run(["EX-123", "--app=mobile"], f.env, false, "story-context");
  assert.equal(prompt.code, 0, prompt.output);
  assert.match(prompt.output, /Exploratory/);
  f.state.missingCategory = true;
  const missing = await run(["EX-123"], f.env);
  assert.notEqual(missing.code, 0);
  assert.match(missing.output, /Exploratory/);
  assert.equal(f.state.cases.size, 0);
  f.state.missingCategory = false;
  const accepted = await run(["EX-123"], f.env);
  assert.equal(accepted.code, 0, accepted.output);
  assert.equal([...f.state.cases.values()][0].steps.length, 2);
});

test("profile URL or project mismatches fail before any Jira or Zephyr request", async (t) => {
  const f = await fixture(t);
  for (const [key, value] of [
    ["ZEPHYR_PROJECT_KEY", "OTHER"],
    ["JIRA_BASE_URL", `${f.profile.jiraBaseUrl}/different`],
    ["ZEPHYR_BASE_URL", `${f.profile.zephyrBaseUrl}/different`],
  ]) {
    const previous = f.env[key];
    f.env[key] = value;
    const result = await run(["EX-123"], f.env);
    assert.notEqual(result.code, 0, `${key}: ${result.output}`);
    assert.equal(f.state.requests.length, 0, key);
    f.env[key] = previous;
  }
});

test("missing and invalid profiles and a wrong story project fail before requests", async (t) => {
  const f = await fixture(t);
  const previous = f.env.PROJECT_PROFILE;
  f.env.PROJECT_PROFILE = path.join(path.dirname(previous), "missing.json");
  assert.notEqual((await run(["EX-123"], f.env)).code, 0);
  f.env.PROJECT_PROFILE = previous;
  fs.writeFileSync(f.profileFile, "{invalid");
  assert.notEqual((await run(["EX-123"], f.env)).code, 0);
  f.saveProfile();
  assert.notEqual((await run(["OTHER-123"], f.env)).code, 0);
  assert.equal(f.state.requests.length, 0);
});

test("separate profiles control application classification and prerequisites", async (t) => {
  const f = await fixture(t);
  const first = await run(["EX-123"], f.env, false, "story-context");
  assert.equal(first.code, 0, first.output);
  const firstProfile = f.env.PROJECT_PROFILE;
  f.profile.applications[1].components = ["OTHER-MOBILE"];
  f.profile.applications[1].preconditions = ["Different profile requirement."];
  f.env.PROJECT_PROFILE = path.join(path.dirname(firstProfile), "alternate-profile.json");
  fs.writeFileSync(f.env.PROJECT_PROFILE, JSON.stringify(f.profile));
  const rejected = await run(["EX-123"], f.env, false, "story-context");
  assert.notEqual(rejected.code, 0, rejected.output);
  f.state.components = ["OTHER-MOBILE"];
  const selected = await run(["EX-123"], f.env);
  assert.equal(selected.code, 0, selected.output);
  const tc = [...f.state.cases.values()][0];
  assert.match(tc.precondition, /Different profile requirement/);
  assert.doesNotMatch(tc.precondition, /Mobile access is available/);
  f.env.PROJECT_PROFILE = firstProfile;
  assert.notEqual((await run(["EX-123"], f.env, false, "story-context")).code, 0);
});

test("profile labels identify an application without a matching component", async (t) => {
  const f = await fixture(t);
  f.state.components = [];
  f.state.labels = ["web"];
  const result = await run(["EX-123", "--app=web"], f.env);
  assert.equal(result.code, 0, result.output);
  assert.deepEqual(JSON.parse(fs.readFileSync(f.candidateFile)).applications, ["web"]);
});

test("module notes are routed only to selected story-context prompts", async (t) => {
  const f = await fixture(t);
  const withoutModule = await run(["EX-123"], f.env, false, "story-context");
  assert.equal(withoutModule.code, 0, withoutModule.output);
  assert.doesNotMatch(withoutModule.output, /distinctive (search|checkout) constraint/);
  for (const [module, expected, excluded] of [
    ["search", /distinctive search constraint/, /distinctive checkout constraint/],
    ["checkout", /distinctive checkout constraint/, /distinctive search constraint/],
  ]) {
    const context = await run(["EX-123", `--module=${module}`], f.env, false, "story-context");
    assert.equal(context.code, 0, context.output);
    assert.match(context.output, expected);
    assert.doesNotMatch(context.output, excluded);
  }
  assert.notEqual((await run(["EX-123", "--module=unknown"], f.env, false, "story-context")).code, 0);
  assert.equal((await run(["EX-123", "--module=search", "--dry-run"], f.env)).code, 0);
  assert.equal(f.state.cases.size, 0);
});

test("notes review handoff follows verified publication and preserves private notes", async (t) => {
  const f = await fixture(t);
  const notesPath = path.join(path.dirname(f.profileFile), "APP-NOTES.md");
  fs.writeFileSync(notesPath, "## Shared\nShared marker\n## Module: search\nSearch marker");
  f.profile.modules[0].notesFile = notesPath;
  f.saveProfile();
  const hash = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  const before = hash(notesPath);
  const publicBefore = hash(path.join(root, "APP-NOTES.md"));
  const context = await run(["EX-123", "--module=search"], f.env, false, "story-context");
  assert.equal(context.code, 0, context.output);
  const fingerprint = context.output.match(/Selected profile fingerprint: ([a-f0-9]{24})/)?.[1];
  assert.ok(fingerprint);
  const dry = await run(["EX-123", "--module=search", "--dry-run"], f.env);
  assert.equal(dry.code, 0, dry.output);
  assert.doesNotMatch(dry.output, /POST-PUBLICATION APP-NOTES REVIEW HANDOFF/);
  const requestCount = f.state.requests.length;
  const invalid = await run(["EX-123", "--module=unknown"], f.env);
  assert.notEqual(invalid.code, 0);
  assert.equal(f.state.requests.length, requestCount);
  f.state.stepFailure = true;
  const failed = await run(["EX-123", "--module=search"], f.env);
  assert.notEqual(failed.code, 0);
  assert.doesNotMatch(failed.output, /POST-PUBLICATION APP-NOTES REVIEW HANDOFF/);
  f.state.stepFailure = false;
  const published = await run(["EX-123", "--module=search"], f.env);
  assert.equal(published.code, 0, published.output);
  assert.match(published.output, /POST-PUBLICATION APP-NOTES REVIEW HANDOFF/);
  assert.match(published.output, /EX-T1; Jira story: EX-123; application: mobile/);
  assert.ok(published.output.includes(`profile fingerprint: ${fingerprint}`));
  assert.match(published.output, /--app=mobile --module=search/);
  assert.match(published.output, /without explicit approval/);
  assert.equal(hash(notesPath), before);
  assert.equal(hash(path.join(root, "APP-NOTES.md")), publicBefore);
});

test("review fingerprint distinguishes profiles with the same project identity", async (t) => {
  const f = await fixture(t);
  const first = await run(["EX-123"], f.env, false, "story-context");
  assert.equal(first.code, 0, first.output);
  const firstId = first.output.match(/Selected profile fingerprint: ([a-f0-9]{24})/)?.[1];
  const alternate = path.join(path.dirname(f.profileFile), "alternate-profile.json");
  fs.writeFileSync(alternate, JSON.stringify(f.profile));
  f.env.PROJECT_PROFILE = alternate;
  const second = await run(["EX-123"], f.env, false, "story-context");
  assert.equal(second.code, 0, second.output);
  const secondId = second.output.match(/Selected profile fingerprint: ([a-f0-9]{24})/)?.[1];
  assert.ok(firstId && secondId);
  assert.notEqual(firstId, secondId);
});

test("one APP-NOTES file selects only shared and requested module sections", async (t) => {
  const f = await fixture(t);
  const notes = path.join(path.dirname(f.profileFile), "APP-NOTES.md");
  fs.writeFileSync(notes, "# Notes\n## Shared\nShared marker\n## Module: search\nSearch marker\n## Module: checkout\nCheckout marker\n");
  f.profile.modules.forEach((module) => { module.notesFile = notes; });
  f.saveProfile();
  const result = await run(["EX-123", "--module=search"], f.env, false, "story-context");
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /Shared marker/);
  assert.match(result.output, /Search marker/);
  assert.doesNotMatch(result.output, /Checkout marker/);
  const defaultContext = await run(["EX-123"], f.env, false, "story-context");
  assert.doesNotMatch(defaultContext.output, /Shared marker|Search marker|Checkout marker/);
  fs.writeFileSync(notes, "## Shared\nShared marker\n## Module: checkout\nCheckout marker");
  const missing = await run(["EX-123", "--module=search"], f.env, false, "story-context");
  assert.notEqual(missing.code, 0);
  assert.match(missing.output, /No APP-NOTES section/);
  fs.writeFileSync(notes, "## shared\nShared marker\n## module: search\nSearch marker");
  const malformed = await run(["EX-123", "--module=search"], f.env, false, "story-context");
  assert.notEqual(malformed.code, 0);
  assert.match(malformed.output, /must include a '## Shared' section/);
});

test("missing input is not reused; complete long context requires no model or Zephyr token", async (t) => {
  const f = await fixture(t);
  fs.mkdirSync(path.join(f.dir, "EX-123"));
  fs.writeFileSync(path.join(f.dir, "EX-123", "test-cases.json"), '{"objective":"Stale"}');
  f.state.inputMissing = true;
  const missing = await run(["EX-123"], f.env);
  assert.notEqual(missing.code, 0);
  assert.match(missing.output, /stdin|standard input/);
  assert.equal(f.state.cases.size, 0);
  f.state.description = "x".repeat(26000) + "\nAcceptance Criteria:\nKEEP THE FINAL REQUIREMENT";
  f.env.ZEPHYR_API_TOKEN = "";
  const context = await run(["EX-123", "--app=mobile"], f.env, true, "story-context");
  assert.equal(context.code, 0, context.output);
  assert.match(context.output, /KEEP THE FINAL REQUIREMENT/);
  assert.match(context.output, /Return exactly this JSON shape/);
  assert.equal(f.state.requests.some((request) => request.route === "/chat/completions"), false);
});

test("invalid or wrong-story stdin cannot publish and UTF-8 generated content is preserved", async (t) => {
  const f = await fixture(t);
  const draft = JSON.parse(inputFactories.get(f.env)());
  for (const input of ["not JSON", JSON.stringify({ ...draft, storyKey: "EX-999" }), JSON.stringify({ ...draft, application: "web" })]) {
    assert.notEqual((await run(["EX-123"], f.env, false, "sync-story", input)).code, 0);
  }
  draft.objective = "Verify caf\u00e9 data is displayed correctly.\nConfirm \ud83d\ude80 test text is preserved.";
  const preview = await run(["EX-123", "--dry-run"], f.env, false, "sync-story", JSON.stringify(draft));
  assert.equal(preview.code, 0, preview.output);
  assert.match(preview.output, /caf\u00e9/);
  assert.match(preview.output, /\ud83d\ude80/);
  assert.equal(f.state.requests.some((request) => request.route.startsWith("/testcases")), false);
  assert.deepEqual(fs.readdirSync(f.dir), []);
});

test("new-case mode verifies the folder and preserves an existing linked case", async (t) => {
  const f = await fixture(t);
  const original = { key: "EX-T10", name: "Existing reviewed case", labels: ["Manual"], links: { issues: [{ issueId: 123 }] }, steps: [{ inline: { description: "Keep", testData: "", expectedResult: "Keep" } }] };
  f.state.cases.set(original.key, structuredClone(original));
  const result = await run(["EX-123", "--create-new", "--folder-id=255", "--app=mobile"], f.env);
  assert.equal(result.code, 0, result.output);
  assert.equal(f.state.cases.size, 2);
  assert.deepEqual(f.state.cases.get(original.key), original);
  assert.equal(JSON.parse(fs.readFileSync(f.candidateFile)).zephyrTestCase, "EX-T2");
  assert.equal(f.state.cases.get("EX-T2").folder.id, 255);
});

test("invalid destination and conflicting create/update options fail without publishing", async (t) => {
  const f = await fixture(t);
  for (const args of [["--create-new", "--test-case=EX-T10"], ["--folder-id=not-a-number"], ["--test-case=EX-T999"]]) {
    assert.notEqual((await run(["EX-123", ...args], f.env)).code, 0);
  }
  f.state.wrongFolderProject = true;
  assert.notEqual((await run(["EX-123", "--create-new", "--folder-id=255"], f.env)).code, 0);
  assert.equal(f.state.requests.some((request) => request.method === "POST"), false);
});

for (const failure of ["stepFailure", "linkFailure", "createUncertain"]) {
  test(`${failure} is explicit and rerun reconciles the created case without a mapping`, async (t) => {
    const f = await fixture(t);
    f.state[failure] = true;
    const failed = await run(["EX-123"], f.env);
    assert.notEqual(failed.code, 0, failed.output);
    assert.equal(f.state.cases.size, 1);
    assert.equal(fs.existsSync(f.candidateFile), false);
    f.state[failure] = false;
    const retried = await run(["EX-123"], f.env);
    assert.equal(retried.code, 0, retried.output);
    assert.equal(f.state.cases.size, 1);
  });
}

test("ambiguity blocks automatic update; explicit case selects the intended case", async (t) => {
  const f = await fixture(t);
  for (const key of ["EX-T10", "EX-T11"]) f.state.cases.set(key, {
    key, name: "EX-123 - Existing", labels: ["AI-Generated", "EX-123"], links: { issues: [{ issueId: 123 }] }, steps: [],
  });
  assert.notEqual((await run(["EX-123"], f.env)).code, 0);
  assert.equal(f.state.requests.filter((r) => r.method === "PUT").length, 0);
  assert.equal((await run(["EX-123", "--test-case=EX-T10"], f.env)).code, 0);
  assert.equal(f.state.cases.size, 2);
  assert.equal(f.state.cases.get("EX-T11").steps.length, 0);
});

test("unlinked agent case blocks blind creation and can be reconciled explicitly", async (t) => {
  const f = await fixture(t);
  f.state.cases.set("EX-T10", { key: "EX-T10", name: "EX-123 - Exact Jira title", labels: ["AI-Generated"], links: { issues: [] }, steps: [] });
  const stopped = await run(["EX-123"], f.env);
  assert.notEqual(stopped.code, 0);
  assert.match(stopped.output, /Pending legacy case/);
  assert.equal(f.state.requests.filter((request) => request.method === "POST" && request.route === "/testcases").length, 0);
  const selected = await run(["EX-123", "--test-case=EX-T10"], f.env);
  assert.equal(selected.code, 0, selected.output);
  assert.equal(f.state.cases.size, 1);
  assert.ok(f.state.cases.get("EX-T10").labels.includes("EX-123"));
});

test("dry-run avoids Zephyr, debug is explicit, and verification failures prevent publication", async (t) => {
  const f = await fixture(t);
  assert.equal((await run(["EX-123", "--dry-run"], f.env)).code, 0);
  assert.equal(f.state.requests.some((r) => r.route.startsWith("/testcases")), false);
  assert.deepEqual(fs.readdirSync(f.dir), []);
  f.state.allManual = true;
  assert.equal((await run(["EX-123", "--debug"], f.env)).code, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(f.candidateFile, "utf8")).candidates, []);
  assert.ok(fs.existsSync(path.join(f.dir, "EX-123", "debug", "story-context.md")));
  fs.unlinkSync(f.candidateFile);
  f.state.verifyMismatch = true;
  const mismatch = await run(["EX-123"], f.env);
  assert.notEqual(mismatch.code, 0);
  assert.doesNotMatch(mismatch.output, /POST-PUBLICATION APP-NOTES REVIEW HANDOFF/);
  assert.equal(fs.existsSync(f.candidateFile), false);
});

test("label ordering is corrected and test-step mismatches prevent candidate publication", async (t) => {
  const f = await fixture(t);
  f.state.labelsAppend = true;
  f.state.cases.set("EX-T10", {
    key: "EX-T10", name: "EX-123 - Existing",
    labels: ["Manual-Label", "AI-Generated", "EX-123"], links: { issues: [{ issueId: 123 }] }, steps: [],
  });
  const result = await run(["EX-123"], f.env);
  assert.equal(result.code, 0, result.output);
  const labels = f.state.cases.get("EX-T10").labels;
  assert.equal(labels[0], "AI-Generated");
  assert.ok(labels.includes("Manual-Label"));
  fs.unlinkSync(f.candidateFile);
  f.state.stepVerifyMismatch = true;
  const mismatch = await run(["EX-123"], f.env);
  assert.notEqual(mismatch.code, 0);
  assert.match(mismatch.output, /test-step verification failed/);
  assert.equal(fs.existsSync(f.candidateFile), false);
});

test("candidate persistence failure cleans temporary files and rerun retains remote identity", async (t) => {
  const f = await fixture(t);
  fs.mkdirSync(f.candidateFile, { recursive: true });
  const failed = await run(["EX-123"], f.env);
  assert.notEqual(failed.code, 0, failed.output);
  assert.doesNotMatch(failed.output, /POST-PUBLICATION APP-NOTES REVIEW HANDOFF/);
  assert.equal(f.state.cases.size, 1);
  assert.deepEqual(fs.readdirSync(path.dirname(f.candidateFile)), ["automation-candidates.json"]);
  fs.rmdirSync(f.candidateFile);
  const rerun = await run(["EX-123"], f.env);
  assert.equal(rerun.code, 0, rerun.output);
  assert.equal(f.state.cases.size, 1);
});

test("overlapping same-computer runs are rejected and the lock is released afterward", async (t) => {
  const f = await fixture(t);
  f.state.holdJira = true;
  const reachedJira = new Promise((resolve) => { f.state.onJira = resolve; });
  const first = run(["EX-123"], f.env);
  await Promise.race([reachedJira, first.then((result) => { throw new Error(`First run stopped before Jira: ${result.output}`); })]);
  const overlapping = await run(["EX-123"], f.env);
  assert.notEqual(overlapping.code, 0);
  assert.match(overlapping.output, /already running/);
  assert.equal((await first).code, 0);
  assert.equal((await run(["EX-123"], f.env)).code, 0);
});
