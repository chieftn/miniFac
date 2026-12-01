import React, { useEffect, useRef, useState } from "react";
import { sessionStages, stageNames, type FactorySession, type SessionAction, type SessionStage, type SessionView } from "../shared/sessions";
import { activeStatuses, type Run } from "../shared/types";
import "./session.css";

async function api<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, body === undefined ? undefined : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `Request failed (${response.status})`);
  return result as T;
}
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const readable = (value: string) => value.replaceAll("_", " ");
const time = (value: string) => new Date(value).toLocaleString();

export function SessionApp() {
  const [sessions, setSessions] = useState<FactorySession[]>([]);
  const [selected, setSelected] = useState(() => new URLSearchParams(location.search).get("session") || "");
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [model, setModel] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  function select(id: string) {
    setSelected(id); setCreating(false); setError("");
    const url = new URL(location.href);
    if (id) url.searchParams.set("session", id); else url.searchParams.delete("session");
    history.replaceState(null, "", url);
  }
  useEffect(() => {
    let disposed = false;
    let fetching = false;
    async function refresh() {
      if (fetching) return;
      fetching = true;
      try {
        const result = await api<FactorySession[]>("/api/sessions");
        if (!disposed) setSessions(result);
      } catch (failure) { if (!disposed) setError(message(failure)); }
      finally { fetching = false; }
    }
    void refresh();
    const interval = setInterval(() => void refresh(), 1500);
    const pop = () => { setSelected(new URLSearchParams(location.search).get("session") || ""); setCreating(false); };
    window.addEventListener("popstate", pop);
    return () => { disposed = true; clearInterval(interval); window.removeEventListener("popstate", pop); };
  }, []);

  return <div className="session-app">
    <header className="session-top">
      <a className="session-brand" href="/sessions">d<span>devr / sessions</span></a>
      <a href="/">Legacy workbench ↗</a>
    </header>
    <div className="session-toolbar">
      <div><span className="session-kicker">WAVE-READY · LOCAL HOST</span><h1>Deliberate engineering.</h1></div>
      <div className="session-picker">
        <label htmlFor="session-picker">Session</label>
        <select id="session-picker" value={selected} onChange={(event) => select(event.target.value)} disabled={pending}>
          <option value="">Select a session</option>
          {selected && !sessions.some((item) => item.id === selected) && <option value={selected}>{selected}</option>}
          {sessions.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
        <button type="button" onClick={() => setCreating((value) => !value)} disabled={pending}>New session</button>
      </div>
    </div>
    {error && <div role="alert" className="session-error">{error}</div>}
    {(creating || !selected) && <section className="session-card session-create">
      <h2>Create a session</h2><p>Bring consultation notes or whiteboard text. Review the contract before permitting any execution.</p>
      <form onSubmit={(event) => {
        event.preventDefault(); setPending(true); setError("");
        void api<SessionView>("/api/sessions", { title, notes, model }).then((view) => {
          setSessions((current) => [view, ...current.filter((item) => item.id !== view.id)]);
          select(view.id); setTitle(""); setNotes(""); setModel("");
        }).catch((failure) => setError(message(failure))).finally(() => setPending(false));
      }}>
        <label htmlFor="session-title">Session title</label>
        <input id="session-title" required maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} />
        <label htmlFor="session-notes">Consultation notes / whiteboard text</label>
        <textarea id="session-notes" rows={5} maxLength={20000} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Customer outcomes, domain, constraints, open questions… Text only; images are not imported." />
        <label htmlFor="session-model">Copilot model (optional)</label>
        <input id="session-model" maxLength={100} value={model} onChange={(event) => setModel(event.target.value)} placeholder="Account default" />
        <button className="session-primary" disabled={pending || !title.trim()}>{pending ? "Creating…" : "Create session"}</button>
      </form>
    </section>}
    {selected ? <SessionPanel key={selected} id={selected} /> : <EmptyStages />}
    <footer className="session-footer">Local files · Your Copilot account and credits · Explicit approvals, never inferred acceptance</footer>
  </div>;
}

