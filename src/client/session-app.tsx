import React, { useEffect, useId, useRef, useState } from "react";
import { sessionStages, stageNames, type SessionStage, type SessionView } from "../shared/sessions";
import { activeStatuses, type Run } from "../shared/types";
import { workflowStatus } from "../shared/workflow";
import { evidenceBinding } from "../shared/process-evidence";
import "./session.css";

async function api<T>(url: string): Promise<T> {
  const response = await fetch(url);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status})`);
  return result as T;
}
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const readable = (value: string) => value.replaceAll("_", " ");
const time = (value: string) => new Date(value).toLocaleString();
const stageDescriptions: Record<SessionStage, string> = {
  consultation: "Define this cycle's objective from the desired outcome, problem, intended users, and constraints through conversation. Capture confirmed inputs and unresolved questions before drafting a specification.",
  generation: "Turn the cycle objective into a concrete, versioned specification covering scope, acceptance criteria, architecture, contracts, and implementation tasks. Later cycles carry forward the objective agreed in Reflect. A draft is not an approved contract or permission to build.",
  architecture_review: "Examine and refine the complete specification, including its architecture, assumptions, and blocking questions. Your explicit approval establishes the contract; authorizing execution is a separate decision.",
  buildout: "Implement the approved contract within the scope and limits you explicitly authorize. Bounded workers change the project and record their work; requirements do not change implicitly.",
  workbench_review: "Check the implementation against the approved contract using executed checks and independent security, performance, correctness, and maintainability reviews. Build and Align repeat within authorized repair and time limits. Exhaustion stops automation for a human decision; it is not success or permission to continue.",
  run_assess: "Review the automated findings and the delivered product against the approved specification. Exercise the actual project and record the commands you ran and outcomes you personally observed. Then explicitly accept the result or request changes in Copilot. Factory-managed startup is optional if you exercised the project in your own shell.",
  kaizen: "Look back at both the result and how the work was done, in the spirit of kaizen. Discuss evidence and root causes, then propose small improvements to the specification or factory behavior. Adoption and another cycle each require your explicit decision.",
};

export function SessionApp() {
  const [selected, setSelected] = useState(() => new URLSearchParams(location.search).get("session") || "");
  useEffect(() => {
    const pop = () => setSelected(new URLSearchParams(location.search).get("session") || "");
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);
  return <div className="session-app">
    {selected ? <SessionPanel key={selected} id={selected} /> : <section className="session-card"><a className="session-brand" href="/sessions">miniFac</a><h2>Your conversation leads</h2><p>Submissions, clarification, explicit approvals, Ask, and cancellation happen in Copilot. This companion presents saved state, artifacts, and history.</p></section>}
    <footer className="session-footer">Local files · Your Copilot account and credits · Explicit native confirmations, never inferred acceptance</footer>
  </div>;
}

function HelpPopover({ label, children }: { label: string; children: React.ReactNode }) {
  const id = useId();
  return <>
    <button type="button" className="session-help-trigger" aria-label={label} popoverTarget={id}>?</button>
    <div id={id} popover="auto" role="note" aria-label={label} className="session-help-popover">
      <h3>{label}</h3>
      {children}
      <button type="button" popoverTarget={id} popoverTargetAction="hide">Close</button>
    </div>
  </>;
}

function SessionPanel({ id }: { id: string }) {
  const [view, setView] = useState<SessionView>();
  const [tab, setTab] = useState<SessionStage>("consultation");
  const [error, setError] = useState("");
  useEffect(() => {
    let disposed = false;
    let fetching = false;
    async function refresh() {
      if (fetching) return;
      fetching = true;
      try {
        const result = await api<SessionView>(`/api/sessions/${encodeURIComponent(id)}`);
        if (!disposed) { setView(result); setError(""); }
      } catch (failure) { if (!disposed) setError(message(failure)); }
      finally { fetching = false; }
    }
    void refresh();
    const interval = setInterval(() => void refresh(), 1500);
    return () => { disposed = true; clearInterval(interval); };
  }, [id]);
  useEffect(() => { if (view?.stage) setTab(view.stage); }, [view?.stage]);
  if (!view) return <section className="session-card" aria-live="polite">{error ? <div role="alert">{error}</div> : <p>Loading session…</p>}</section>;
  const flow = workflowStatus(view);
  const cycle = view.cycles.at(-1);
  const revision = view.revisions.at(-1);
  const run = view.run;
  const active = !!run && activeStatuses.includes(run.status);
  const engineStage = run && !["implementing", "remediating"].includes(run.status) ? "workbench_review" : "buildout";
  return <>
    <div className="session-anchor">
      <section className="session-heading">
        <div><div className="session-identity"><a className="session-brand" href="/sessions">miniFac</a><span className="session-kicker">SESSION {id.slice(0, 8)} · CYCLE {cycle?.number ?? "—"}</span></div><h2>{view.title}</h2>{cycle?.objective && <p>Cycle objective: {cycle.objective}</p>}</div>
      </section>
      <nav className="session-stages" aria-label="Seven-stage workflow">{sessionStages.map((stage, index) =>
        <button key={stage} type="button" className={stage === tab ? "viewing" : ""} aria-current={view.stage === stage ? "step" : undefined} aria-pressed={tab === stage} onClick={() => setTab(stage)}>
          <span>0{index + 1}</span>
          <strong className="session-stage-title">{stageNames[stage]}</strong>
          <small className="session-stage-status">{stage === engineStage ? `Engine: ${readable(flow.engine)}`
            : stage === "run_assess" ? `Human: ${readable(flow.humanAssessment)}` : null}</small>
        </button>)}</nav>
    </div>
    {(error || flow.error) && <div role="alert" className="session-error">{[error, flow.error].filter(Boolean).join("\n")}</div>}
    <section className="session-card session-copilot" aria-label="Current status">
      <div className="session-next-heading">
        <h2>{flow.handoff?.title ?? (view.operation || active ? "Work in progress" : "What's next")}</h2>
        <HelpPopover label="Continue in Copilot">
          <p>In the connected CLI, ask <strong>“What’s next?”</strong>, <strong>“Ask”</strong>, <strong>“Status”</strong>, or <strong>“Cancel active work”</strong>. Copilot offers stage-specific prompts and exact confirmations.</p>
          <p>Dismissing a prompt does not approve an action or stop a worker. Explicit cancellation stops work without deleting this session.</p>
          {flow.latestEvent && <details><summary>Latest recorded engine event</summary><small>{time(flow.latestEvent.at)} · {flow.latestEvent.agent}</small><pre>{flow.latestEvent.message}</pre></details>}
        </HelpPopover>
      </div>
      <p role="status">{flow.next}</p>
    </section>
    <div className="session-activity-row">
      <p className="session-activity">{view.copilot?.lastSeenAt ? <>Last Copilot tool activity <time dateTime={view.copilot.lastSeenAt}>{time(view.copilot.lastSeenAt)}</time></> : "No Copilot tool activity recorded."}</p>
      <HelpPopover label="About Copilot tool activity">
        <p>This timestamp records the last Copilot tool activity, not proof of a live CLI connection.</p>
        <p>This view refreshes every 1.5 seconds; an idle CLI is not guaranteed unsolicited notifications.</p>
      </HelpPopover>
    </div>
    <section className="session-card" aria-label="Session stage">
      <h2>{stageNames[tab]}</h2>
      <p className="session-stage-context">{stageDescriptions[tab]}</p>
      {tab === "consultation" && <><p>Confirmed inputs and unresolved questions, saved from the conversation.</p><pre>{view.notes || "No consultation inputs recorded yet."}</pre></>}
      {(tab === "generation" || tab === "architecture_review") && (revision ? <>
        <h3>Specification revision {revision.number}</h3>
        <p>{revision.approvedAt ? `Contract approved ${time(revision.approvedAt)}. Execution requires separate consent.` : "Draft — not approved"}</p>
        {revision.stale && <p className="session-warning">Inputs changed. Revise this draft before approval.</p>}
        <h4>Open questions</h4>{revision.draft.specification.openQuestions.length ? <ul>{revision.draft.specification.openQuestions.map((item, index) => <li key={index}>{item.blocking ? "BLOCKING: " : "Open: "}{item.question}</li>)}</ul> : <p>No open questions recorded.</p>}
        <details><summary>Full specification · requirements, architecture, contracts & tasks</summary><pre>{JSON.stringify(revision.draft, null, 2)}</pre></details>
      </> : <p>No specification published. Request drafting in Copilot when ready.</p>)}
      {(tab === "buildout" || tab === "workbench_review") && <>
        <p>Engine: {readable(flow.engine)}. Engine completion is not human acceptance.</p>
        {run?.execution && <pre>{JSON.stringify(run.execution, null, 2)}</pre>}
        {run?.stopReason && <p className="session-notice">{run.stopReason}</p>}
        <RunEvidence run={run} currentRevision={view.projectRevision} />
      </>}
      {tab === "run_assess" && <>
        {cycle?.assessment ? <><h3>Human assessment: {readable(cycle.assessment.outcome)}</h3><pre>{cycle.assessment.commands}</pre><p>{cycle.assessment.observations}</p><small>Human attestation · {evidenceBinding(cycle.assessment.projectRevision, view.projectRevision)} · revision {cycle.assessment.projectRevision}</small></> : <>
          <h3>Your decision</h3>
          <p>Review both the automated findings and the actual product against the approved specification.</p>
          <p>In Copilot, choose <strong>Accept result</strong> or <strong>Request changes</strong>. Both require your actual hands-on commands and observations, followed by explicit confirmation.</p>
          <p>Factory-managed startup is optional. Execution in your own project shell counts; you do not need to launch the app again here.</p>
        </>}
        <p>Application: <strong>{view.application.status}</strong>{view.application.exitCode !== undefined && ` · exit ${view.application.exitCode}`}. A process running is not proof of responsiveness.</p>
        {view.application.status === "interrupted" && <p className="session-warning">Application state is unknown after restart. Stop it externally and confirm that fact through Copilot; acknowledgement does not terminate a process.</p>}
        {run?.runInstructions && <pre>{run.runInstructions}</pre>}
        <pre className="session-log" aria-label="Application output">{view.application.output || "No application output recorded."}</pre>
      </>}
      {tab === "kaizen" && <><p>Discuss evidence in Copilot before requesting an improvement draft. Proposals are not adopted guidance.</p>
        {view.improvements.map((item) => <article key={item.id} className="session-inset"><h3>{item.title}</h3><span>{item.target} · {item.status} · cycle {item.cycle}</span><h4>Evidence</h4><p>{item.evidence}</p><h4>Lesson</h4><p>{item.lesson}</p><h4>Guidance</h4><pre>{item.guidance}</pre></article>)}
      </>}
    </section>
    {!!view.copilot?.requests.length && <details className="session-card"><summary>Action requests & decisions ({view.copilot.requests.length})</summary>
      <p>Review and decide in the connected CLI. A pending request grants no permission.</p>
      {view.copilot.requests.map((item) => <article key={item.id} className="session-inset"><h3>{readable(item.action.type)} · {item.status}</h3><p>{item.reason}</p><pre>{JSON.stringify(item.action, null, 2)}</pre>
        <p className="session-path">Request {item.id}<br />State {item.basis}<br />Project {item.projectRevision || "None"}<br />Run {item.runId || "None"}</p>
        {item.status === "pending" && view.bridgeVersion && item.basis !== view.bridgeVersion && <p className="session-warning">Expired binding. Re-propose against current evidence in Copilot.</p>}
        {item.error && <p role="alert">{item.error}</p>}
      </article>)}
    </details>}
    <section className="session-card"><h2>Project & evidence</h2><p className="session-path">{view.projectPath || "No project created yet."}</p>
      {view.projectRevision && <p className="session-path">Current project revision: {view.projectRevision}</p>}
      {view.projectPath && <SourceBrowser endpoint={`/api/sessions/${encodeURIComponent(id)}`} revision={view.projectRevision} status={run?.status} />}
      <details><summary>Specialist findings & executed checks</summary><RunEvidence run={run} currentRevision={view.projectRevision} /></details>
      <details><summary>Documentation corrections ({view.corrections?.length ?? 0})</summary>
        <p>Separate from the original build and human acceptance. A documentation correction does not rerun or replace historical checks or reviews.</p>
        {view.corrections?.map((item) => <article className="session-inset" key={item.id}><h3>{item.status} · {item.objective}</h3>
          <p>Authorized files: {item.files.join(", ")}</p><p className="session-path">Before: {item.beforeRevision}<br />After: {item.afterRevision ?? "not captured"}</p>
          {item.summary && <p>Agent-reported summary: {item.summary}</p>}
          {item.verification && <><p>Factory verification: {item.verification.details}</p><p>{evidenceBinding(item.verification.projectRevision, view.projectRevision)}</p><p>Changed: {item.verification.changedFiles.join(", ")}</p></>}
          {item.error && <p role="alert">{item.error}</p>}
          <details><summary>Correction source snapshots</summary>{item.snapshots.map((snapshot) => <p className="session-path" key={snapshot.id}>{snapshot.label}<br />{snapshot.revision}<br />{snapshot.directory}</p>)}</details>
        </article>)}
      </details>
      <details><summary>Factory-observed runtime evidence ({view.runtimeEvidence?.length ?? 0})</summary>
        <p>Point-in-time HTTP and shutdown observations, not continuous health monitoring or human acceptance.</p>
        {view.runtimeEvidence?.map((item) => <article className="session-inset" key={item.id}><h3>{item.kind} · {item.outcome}</h3><p>{item.details}</p>
          <small>{time(item.at)} · factory observed · {evidenceBinding(item.projectRevision, view.projectRevision)} · {item.kind === "readiness" && view.application.status === "running" && item.startedAt === view.application.startedAt ? "latest application launch" : "historical runtime observation"}</small>
          <pre>{JSON.stringify(item, null, 2)}</pre>
        </article>)}
      </details>
      <details open={active}><summary>Engine activity · {run?.events.length ?? 0} recorded events</summary><div className="session-log" aria-label="Engine activity">{run?.events.length ? [...run.events].reverse().map((event, index) => <article key={`${event.at}-${index}`}><small>{time(event.at)} · {event.agent}</small><pre>{event.message}</pre></article>) : <p>No engine activity yet.</p>}</div></details>
    </section>
    <details className="session-card"><summary>Session history · {view.messages.length} recorded messages</summary>
      <p className="session-muted">Tool-reported exchanges and summaries, not an automatically captured exact CLI transcript.</p>
      <div className="session-messages">{view.messages.map((item, index) => <article key={`${item.at}-${index}`}><div><strong>{item.author === "kaizen" ? stageNames.kaizen : item.author}</strong><time>{time(item.at)}</time></div><pre>{item.text}</pre></article>)}</div>
    </details>
    <section className="session-card"><h2>Version history & learning</h2>
      <details><summary>Specification revisions ({view.revisions.length})</summary>{[...view.revisions].reverse().map((item) => <details key={item.number}><summary>Revision {item.number} · {time(item.at)} · {item.approvedAt ? "human approved" : "draft"}</summary><pre>{JSON.stringify(item.draft, null, 2)}</pre></details>)}</details>
      <details><summary>Cycles & run history ({view.cycles.length})</summary>{[...view.cycles].reverse().map((item) => <article className="session-inset" key={item.number}><h3>Cycle {item.number}: {item.objective}</h3><p>Contract revision: {item.specificationRevision ?? "not selected"} · {item.closedAt ? "closed" : "open"}</p>{item.runIds.map((runId) => <div key={runId}><code>{runId}</code><HistoricalRun id={runId} /></div>)}{item.assessment && <><p>Human: {readable(item.assessment.outcome)}</p><pre>{item.assessment.commands}</pre><p>{item.assessment.observations}</p></>}</article>)}</details>
      {!!run?.snapshots?.length && <details><summary>Project snapshots ({run.snapshots.length})</summary>{[...run.snapshots].reverse().map((item) => <article key={item.id}><h3>{item.label}</h3><p className="session-path">{item.revision}<br />{item.directory}</p></article>)}</details>}
      <details><summary>Adopted factory guidance ({view.guidance.length})</summary>{view.guidance.map((item) => <article key={item.id}><h3>{item.title}</h3><pre>{item.guidance}</pre><small>{time(item.adoptedAt)}</small></article>)}</details>
    </section>
  </>;
}

function HistoricalRun({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const [run, setRun] = useState<Run>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    let disposed = false;
    void api<Run>(`/api/runs/${encodeURIComponent(id)}`).then((result) => {
      if (!disposed) { setRun(result); setError(""); }
    }).catch((failure) => { if (!disposed) setError(message(failure)); });
    return () => { disposed = true; };
  }, [open, id]);
  return <details onToggle={(event) => setOpen(event.currentTarget.open)}><summary>Inspect historical run evidence</summary>
    <p className="session-muted">Saved evidence; current source may have changed since these reviews.</p>
    {error ? <p role="alert">{error}</p> : run ? <><p>Engine: {readable(run.status)}</p><RunEvidence run={run} /></> : <p>Loading saved evidence...</p>}
  </details>;
}

function RunEvidence({ run, currentRevision }: { run?: Run; currentRevision?: string }) {
  return <div className="session-evidence">
    <h3>Specialist findings</h3>
    {!run?.reviews.length && <p>No specialist reports recorded.</p>}
    {run?.reviews.map((round) => <section key={round.round}><h4>Review round {round.round + 1}</h4><p>{round.observer === "agent" ? "Agent review" : "Observer unknown (legacy evidence)"} · {evidenceBinding(round.projectRevision, currentRevision)}</p>{round.projectRevision && <p className="session-path">{round.projectRevision}{round.at && ` · ${time(round.at)}`}</p>}{Object.entries(round.reports).map(([role, report]) => report && <article className="session-inset" key={role}><h3>{role} · {report.findings.length} findings</h3><p>{report.summary}</p>{report.findings.map((item, index) => <div className="session-finding" key={index}><strong>{item.severity.toUpperCase()} · {item.title}</strong><code>{item.file}:{item.line}</code><p>{item.evidence}</p><p>Recommendation: {item.recommendation}</p></div>)}</article>)}</section>)}
    <h3>Executed checks</h3><p>Recorded command exit codes, not agent claims. Passing checks alone do not establish acceptance.</p>
    {!run?.checks.length && <p>No executed checks recorded.</p>}
    {run?.checks.map((check, index) => <details key={`${check.at}-${index}`}><summary><strong className={check.exitCode === 0 ? "session-pass" : "session-fail"}>{check.exitCode === 0 ? "PASS" : "FAIL"}</strong> · {check.command} · exit {check.exitCode} · round {check.round + 1} · {evidenceBinding(check.projectRevision, currentRevision)}</summary><p>{check.observer === "factory" ? "Factory-observed command" : "Observer unknown (legacy evidence)"} · {time(check.at)}</p>{check.projectRevision && <p className="session-path">{check.projectRevision}</p>}<pre>{check.output || "(no output)"}</pre></details>)}
  </div>;
}

function SourceBrowser({ endpoint, revision, status }: { endpoint: string; revision?: string; status?: string }) {
  const [files, setFiles] = useState<string[]>([]);
  const [file, setFile] = useState("");
  const [content, setContent] = useState("");
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const request = useRef(0);
  useEffect(() => {
    let disposed = false;
    request.current++; setContent(""); setFile("");
    void api<string[]>(`${endpoint}/files`).then((result) => { if (!disposed) { setFiles(result); setError(""); } }).catch((failure) => { if (!disposed) setError(message(failure)); });
    return () => { disposed = true; request.current++; };
  }, [endpoint, revision, status, refresh]);
  async function open(path: string) {
    const version = ++request.current;
    setFile(path); setContent("Loading…"); setError("");
    try {
      const result = await api<{ content: string }>(`${endpoint}/files?path=${encodeURIComponent(path)}`);
      if (version === request.current) setContent(result.content);
    } catch (failure) { if (version === request.current) { setContent(""); setError(message(failure)); } }
  }
  return <details><summary>Code browser · {files.length} files</summary><button onClick={() => setRefresh((value) => value + 1)}>Refresh source files</button>
    {error && <p role="alert">{error}</p>}
    <div className="session-source"><div aria-label="Project files">{files.map((path) => <button key={path} aria-pressed={file === path} onClick={() => void open(path)}>{path}</button>)}{!files.length && <p>No project files yet.</p>}</div><div><h3>{file || "Select a file"}</h3><pre aria-label="Source content">{content}</pre></div></div>
  </details>;
}
