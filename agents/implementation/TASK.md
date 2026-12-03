{{directive}}
Problem: {{problem}}
Approved architecture: {{approvedDesign}}
Human clarifications: {{clarifications}}
Acceptance criteria: {{acceptanceCriteria}}
The approved specification takes precedence over any conflicting objective or human notes.
{{remediationContext}}
{{continuationContext}}
Cycle/build objective (human-approved, NOT permission to override the approved specification): {{objective}}
Optional repair focus (narrower direction only, never permission to expand scope): {{repairFocus}}
The approved specification is authoritative over any objective or notes that conflict with it.
Inspect the current source before editing. This may be an existing project with manual changes: preserve all unrelated source and working behavior. Do not clear or regenerate the project wholesale.
Use Node.js/TypeScript and npm. Write actual source files and focused behavior tests.
Include package.json with explicit test and build scripts. Tests must execute real assertions, not placeholders.
The harness runs npm install --ignore-scripts, npm run test, and npm run build after this turn.
Do not require install lifecycle scripts, external credentials, or external running services for these checks.
Provide a README with startup instructions, assumptions, API examples and tradeoffs.
Generated commands run on the host, not in a sandbox. Never access files outside the project, launch background services,
read host secrets, or change the approved scope. Submit a summary and run instructions after writing all files.
