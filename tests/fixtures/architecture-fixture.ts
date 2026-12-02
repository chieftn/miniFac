export const scenario = {
  id: "Q1", attribute: "Input validation", driverIds: ["DRV1"],
  stimulusSource: "Customer", stimulus: "Submit malformed JSON", environment: "Local demonstration",
  artifact: "Submission endpoint", response: "Return HTTP 400",
  responseMeasure: { metric: "HTTP status", comparison: "eq", target: 400, unit: "status code" },
  sourceIds: ["D1"], status: "confirmed",
};
export const driver = {
  id: "DRV1", kind: "functional", statement: "Reject malformed input", stakeholders: ["Customer"],
  priority: "must", rationale: "Preserve the domain invariant", acceptanceCriteria: ["Return 400 for malformed input"],
  sourceIds: ["D1"], status: "confirmed",
};
export const fitness = {
  id: "FF1", description: "Validate malformed-request response", driverIds: ["DRV1"], scenarioIds: ["Q1"],
  criterion: { metric: "HTTP status", comparison: "eq", target: 400, unit: "status code" },
  measurement: { method: "test", procedure: "Submit malformed input and assert HTTP 400", command: "npm run test" },
  cadence: "per-change", owner: "implementation agent", sourceIds: ["D1"], status: "planned",
};
export const decision = {
  id: "ADR1", title: "Use a bounded single service", status: "proposed", driverIds: ["DRV1"],
  alternatives: [
    { option: "Single service", benefits: ["Less operational work"], liabilities: ["One deployment unit"] },
    { option: "Split services", benefits: ["Independent deployments"], liabilities: ["Distributed complexity"] },
  ],
  selectedOption: "Single service", rationale: "Interview scope", consequences: ["Deployment is coupled"],
  fitnessFunctionIds: ["FF1"], reviewTrigger: "Independent deployment becomes necessary",
  sourceIds: ["D1"], acceptanceSourceIds: [], supersedes: null,
};
export const risk = {
  id: "RISK1", description: "Unbounded bodies could consume memory", category: "technical", driverIds: ["DRV1"],
  likelihood: "unknown", impact: "medium", assessmentRationale: "No workload supplied", mitigation: "Bound request bodies",
  owner: "implementation agent", reviewTrigger: "Input size constraints change", residualRisk: "Needs validation",
  sourceIds: ["D1"], status: "open",
};