function EmptyStages() {
  return <nav className="session-stages" aria-label="Seven-stage workflow">{sessionStages.map((stage, index) =>
    <div key={stage}><span>0{index + 1}</span>{stageNames[stage]}<small>Not started</small></div>)}</nav>;
}

function SessionPanel({ id }: { id: string }) {
  const [view, setView] = useState<SessionView>();
  const [tab, setTab] = useState<SessionStage>("consultation");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [copyText, setCopyText] = useState("");
  const [notes, setNotes] = useState("");
  const [feedback, setFeedback] = useState("");
  const [objective, setObjective] = useState("");
  const [mode, setMode] = useState<"manual" | "yolo">("manual");
  const [maxRounds, setMaxRounds] = useState(1);
  const [maxMinutes, setMaxMinutes] = useState(15);
  const [consent, setConsent] = useState(false);
  const [launchConsent, setLaunchConsent] = useState(false);
  const [applicationUrl, setApplicationUrl] = useState("");
  const [remediation, setRemediation] = useState("");
  const [remediationConsent, setRemediationConsent] = useState(false);
  const [reason, setReason] = useState("");
  const [commands, setCommands] = useState("");
  const [observations, setObservations] = useState("");
  const [outcome, setOutcome] = useState<"accepted" | "changes_requested">("changes_requested");
  const [attest, setAttest] = useState(false);
  const [discussion, setDiscussion] = useState("");
  const [request, setRequest] = useState("");
  const [nextObjective, setNextObjective] = useState("");
  const alive = useRef(true);
  const mutation = useRef(false);
  const epoch = useRef(0);
  const initialized = useRef(false);
  const endpoint = `/api/sessions/${encodeURIComponent(id)}`;

  useEffect(() => {
    alive.current = true;
    let fetching = false;
    async function refresh() {
      if (fetching || mutation.current) return;
      fetching = true;
      const version = epoch.current;
      try {
        const result = await api<SessionView>(endpoint);
        if (alive.current && version === epoch.current) {
          setView(result);
          if (!initialized.current) {
            initialized.current = true; setNotes(result.notes);
            setObjective(result.cycles.at(-1)?.objective || result.title);
          }
        }
      } catch (failure) { if (alive.current && version === epoch.current) setError(message(failure)); }
      finally { fetching = false; }
    }
    void refresh();
    const interval = setInterval(() => void refresh(), 1500);
    return () => { alive.current = false; epoch.current++; clearInterval(interval); };
  }, [endpoint]);
  useEffect(() => { if (view?.stage) setTab(view.stage); }, [view?.stage]);
  const revision = view?.revisions.at(-1);
  const cycle = view?.cycles.at(-1);
  const run = view?.run;
  useEffect(() => {
    setConsent(false); setLaunchConsent(false); setRemediationConsent(false); setAttest(false);
  }, [id, revision?.number, view?.projectRevision, run?.id, run?.status, view?.stage, cycle?.number, view?.application.status]);
  useEffect(() => { setConsent(false); }, [objective, mode, maxRounds, maxMinutes]);
  useEffect(() => { setRemediationConsent(false); }, [remediation]);
  useEffect(() => { setAttest(false); }, [commands, observations, outcome]);
  useEffect(() => {
    if (cycle) setObjective(cycle.objective);
  }, [cycle?.number]);

  async function act(action: SessionAction, after?: () => void) {
    if (mutation.current) return;
    mutation.current = true; epoch.current++; setPending(true); setError(""); setNotice("");
    try {
      const result = await api<SessionView>(`${endpoint}/actions`, action);
      if (alive.current) { setView(result); after?.(); }
    } catch (failure) { if (alive.current) setError(message(failure)); }
    finally { mutation.current = false; if (alive.current) setPending(false); }
  }
  async function copy(kind: "context" | "launcher") {
    setNotice(""); setError("");
    try {
      const text = kind === "context" ? (await api<{ content: string }>(`${endpoint}/context`)).content : `npm run wave -- --session ${id}`;
      if (!alive.current) return;
      setCopyText(text);
      if (navigator.clipboard?.writeText) {
        try { await navigator.clipboard.writeText(text); if (alive.current) setNotice("Copied. Paste it yourself; nothing is injected into Copilot."); }
        catch { if (alive.current) setNotice("Clipboard unavailable. Select and copy the text below."); }
      } else setNotice("Clipboard unavailable. Select and copy the text below.");
    } catch (failure) { if (alive.current) setError(message(failure)); }
  }
  if (!view) return <section className="session-card" aria-live="polite">{error ? <div role="alert" className="session-error">{error}</div> : <p>Loading session…</p>}<EmptyStages /></section>;
  const active = !!run && activeStatuses.includes(run.status);
  const locked = pending || !!view.operation || active;
  const blocking = revision?.draft.specification.openQuestions.some((question) => question.blocking);
  const approved = !!revision?.approvedAt;
  const terminal = !!run && !active && run.status !== "awaiting_approval";
  const canInspect = terminal && ["buildout", "workbench_review"].includes(view.stage);
  const canRemediate = run?.status === "awaiting_remediation" && run.round < run.maxRounds && view.stage === "workbench_review" && !!view.projectRevision;
  const kaizenDiscussed = view.messages.some((item) => item.author === "kaizen" && !!cycle && Date.parse(item.at) >= Date.parse(cycle.assessment?.at || cycle.startedAt));
  const runningApp = ["starting", "running", "interrupted"].includes(view.application.status);
  let externalUrl = "";
  try {
    const url = new URL(applicationUrl);
    if (["http:", "https:"].includes(url.protocol)) externalUrl = url.href;
  } catch { /* An incomplete URL is not an actionable link. */ }

  return <>
    <section className="session-heading">
      <div><span className="session-kicker">SESSION {id.slice(0, 8)} · CYCLE {cycle?.number ?? "—"}</span><h2>{view.title}</h2><p>{cycle?.objective || "Consultation in progress"}</p></div>
      <div className="session-badges"><span>{stageNames[view.stage]}</span><span>Engine: {run ? readable(run.status) : "not started"}</span><span>Human: {cycle?.assessment ? readable(cycle.assessment.outcome) : "not assessed"}</span></div>
    </section>
    <nav className="session-stages" aria-label="Seven-stage workflow">{sessionStages.map((stage, index) =>
      <button key={stage} type="button" className={stage === tab ? "viewing" : ""} aria-current={view.stage === stage ? "step" : undefined} aria-pressed={tab === stage} onClick={() => setTab(stage)}>
        <span>0{index + 1}</span>{stageNames[stage]}<small>{view.stage === stage ? "Current stage" : "Inspect stage"}</small>
      </button>)}</nav>
    <div className="session-tools">
      <button onClick={() => void copy("context")}>Copy Copilot context</button>
      <button onClick={() => void copy("launcher")}>Copy Wave launcher</button>
      <small>Run the launcher from the factory directory. Context is a read-only bridge, not native chat integration.</small>
    </div>
    {notice && <p role="status" className="session-notice">{notice}</p>}
    {copyText && <details className="session-card"><summary>Copyable command / context</summary><textarea aria-label="Copyable context or command" readOnly rows={5} value={copyText} onFocus={(event) => event.target.select()} /></details>}
    {(error || view.error || run?.error || view.projectRevisionError) && <div role="alert" className="session-error">{[error, view.error, run?.error, view.projectRevisionError].filter(Boolean).join("\n")}</div>}
    {view.application.status === "interrupted" && <div className="session-warning"><strong>Application state unknown after host restart.</strong><p>The host cannot stop this formerly managed process on your behalf. Stop it yourself in your external shell, verify it is stopped, then explicitly confirm below. This confirmation does not terminate a process.</p><button disabled={pending || !!view.operation || active} onClick={() => void act({ type: "acknowledge_project_stopped" })}>I confirm I stopped the interrupted application externally</button></div>}
    {(pending || view.operation || active) && <div role="status" className="session-notice">● {view.operation || (pending ? "Request in progress; agent responses can take time…" : `Engine ${readable(run!.status)}`)} · Evidence refreshes every 1.5 seconds.</div>}
    <div className="session-layout">
      <main className="session-card session-work" aria-label="Session stage">
        <div className="session-section-heading"><h2>{stageNames[tab]}</h2><span className="session-kicker">{tab === view.stage ? "CURRENT STAGE" : "STAGE INSPECTOR"}</span></div>
        {tab === "consultation" && <>
          <p>Capture outcomes, constraints, domain language, and unresolved questions. Text input only.</p>
          <label htmlFor="intake-notes">Consultation notes / whiteboard text</label>
          <textarea id="intake-notes" rows={12} maxLength={20000} value={notes} onChange={(event) => setNotes(event.target.value)} />
          <button className="session-primary" disabled={locked || !["consultation", "generation", "architecture_review"].includes(view.stage) || approved || !notes.trim()} onClick={() => void act({ type: "intake", notes }, () => setTab("generation"))}>Save consultation</button>
          <p className="session-muted">Saving notes does not generate a contract or start a build.</p>
        </>}
        {(tab === "generation" || tab === "architecture_review") && <>
          <p>Architect generation uses persisted consultation notes and your feedback. Approval applies only to the numbered contract, never execution.</p>
          <label htmlFor="architecture-feedback">Architecture feedback / answers to questions</label>
          <textarea id="architecture-feedback" rows={4} maxLength={12000} value={feedback} onChange={(event) => setFeedback(event.target.value)} />
          <button className="session-primary" disabled={locked || !view.notes.trim() || !["consultation", "generation", "architecture_review"].includes(view.stage) || approved} onClick={() => void act({ type: "generate", feedback }, () => setFeedback(""))}>{revision ? "Revise specification" : "Generate specification"}</button>
          {revision ? <>
            <h3>Specification revision {revision.number}</h3>
            <p>{revision.approvedAt ? `Contract approved ${time(revision.approvedAt)}. Execution still requires separate consent.` : "Draft — not approved"}</p>
            <h4>Open questions</h4>
            {revision.draft.specification.openQuestions.length ? <ul>{revision.draft.specification.openQuestions.map((question, index) => <li key={index}><strong>{question.blocking ? "BLOCKING: " : "Open: "}</strong>{question.question}</li>)}</ul> : <p>No open questions recorded.</p>}
            <details open><summary>Full specification · requirements, architecture, contracts & tasks</summary><pre>{JSON.stringify(revision.draft, null, 2)}</pre></details>
            {!approved && <button className="session-primary" disabled={locked || blocking || revision.stale || view.stage !== "architecture_review"} onClick={() => void act({ type: "approve_spec", revision: revision.number }, () => setTab("buildout"))}>Approve specification revision {revision.number}</button>}
            {revision.stale && <p className="session-warning">Consultation inputs changed. Revise the specification before approval.</p>}
            {blocking && <p className="session-warning">Resolve blocking questions through architecture feedback and regenerate before approval.</p>}
          </> : <p className="session-muted">No specification generated yet.</p>}
        </>}
        {tab === "buildout" && <>
          <p>Approved contract: {approved ? `revision ${revision.number}` : "none"}. Engine completion is not human acceptance.</p>
          <label htmlFor="build-objective">Build objective</label>
          <textarea id="build-objective" rows={3} value={objective} maxLength={12000} onChange={(event) => setObjective(event.target.value)} />
          <div className="session-fields">
            <div><label htmlFor="build-mode">Execution mode</label><select id="build-mode" value={mode} onChange={(event) => setMode(event.target.value as "manual" | "yolo")}><option value="manual">Manual · pause for review</option><option value="yolo">YOLO · bounded remediation</option></select></div>
            <div><label htmlFor="build-rounds">Maximum remediation rounds</label><select id="build-rounds" value={maxRounds} onChange={(event) => setMaxRounds(Number(event.target.value))}>{[0, 1, 2, 3].map((number) => <option key={number}>{number}</option>)}</select></div>
            <div><label htmlFor="build-minutes">Time budget (minutes)</label><input id="build-minutes" type="number" min={1} max={60} value={maxMinutes} onChange={(event) => setMaxMinutes(Number(event.target.value))} /></div>
          </div>
          <div className="session-warning">Not a sandbox. Agents can modify project files, install dependencies, and execute generated scripts on this host. Use a disposable environment for untrusted inputs. YOLO is bounded, not unattended approval of outcomes.</div>
          <label className="session-checkbox"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />I authorize this build and execution on this host for the selected objective and contract revision.</label>
          <button className="session-primary" disabled={locked || !approved || !["architecture_review", "buildout"].includes(view.stage) || !!cycle?.assessment || run?.status === "awaiting_remediation" || !consent || !objective.trim() || !Number.isInteger(maxMinutes) || maxMinutes < 1 || maxMinutes > 60 || runningApp || !!view.projectPath && !view.projectRevision} onClick={() => void act({ type: "build", executionConsent: true, mode, maxRounds, maxMinutes, objective, ...(view.projectRevision ? { expectedRevision: view.projectRevision } : {}) })}>Approve & start build</button>
          {active && <button disabled={pending || !!view.operation} onClick={() => void act({ type: "cancel_build" })}>Cancel build</button>}
          {canInspect && <button disabled={locked} onClick={() => void act({ type: "inspect_run" })}>Inspect run & assess</button>}
        </>}
        {tab === "workbench_review" && <>
          <p>Review the actual reports, checks, source, and logs below. Manual mode pauses here; no finding is silently approved or fixed.</p>
          <RunEvidence run={run} />
          <label htmlFor="remediation-scope">Remediation scope / selected finding instructions</label>
          <textarea id="remediation-scope" rows={5} maxLength={10000} value={remediation} onChange={(event) => setRemediation(event.target.value)} placeholder="Name findings, files, and exact scope you approve the agent to change." />
          <label className="session-checkbox"><input type="checkbox" checked={remediationConsent} onChange={(event) => setRemediationConsent(event.target.checked)} />I approve executing remediation of this written scope on the current project revision.</label>
          <button className="session-primary" disabled={locked || !canRemediate || !remediationConsent || !remediation.trim() || runningApp} onClick={() => void act({ type: "remediate", executionConsent: true, notes: remediation, expectedRevision: view.projectRevision! }, () => setRemediation(""))}>Approve scoped remediation</button>
          <button disabled={locked || !canInspect} onClick={() => void act({ type: "inspect_run" })}>Continue to run & assess</button>
        </>}
        {tab === "run_assess" && <>
          <h3>Run the project</h3>
          <p>The host launcher requires a documented <code>npm start</code> script in the generated project. You can instead run commands in an external shell and record evidence below.</p>
          {run?.runInstructions && <pre>{run.runInstructions}</pre>}
          <p>Application: <strong>{view.application.status}</strong>{view.application.exitCode !== undefined && ` · exit ${view.application.exitCode}`}. A running process is not proof of responsiveness.</p>
          <label className="session-checkbox"><input type="checkbox" checked={launchConsent} onChange={(event) => setLaunchConsent(event.target.checked)} />I separately authorize npm start and generated application code on this host at the current project revision.</label>
          <button className="session-primary" disabled={locked || view.stage !== "run_assess" || !view.projectRevision || !launchConsent || runningApp} onClick={() => void act({ type: "start_project", executionConsent: true, expectedRevision: view.projectRevision! })}>Approve & start project</button>
          <button disabled={pending || !!view.operation || !["starting", "running"].includes(view.application.status)} onClick={() => void act({ type: "stop_project" })}>Stop project</button>
          <label htmlFor="application-url">External application URL (optional, browser-only)</label><input id="application-url" type="url" value={applicationUrl} onChange={(event) => setApplicationUrl(event.target.value)} placeholder="http://localhost:3000" />
          {externalUrl && <a className="session-app-link" href={externalUrl} target="_blank" rel="noopener noreferrer">Open application in a new tab ↗</a>}
          <p className="session-muted">URL supplied by you; the host does not discover it or verify readiness. Record observed responses below.</p>
          <h4>Application stdout / stderr</h4><pre className="session-log" aria-label="Application output">{view.application.output || "No application output recorded."}</pre>
          <h3>Human assessment</h3><p>Attest only commands you actually executed or observed. Recording an assessment does not run these commands.</p>
          <label htmlFor="assessment-commands">Executed commands (host or external shell)</label><textarea id="assessment-commands" rows={3} maxLength={12000} value={commands} onChange={(event) => setCommands(event.target.value)} placeholder="npm start; curl http://localhost:3000/health" />
          <label htmlFor="assessment-observations">Observed results / responsiveness / limitations</label><textarea id="assessment-observations" rows={4} maxLength={12000} value={observations} onChange={(event) => setObservations(event.target.value)} />
          <label htmlFor="assessment-outcome">Human decision</label><select id="assessment-outcome" value={outcome} onChange={(event) => setOutcome(event.target.value as typeof outcome)}><option value="changes_requested">Changes requested</option><option value="accepted">Accepted by human</option></select>
          <label className="session-checkbox"><input type="checkbox" checked={attest} onChange={(event) => setAttest(event.target.checked)} />I attest these commands and observations reflect actual execution, including any external shell checks.</label>
          <button className="session-primary" disabled={locked || view.stage !== "run_assess" || !view.projectRevision || !attest || !commands.trim() || !observations.trim()} onClick={() => void act({ type: "assess", commands, observations, outcome })}>Record assessment & enter kaizen</button>
        </>}
        {tab === "kaizen" && <>
          <p>Discuss evidence and lessons before drafting an improvement. Drafts are proposals; changes are not auto-applied.</p>
          {cycle?.assessment && <div className="session-inset"><h3>Recorded human assessment: {readable(cycle.assessment.outcome)}</h3><pre>{cycle.assessment.commands}</pre><p>{cycle.assessment.observations}</p><small>Revision {cycle.assessment.projectRevision}</small></div>}
          <label htmlFor="kaizen-message">Kaizen discussion</label><textarea id="kaizen-message" rows={4} value={discussion} maxLength={12000} onChange={(event) => setDiscussion(event.target.value)} />
          <button className="session-primary" disabled={locked || view.stage !== "kaizen" || !discussion.trim()} onClick={() => void act({ type: "discuss", message: discussion }, () => setDiscussion(""))}>Discuss with kaizen</button>
          <label htmlFor="improvement-request">Improvement proposal request</label><textarea id="improvement-request" rows={3} value={request} maxLength={12000} onChange={(event) => setRequest(event.target.value)} placeholder="Specify the lesson and intended target: specification or factory guidance." />
          <button disabled={locked || view.stage !== "kaizen" || !kaizenDiscussed || !request.trim()} onClick={() => void act({ type: "draft_improvement", request }, () => setRequest(""))}>Draft improvement proposal</button>
          {!kaizenDiscussed && <p className="session-muted">A kaizen discussion must be recorded before drafting or beginning another cycle.</p>}
          {view.improvements.map((proposal) => <article key={proposal.id} className="session-inset"><h3>{proposal.title}</h3><span className="session-kicker">{proposal.target} · {proposal.status} · cycle {proposal.cycle}</span><h4>Evidence</h4><p>{proposal.evidence}</p><h4>Lesson</h4><p>{proposal.lesson}</p><h4>Proposed guidance</h4><pre>{proposal.guidance}</pre>
            <p className="session-muted">{proposal.target === "specification" ? "Approval accepts a lesson for the next specification negotiation. It does not change the current contract." : "Approval adopts guidance for future factory requests. It does not modify factory source or prove the guidance effective."}</p>
            {proposal.status === "proposed" && <button disabled={locked || view.stage !== "kaizen" || proposal.cycle !== cycle?.number} onClick={() => void act({ type: "adopt_improvement", proposalId: proposal.id })}>Approve proposal: {proposal.title}</button>}</article>)}
          <label htmlFor="next-objective">Next cycle objective</label><textarea id="next-objective" rows={3} value={nextObjective} maxLength={12000} onChange={(event) => setNextObjective(event.target.value)} />
          <button className="session-primary" disabled={locked || view.stage !== "kaizen" || !cycle?.assessment || !kaizenDiscussed || !nextObjective.trim() || runningApp} onClick={() => void act({ type: "next_cycle", objective: nextObjective }, () => { setNextObjective(""); setCommands(""); setObservations(""); setRequest(""); })}>Begin next cycle</button>
        </>}
        {approved && <details className="session-reopen"><summary>Change the approved contract</summary><p>Contract changes require reopening and a new explicit approval, not a remediation side effect.</p><label htmlFor="reopen-reason">Reason to reopen specification</label><textarea id="reopen-reason" rows={3} value={reason} maxLength={12000} onChange={(event) => setReason(event.target.value)} /><button disabled={locked || !reason.trim() || runningApp || !!cycle?.assessment} onClick={() => void act({ type: "reopen_spec", reason }, () => setReason(""))}>Reopen specification</button></details>}
      </main>
      <aside className="session-card session-conversation">
        <h2>Session record</h2><p className="session-muted">Persisted human, architect, and kaizen messages. No simulated progress.</p>
        <div className="session-messages">{view.messages.length ? view.messages.map((item, index) => <article key={`${item.at}-${index}`}><div><strong>{item.author}</strong><time>{time(item.at)}</time></div><pre>{item.text}</pre></article>) : <p>No messages recorded.</p>}</div>
      </aside>
    </div>
    <section className="session-card"><h2>Project & evidence</h2><p className="session-path">{view.projectPath || "No project created yet."}</p>{view.projectRevision && <p className="session-muted">Current project revision: <code>{view.projectRevision}</code></p>}{run?.stopReason && <p className="session-notice">Engine stop reason: {run.stopReason}</p>}
      {view.projectPath ? <SourceBrowser endpoint={endpoint} revision={view.projectRevision} status={run?.status} /> : <p className="session-muted">Code browser becomes available when a project exists.</p>}
      {tab !== "workbench_review" && <details><summary>Specialist findings & executed checks</summary><RunEvidence run={run} /></details>}
      <details open={active}><summary>Engine activity · {run?.events.length ?? 0} recorded events</summary><div className="session-log" aria-label="Engine activity">{run?.events.length ? [...run.events].reverse().map((event, index) => <article key={`${event.at}-${index}`}><small>{time(event.at)} · {event.agent}</small><pre>{event.message}</pre></article>) : <p>No engine activity yet.</p>}</div></details>
    </section>
    <section className="session-card"><h2>Version history & learning</h2>
      <details><summary>Specification revisions ({view.revisions.length})</summary>{[...view.revisions].reverse().map((item) => <details key={item.number}><summary>Revision {item.number} · {time(item.at)} · {item.approvedAt ? "human approved" : "draft"}</summary><pre>{JSON.stringify(item.draft, null, 2)}</pre></details>)}</details>
      <details><summary>Cycles & run history ({view.cycles.length})</summary>{[...view.cycles].reverse().map((item) => <article className="session-inset" key={item.number}><h3>Cycle {item.number}: {item.objective}</h3><p>Contract revision: {item.specificationRevision ?? "not selected"} · {item.closedAt ? "closed" : "open"}</p><ul>{item.runIds.map((runId) => <li key={runId}><code>{runId}</code>{runId === run?.id ? ` · latest engine state: ${readable(run.status)}` : <HistoricalRun id={runId} />}</li>)}</ul>{item.assessment && <><p>Human: {readable(item.assessment.outcome)}</p><pre>{item.assessment.commands}</pre><p>{item.assessment.observations}</p></>}</article>)}</details>
      {!!run?.snapshots?.length && <details><summary>Latest run project snapshots ({run.snapshots.length})</summary>{[...run.snapshots].reverse().map((snapshot) => <article key={snapshot.id} className="session-inset"><h3>{snapshot.label}</h3><p>{time(snapshot.at)}</p><p className="session-path">Revision {snapshot.revision}</p><p className="session-path">{snapshot.directory}</p></article>)}</details>}
      <details><summary>Adopted factory guidance ({view.guidance.length})</summary>{view.guidance.map((item) => <article key={item.id} className="session-inset"><h3>{item.title}</h3><pre>{item.guidance}</pre><small>{time(item.adoptedAt)}</small></article>)}</details>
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
  return <details onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>Inspect historical run evidence</summary>
    <p className="session-muted">Evidence from this saved run; the current source may have changed since its reviews.</p>
    {error ? <p role="alert">{error}</p> : run ? <><p>Engine: {readable(run.status)}</p><RunEvidence run={run} /></> : <p>Loading saved evidence...</p>}
  </details>;
}

