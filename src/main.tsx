import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { activeStatuses, reviewers, type Run } from "../shared/types";
import { SessionApp } from "./session-app";
import "./styles.css";

async function api<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, body === undefined ? undefined : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "Request failed");
  return result;
}
const label = (value: string) => value.replaceAll("_", " ");
const tabs = ["Architecture", "Project", "Reviews", "Validation", "Activity"] as const;
type Tab = (typeof tabs)[number];

function App() {
  const [runs, setRuns] = useState<Run[]>([]);
  const [selected, setSelected] = useState("");
  const [brief, setBrief] = useState("");
  const [model, setModel] = useState("");
  const [maxRounds, setMaxRounds] = useState(2);
  const [inputMode, setInputMode] = useState("spec");
  const [specPackage, setSpecPackage] = useState<unknown>();
  const [specName, setSpecName] = useState("");
  const [tab, setTab] = useState<Tab>("Architecture");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [design, setDesign] = useState("");
  const [notes, setNotes] = useState("");
  const [consent, setConsent] = useState(false);
  const [files, setFiles] = useState<string[]>([]);
  const [file, setFile] = useState("");
  const [content, setContent] = useState("");
  const run = runs.find((item) => item.id === selected);
  const busy = runs.some((item) => activeStatuses.includes(item.status));

  useEffect(() => {
    let disposed = false;
    const refresh = async () => {
      try {
        const result = await api<Run[]>("/api/runs");
        if (!disposed) {
          setRuns(result);
          setSelected((id) => id || result[0]?.id || "");
        }
      } catch (failure) { if (!disposed) setError(String(failure)); }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 1500);
    return () => { disposed = true; clearInterval(timer); };
  }, []);

  useEffect(() => {
    setDesign(run?.approvedDesign ?? run?.architecture?.design ?? "");
    setNotes(run?.approvalNotes ?? "");
    setConsent(false);
  }, [run?.id, run?.architecture?.design, run?.approvedDesign, run?.approvalNotes]);

  useEffect(() => {
    let disposed = false;
    setFiles([]); setFile(""); setContent("");
    if (tab === "Project" && selected) {
      api<string[]>(`/api/runs/${selected}/files`).then((result) => {
        if (!disposed) setFiles(result);
      }).catch((failure) => { if (!disposed) setError(String(failure)); });
    }
    return () => { disposed = true; };
  }, [tab, selected, run?.status, run?.round]);

  async function action(work: () => Promise<void>) {
    setPending(true); setError("");
    try { await work(); } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setPending(false); }
  }
  function update(result: Run) {
    setRuns((current) => [result, ...current.filter((item) => item.id !== result.id)]);
    setSelected(result.id);
  }

  return <div className="workbench">
    <aside className="sidebar">
      <a className="brand" href="/"><span className="brand-mark">d</span>devr<span className="version">workbench</span></a>
      <div className="side-label">ENGINEERING HARNESS</div>
      <h1>Think clearly.<br />Build deliberately.</h1>
      <p className="muted">A problem-to-project workflow with architecture approval and independent review.</p>
      <form onSubmit={(event) => {
        event.preventDefault();
        void action(async () => {
          update(inputMode === "spec"
            ? await api<Run>("/api/specifications/import", { package: specPackage, model, maxRounds })
            : await api<Run>("/api/runs", { brief, model, maxRounds }));
          setTab("Architecture");
        });
      }}>
        <label htmlFor="input-mode">Factory input</label>
        <select id="input-mode" value={inputMode} onChange={(event) => setInputMode(event.target.value)}>
          <option value="spec">Approved wingman specifications</option>
          <option value="brief">Problem brief (legacy architecture flow)</option>
        </select>
        {inputMode === "spec" ? <>
          <label htmlFor="manifest">Approved specification manifest</label>
          <input id="manifest" type="file" accept=".json,application/json" onChange={(event) => {
            const file = event.target.files?.[0];
            setSpecPackage(undefined); setSpecName("");
            if (file) void action(async () => {
              if (file.size > 160000) throw new Error("Manifest file exceeds 160 KB.");
              const value: unknown = JSON.parse(await file.text());
              setSpecPackage(value); setSpecName(file.name);
            });
          }} />
          <p className="muted">{specName || "Run npm run wingman, approve the specs, then select manifest.json."}</p>
          <p className="footnote">Import preserves the approved architecture. It does not start implementation.</p>
        </> : <>
          <label htmlFor="brief">Problem brief</label>
          <textarea id="brief" placeholder="Paste the interview problem. Include constraints, expected behavior, and time budget..." value={brief} onChange={(event) => setBrief(event.target.value)} minLength={10} maxLength={20000} required rows={8} />
        </>}
        <label htmlFor="model">Copilot model <span className="muted">(optional)</span></label>
        <input id="model" placeholder="Account default" value={model} onChange={(event) => setModel(event.target.value)} maxLength={100} />
        <label htmlFor="rounds">Maximum remediation rounds</label>
        <select id="rounds" value={maxRounds} onChange={(event) => setMaxRounds(Number(event.target.value))}>
          {[0, 1, 2, 3].map((round) => <option key={round} value={round}>{round}{round === 0 ? " - review only, no fixes" : ""}</option>)}
        </select>
        <button className="primary" disabled={pending || busy || inputMode === "spec" && !specPackage}>{busy ? "A phase is running..." : inputMode === "spec" ? "Import specifications" : "Start architecture review"}</button>
      </form>
      <div className="side-label history-label">RUN HISTORY</div>
      <div className="history">{runs.map((item) => <button key={item.id} className={`history-item ${selected === item.id ? "selected" : ""}`} onClick={() => { setSelected(item.id); setTab("Architecture"); }}>
        <span>{item.brief.slice(0, 62)}</span>
        <small>{label(item.status)} / {new Date(item.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</small>
      </button>)}</div>
      <p className="footnote">Uses your Copilot account and credits. For preparation, practice, or explicitly permitted interview use.</p>
    </aside>
    <main>
      <header className="topbar"><span>LOCAL WORKSPACE</span><a href="/sessions">Sessions →</a><span className="local-dot">Copilot SDK</span></header>
      {error && <div role="alert" className="alert"><span>{error}</span><button onClick={() => setError("")} aria-label="Dismiss error">Dismiss</button></div>}
      {!run ? <section className="empty">
        <div className="eyebrow">PRINCIPAL ENGINEERING, IN PRACTICE</div>
        <h2>From an ambiguous problem<br />to a reviewed web service.</h2>
        <p>Use the architecture wingman CLI to refine diagrams, domain models, and notes. Import the approved specs here to build.</p>
        <div className="intro-grid">
          <article><span>01 / SPECIFY</span><h3>Architecture wingman</h3><p>Discuss inputs in the CLI, generate agent-ready contracts and tasks, and approve the specification package.</p></article>
          <article><span>02 / BUILD</span><h3>A separate project</h3><p>An implementation agent writes the web service, tests, and startup instructions outside this harness.</p></article>
          <article><span>03 / CHALLENGE</span><h3>Independent reviews</h3><p>Security, performance, correctness, and maintainability sessions review code and drive bounded fixes.</p></article>
        </div>
        <div className="notice">This is not a sandbox. Approving a design permits installation of dependencies and execution of generated test/build scripts on this machine. Use a disposable environment for untrusted input.</div>
      </section> : <>
        <section className="run-heading">
          <div><div className="eyebrow">RUN {run.id.slice(0, 8)} / ROUND {run.round + 1}</div><h2>{run.brief.slice(0, 110)}{run.brief.length > 110 ? "..." : ""}</h2><span className={`status ${run.status}`}>{label(run.status)}</span></div>
          {(activeStatuses.includes(run.status) || run.status === "awaiting_approval") && <button className="secondary" disabled={pending} onClick={() => void action(async () => update(await api<Run>(`/api/runs/${run.id}/cancel`, {})))}>Cancel run</button>}
        </section>
        <div className="phase-strip">{["Architecture", "Approval", "Execution", "Review"].map((phase, index) => {
          const current = run.status === "architecting" ? 0 : run.status === "awaiting_approval" ? 1 : ["implementing", "remediating"].includes(run.status) ? 2 : 3;
          return <div key={phase} className={index === current ? "current" : index < current ? "past" : ""}><span>0{index + 1}</span>{phase}</div>;
        })}</div>
        {run.error && <div className="notice danger">{run.error}</div>}
        {run.status === "blocked" && <div className="notice danger">Remediation limit reached. Inspect the latest reviews and validation output; this project has unresolved issues.</div>}
        <nav className="tabs" aria-label="Run details">{tabs.map((item) => <button key={item} aria-current={tab === item ? "page" : undefined} className={tab === item ? "active" : ""} onClick={() => setTab(item)}>{item}</button>)}</nav>
        <section className="detail">
          {tab === "Architecture" && (!run.architecture ? <div className="waiting"><span className={run.status === "architecting" ? "spinner" : ""} />{run.status === "architecting" ? "Architect is developing the proposal. Watch Activity for updates." : "No architecture proposal was recorded."}</div> : <>
            <h3>{run.architecture.summary}</h3>
            <div className="criteria"><article><h4>Acceptance criteria</h4><ul>{run.architecture.acceptanceCriteria.map((item, index) => <li key={index}>{item}</li>)}</ul></article><article><h4>Risks & open questions</h4><ul>{[...run.architecture.risks, ...run.architecture.questions].map((item, index) => <li key={index}>{item}</li>)}</ul></article></div>
            <label htmlFor="design">Architecture proposal {run.status === "awaiting_approval" && <span className="muted">/ edit before approving</span>}</label>
            <textarea id="design" className="design-editor" value={design} readOnly={run.status !== "awaiting_approval"} onChange={(event) => setDesign(event.target.value)} />
            {run.status === "awaiting_approval" ? <div className="approval">
              <h3>{run.specification ? "Separate factory execution approval." : "Your decision is the gate."}</h3>
              <label htmlFor="notes">Clarifications, scope adjustments, and answers to open questions</label>
              <textarea id="notes" rows={3} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Resolve assumptions before the implementation agent starts." />
              <label className="checkbox"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />I approve this design and allow generated dependencies, tests, and builds to run on this host. This is not sandboxed.</label>
              <button className="primary" disabled={!consent || design.trim().length < 10 || pending || busy} onClick={() => void action(async () => update(await api<Run>(`/api/runs/${run.id}/approve`, { design, notes, executionConsent: consent })))}>Approve & execute</button>
            </div> : run.approvedAt && <p className="muted">Approved {new Date(run.approvedAt).toLocaleString()}{run.approvalNotes ? ` / ${run.approvalNotes}` : ""}</p>}
          </>)}
          {tab === "Project" && <>
            <div className="section-heading"><h3>Complementary project</h3><button className="secondary" onClick={() => void action(async () => setFiles(await api<string[]>(`/api/runs/${run.id}/files`)))}>Refresh files</button></div>
            <code className="project-path">{run.projectPath}</code>
            <div className="file-browser"><div className="file-list">{files.length ? files.map((name) => <button key={name} className={file === name ? "selected" : ""} onClick={() => void action(async () => {
              const result = await api<{ content: string }>(`/api/runs/${run.id}/files?path=${encodeURIComponent(name)}`);
              setFile(name); setContent(result.content);
            })}>{name}</button>) : <p className="muted">No source files yet.</p>}</div><div className="file-content"><h4>{file || "Select a file"}</h4><pre>{content || "Source and startup instructions appear here after implementation."}</pre></div></div>
          </>}
          {tab === "Reviews" && <>
            <h3>Independent review reports</h3>
            {!run.reviews.length && <p className="muted">Specialists review the actual files after implementation and validation.</p>}
            {[...run.reviews].reverse().map((round) => <section className="review-round" key={round.round}><h4>Round {round.round + 1}</h4><div className="review-grid">{reviewers.map((reviewer) => {
              const report = round.reports[reviewer];
              return <article className="review-card" key={reviewer}><div className="section-heading"><h3>{reviewer}</h3><span className="muted">{report ? `${report.findings.length} findings` : "pending"}</span></div><p>{report?.summary ?? "Waiting for this review."}</p>{report?.findings.map((finding, index) => <div className="finding" key={index}><span className={`severity ${finding.severity}`}>{finding.severity}</span><h4>{finding.title}</h4><code>{finding.file}:{finding.line}</code><p>{finding.evidence}</p><p className="recommendation">{finding.recommendation}</p></div>)}</article>;
            })}</div></section>)}
          </>}
          {tab === "Validation" && <><h3>Executed checks</h3><p className="muted">Exit codes come from actual commands, not agent claims. Passing checks do not guarantee correctness.</p>{!run.checks.length && <p>No commands have run.</p>}{[...run.checks].reverse().map((check, index) => <details className="check" key={index}><summary><span className={`check-code ${check.exitCode === 0 ? "pass" : "fail"}`}>{check.exitCode === 0 ? "PASS" : "FAIL"}</span><code>{check.command}</code><span className="muted">Round {check.round + 1} / exit {check.exitCode}</span></summary><pre>{check.output || "(no output)"}</pre></details>)}</>}
          {tab === "Activity" && <><h3>Agent activity</h3><p className="muted">Latest 250 events; stored locally with the run.</p><div className="activity">{[...run.events].reverse().map((event, index) => <article key={`${event.at}-${index}`}><div><span className="event-agent">{event.agent}</span><time>{new Date(event.at).toLocaleTimeString()}</time></div><pre>{event.message}</pre></article>)}</div></>}
        </section>
      </>}
    </main>
  </div>;
}

createRoot(document.getElementById("root")!).render(<React.StrictMode>{window.location.pathname.replace(/\/$/, "") === "/sessions" ? <SessionApp /> : <App />}</React.StrictMode>);
