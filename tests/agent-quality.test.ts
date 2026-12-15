/**
 * pi-forgery — quality runner and dev-loop reliability tests.
 *
 * These cover the false failures reported by users:
 *   - fenced / prefixed JSON was rejected by the schema gate
 *   - "not implemented" in a legitimate review was treated as a placeholder
 *   - an empty `issues: []` (clean review) failed the completeness gate
 *   - the dev loop never saw `structuredOutput`, so every phase failed
 *   - legacy `enhanced-*` labels leaked into the widget
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  QualityAgentRunner,
  completenessGate,
  noHallucinationGate,
  parseStructuredOutput,
  schemaValidationGate,
  simpleAgentName,
} from "../src/agents/quality-runner.js";
import { DevLoopRunner } from "../src/agents/dev-loop.js";
import { ForgeryActivityStore } from "../src/activity/store.js";
import type { AgentRunner, AgentRunRequest, AgentRunResult } from "../src/agents/runner.js";

const REVIEW_JSON = JSON.stringify({
  summary: "Looks good.",
  issues: [],
  approved: true,
});

function fakeRunner(handler: (req: AgentRunRequest) => string | Promise<string>) {
  const names: string[] = [];
  const agents = new Map<string, Record<string, unknown>>();
  let seq = 0;
  const run = async (req: AgentRunRequest): Promise<AgentRunResult> => {
    names.push(req.name ?? "agent");
    const id = `worker-${++seq}`;
    const now = Date.now();
    const text = await handler(req);
    agents.set(id, { id, name: req.name ?? "agent", task: req.task, status: "completed", startedAt: now, updatedAt: now, text });
    return { id, status: "completed", text, startedAt: now, finishedAt: Date.now() };
  };
  const runner = {
    run,
    get: (id: string) => agents.get(id),
    listForUi: () => [...agents.values()],
    subscribe: () => () => {},
    stop: () => undefined,
    retry: async () => undefined,
  } as unknown as AgentRunner;
  return { runner, names };
}

test("parseStructuredOutput reads raw, fenced, and prefixed JSON", () => {
  assert.deepEqual(parseStructuredOutput('{"a":1}'), { a: 1 });
  assert.deepEqual(parseStructuredOutput('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseStructuredOutput('Here is the result:\n```\n{"a":1}\n```\nDone.'), { a: 1 });
  assert.deepEqual(parseStructuredOutput('I found:\n{"a":1}\nThat is all.'), { a: 1 });
  assert.equal(parseStructuredOutput("no json here"), undefined);
});

test("schemaValidationGate accepts fenced JSON and rejects truly invalid output", () => {
  const schema = {
    type: "object" as const,
    properties: { summary: { type: "string" } },
    required: ["summary"],
  };
  assert.equal(schemaValidationGate('```json\n{"summary":"ok"}\n```', schema), undefined);
  assert.match(schemaValidationGate("plain prose", schema) ?? "", /not valid JSON/);
  assert.match(schemaValidationGate('{"other":1}', schema) ?? "", /missing required field/);
});

test("completenessGate allows an empty array unless the schema requires items", () => {
  const clean = { type: "object" as const, properties: { issues: { type: "array" } } };
  assert.equal(completenessGate('{"issues":[]}', clean), undefined, "a clean review is valid");

  const needsItems = { type: "object" as const, properties: { files: { type: "array", minItems: 1 } } };
  assert.match(completenessGate('{"files":[]}', needsItems) ?? "", /at least 1/);
});

test("noHallucinationGate does not flag a legitimate 'not implemented' finding", () => {
  assert.equal(noHallucinationGate("The cache is not implemented yet; that is a real finding."), undefined);
  assert.match(noHallucinationGate("TODO: implement the cache") ?? "", /placeholder/);
});

test("simpleAgentName strips legacy enhanced/quality prefixes", () => {
  assert.equal(simpleAgentName("enhanced-reviewer"), "reviewer");
  assert.equal(simpleAgentName("quality-security"), "security");
  assert.equal(simpleAgentName("coder"), "coder");
  assert.equal(simpleAgentName("  "), "  ");
});

test("runAgent parses the template schema even when the caller did not pass one", async () => {
  const { runner } = fakeRunner(() => "```json\n" + REVIEW_JSON + "\n```");
  const quality = new QualityAgentRunner(runner);
  const result = await quality.runAgent({ task: "review", template: "reviewer", maxRetries: 0 });

  assert.equal(result.status, "completed");
  assert.deepEqual(result.structuredOutput, { summary: "Looks good.", issues: [], approved: true });
});

test("runAgent accepts fenced JSON for an explicit outputSchema", async () => {
  const { runner } = fakeRunner(() => 'Result:\n```json\n{"summary":"ok"}\n```');
  const quality = new QualityAgentRunner(runner);
  const result = await quality.runAgent({
    task: "summarise",
    maxRetries: 0,
    outputSchema: {
      type: "object",
      properties: { summary: { type: "string" } },
      required: ["summary"],
    },
  });

  assert.equal(result.status, "completed");
  assert.deepEqual(result.structuredOutput, { summary: "ok" });
});

test("legacy enhanced-* names are recorded as the bare role", async () => {
  const { runner, names } = fakeRunner(() => "A long enough answer. ".repeat(10));
  const quality = new QualityAgentRunner(runner);
  await quality.runAgent({ task: "t", name: "enhanced-reviewer", maxRetries: 0 });
  assert.deepEqual(names, ["reviewer"]);
});

test("dev-loop runs phases with the plain role name and passes structured output", async () => {
  const { runner, names } = fakeRunner(() => "```json\n" + REVIEW_JSON + "\n```");
  const store = new ForgeryActivityStore();
  const loop = new DevLoopRunner(runner, store, process.cwd(), "run-1");
  const result = await loop.run("review this", {
    maxLoopIterations: 1,
    maxPhaseRetries: 0,
    enableLearning: false,
    phaseOrder: ["reviewer"],
  });

  assert.deepEqual(names, ["reviewer"]);
  assert.equal(result.phases.length, 1);
  assert.equal(result.phases[0].passed, true, result.phases[0].feedback);
  assert.deepEqual(result.phases[0].result.structuredOutput, { summary: "Looks good.", issues: [], approved: true });
});