function RunEvidence({ run }: { run?: Run }) {
  return <div className="session-evidence">
    <h3>Specialist findings</h3>
    {!run?.reviews.length && <p className="session-muted">No specialist reports recorded.</p>}
    {run?.reviews.map((round) => <section key={round.round}><h4>Review round {round.round + 1}</h4>{Object.entries(round.reports).map(([role, report]) => report && <article className="session-inset" key={role}><h3>{role} · {report.findings.length} findings</h3><p>{report.summary}</p>{report.findings.map((finding, index) => <div className="session-finding" key={index}><strong>{finding.severity.toUpperCase()} · {finding.title}</strong><code>{finding.file}:{finding.line}</code><p>{finding.evidence}</p><p>Recommendation: {finding.recommendation}</p></div>)}</article>)}</section>)}
    <h3>Executed checks</h3><p className="session-muted">Actual recorded command exit codes, not agent claims. Passing checks alone do not establish acceptance.</p>
    {!run?.checks.length && <p>No executed checks recorded.</p>}
    {run?.checks.map((check, index) => <details key={`${check.at}-${index}`}><summary><strong className={check.exitCode === 0 ? "session-pass" : "session-fail"}>{check.exitCode === 0 ? "PASS" : "FAIL"}</strong> · {check.command} · exit {check.exitCode} · round {check.round + 1}</summary><pre>{check.output || "(no output)"}</pre></details>)}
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
  return <details><summary>Code browser · {files.length} files</summary>
    <button onClick={() => setRefresh((value) => value + 1)}>Refresh source files</button>
    {error && <p role="alert" className="session-error">{error}</p>}
    <div className="session-source"><div aria-label="Project files">{files.map((path) => <button key={path} aria-pressed={file === path} onClick={() => void open(path)}>{path}</button>)}{!files.length && <p>No project files yet.</p>}</div><div><h3>{file || "Select a file"}</h3><pre aria-label="Source content">{content}</pre></div></div>
  </details>;
}
