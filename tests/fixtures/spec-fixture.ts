import type { SpecPackage, Specification } from "../../src/shared/specifications.js";
import { createHash } from "node:crypto";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

export function sampleSpecification(source = "D1"): Specification {
  return {
    title: "Interview JSON service",
    problem: "Build a small validated JSON web service.",
    inScope: ["One endpoint"], outOfScope: ["Authentication"], constraints: ["Node.js; 30 minutes"],
    requirements: [{ id: "R1", description: "Validate submitted values", acceptanceCriteria: ["Invalid values return HTTP 400"], sourceIds: [source] }],
    assumptions: [{ statement: "Single-user demonstration", consequence: "No authentication is implemented" }],
    openQuestions: [],
    architecture: {
      context: "Customer -> Service. No external dependencies.",
      containers: "One Node.js service; no database.",
      decisions: [{ decision: "Use an in-memory bounded store", rationale: "Interview scope", alternatives: ["Persistent database deferred"] }],
    },
    domain: {
      entities: [{ name: "Submission", attributes: ["value: string"], invariants: ["value is nonempty"] }],
      relationships: [],
      workflows: [{ name: "Submit value", steps: ["Validate request", "Return result"], failureCases: ["Malformed request returns 400"] }],
    },
    contracts: [{
      name: "Submit", protocol: "HTTP", operation: "POST /submissions", input: '{"value": "nonempty string"}',
      output: '201 {"value": "string"}', errors: ["400 for missing value"],
    }],
    tasks: [{
      id: "T1", title: "Implement and validate the endpoint", goal: "Write a working service and tests",
      dependsOn: [], requirementIds: ["R1"], ownedFiles: ["service.ts", "service.test.ts", "package.json", "README.md"],
      verification: ["npm run test and npm run build pass; invalid input returns 400"],
    }],
    quality: {
      testing: ["Test valid and malformed inputs"], security: ["Bound request bodies"],
      performance: ["Keep per-request work constant; latency target not specified"],
      operations: ["Document startup and include a health check"],
    },
  };
}

export function samplePackage(): SpecPackage {
  return {
    format: "devr-spec", version: 1, approval: "human", approvedAt: "2026-11-24T19:00:00.000Z",
    sources: [{ id: "D1", label: "Problem statement", kind: "discussion", sha256: hash("Build a validated JSON service") }],
    specification: sampleSpecification(),
  };
}
