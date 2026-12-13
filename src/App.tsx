import { useEffect, useRef, useState } from "react";
import "./App.css";

type Engine = "polyfill" | "native";
type Action = "hold" | "try" | "steal";
type ActiveRequest = { controller?: AbortController; release?: () => void };
type TabState = { phase: "Idle" | "Pending" | "Held" | "Done"; detail: string };
type LogEntry = { id: number; time: string; message: string };

const initialTab: TabState = { phase: "Idle", detail: "Ready to request a lock." };
const logLimit = 40;

// 只替换引擎参数，保留部署路径和其他查询参数。
// Change only the engine so links also work under a deployment subpath.
function engineUrl(engine: Engine) {
  const url = new URL(window.location.href);
  url.searchParams.set("engine", engine);
  return url.href;
}

// 保留浏览器返回的异常名称和消息，便于区分取消、抢占和存储错误。
// Keep the browser's error name and message for cancellation, stealing and storage failures.
function describeError(reason: unknown) {
  return reason instanceof Error || reason instanceof DOMException
    ? [reason.name, reason.message].filter(Boolean).join(": ")
    : String(reason);
}

// 每次查询结束后再安排下一次，让较慢的查询不会覆盖较新的快照。
// Schedule the next read after this one finishes so slow queries cannot overwrite newer results.
function useLockSnapshot(resource: string) {
  const [snapshot, setSnapshot] = useState<LockManagerSnapshot | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let stopped = false;
    let timer: number;

    // 只显示这个示例使用的锁，其他同源页面的锁也可能出现在 query() 结果里。
    // query() includes other same-origin resources. Only expose this demo's locks.
    async function readSnapshot() {
      try {
        const result = await navigator.locks.query();
        if (stopped) return;
        setSnapshot({
          held: (result.held || []).filter((lock) => lock.name === resource),
          pending: (result.pending || []).filter((lock) => lock.name === resource),
        });
        setError("");
      } catch (reason) {
        if (stopped) return;
        setSnapshot(null);
        setError(describeError(reason));
      }
      timer = window.setTimeout(readSnapshot, 600);
    }

    if (navigator.locks) readSnapshot();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [resource]);

  return { snapshot, error };
}

// 卡片分别显示持有者和等待者，暂未读到快照时保留未知状态。
// Keep an unread count distinct from zero in the holder and queue panels.
function SnapshotList({ kind, locks }: { kind: "held" | "pending"; locks?: LockInfo[] }) {
  const held = kind === "held";
  return (
    <section className={`lock-list ${kind}`} aria-label={held ? "Held locks" : "Pending requests"}>
      <div className="list-caption"><span className="indicator" />{held ? "Held" : "Pending"}</div>
      <div className="count" data-testid={`${kind}-count`}>{locks ? locks.length : "—"}</div>
      <ul data-testid={`${kind}-list`}>
        {locks?.map((lock) => (
          <li key={lock.clientId}>
            <span className="lock-mode">{lock.mode}</span>
            <code title={lock.clientId}>{lock.clientId?.slice(-8)}</code>
          </li>
        ))}
      </ul>
      {locks?.length === 0 && <p className="empty">{held ? "No lock is held." : "The queue is empty."}</p>}
    </section>
  );
}

// 每个标签页管理一次请求，用同一资源名观察其他标签页的竞争。
// Each tab controls one request and observes the tabs competing for the same resource.
export default function App({ implementation }: { implementation: string }) {
  const engine: Engine = implementation.startsWith("Polyfill") ? "polyfill" : "native";
  const resource = `web-locks-playground/${engine}`;
  const { snapshot, error } = useLockSnapshot(resource);
  const [tab, setTab] = useState<TabState>(initialTab);
  const [log, setLog] = useState<LogEntry[]>([]);
  const active = useRef<ActiveRequest | null>(null);
  const eventId = useRef(0);
  const busy = tab.phase === "Pending" || tab.phase === "Held";

  // 卸载组件时取消等待，并结束已授予的回调，使引擎可以释放锁。
  // On unmount, abort a pending request and finish a granted callback so the engine can release it.
  useEffect(() => () => {
    const request = active.current;
    active.current = null;
    request?.controller?.abort();
    request?.release?.();
  }, []);

  // 日志只保留当前页面的最近事件，时间取自事件发生时。
  // Keep the most recent events for this page, timestamped at the time they occur.
  function record(message: string) {
    const entry = { id: ++eventId.current, time: new Date().toLocaleTimeString("en-GB"), message };
    setLog((previous) => [entry, ...previous].slice(0, logLimit));
  }

  // 手动释放通过结束授予回调实现。request() 本身决定最终是完成还是拒绝。
  // Manual release finishes the grant callback. The request promise reports the final outcome.
  async function start(mode: LockMode, action: Action = "hold") {
    if (active.current) return;
    const request: ActiveRequest = {};
    active.current = request;
    const messages = {
      hold: `Requested ${mode} lock.`,
      try: "Tried exclusive lock with ifAvailable.",
      steal: "Requested exclusive lock with steal.",
    };
    setTab({ phase: "Pending", detail: messages[action] });
    record(messages[action]);

    try {
      // signal 只能用于普通请求，浏览器禁止与 steal 或 ifAvailable 同用。
      // The API permits a signal on ordinary requests only, never with steal or ifAvailable.
      const options: LockOptions = { mode };
      if (action === "hold") {
        request.controller = new AbortController();
        options.signal = request.controller.signal;
      } else if (action === "try") {
        options.ifAvailable = true;
      } else {
        options.steal = true;
      }

      // ifAvailable 未命中会收到 null；授予后让回调等到用户释放或请求被抢占。
      // An ifAvailable miss supplies null. A grant keeps the callback open until release or revocation.
      await navigator.locks.request(resource, options, (lock) => {
        if (active.current !== request || !lock) return;
        setTab({ phase: "Held", detail: `Holding the ${lock.mode} lock.` });
        record(`Granted ${lock.mode} lock.`);
        return new Promise<void>((resolve) => { request.release = resolve; });
      });

      if (active.current !== request) return;
      const detail = request.release ? `Released ${mode} lock.` : "Unavailable · the callback received null.";
      record(detail);
      setTab({ phase: "Done", detail });
    } catch (reason) {
      if (active.current !== request) return;
      const detail = describeError(reason);
      record(detail);
      setTab({ phase: "Done", detail });
    } finally {
      // 抢占可在授予回调结束前拒绝 request()，此时也要结束回调。
      // A steal can reject request() before its grant callback finishes. Let that callback exit too.
      request.release?.();
      if (active.current === request) active.current = null;
    }
  }

  const controlsDisabled = busy || !navigator.locks;

  return (
    <>
      <header className="masthead">
        <div className="shell masthead-inner">
          <div className="wordmark"><span className="brand-lock" aria-hidden="true" />navigator.locks</div>
          <nav className="engine-nav" aria-label="Lock engine">
            <span className="nav-label">Engine</span>
            <div className="engine-options">
              {(["polyfill", "native"] as const).map((option) => {
                const selected = option === engine;
                const label = selected ? implementation : option === "polyfill" ? "Polyfill" : "Native Web Locks";
                if (selected) {
                  return <span key={option} aria-current="page" className="selected" data-testid="implementation">{label}</span>;
                }
                return busy ? (
                  <span key={option} role="link" aria-disabled="true" title="Finish this tab’s request to switch engines.">{label}</span>
                ) : (
                  <a key={option} href={engineUrl(option)}>{label}</a>
                );
              })}
            </div>
          </nav>
        </div>
      </header>

      <main className="shell">
        <div className="intro">
          <div>
            <h1>Lock playground</h1>
            <p>Hold a lock in this tab and watch other tabs share it or wait.</p>
          </div>
          <a className="open-tab" href={engineUrl(engine)} target="_blank" rel="noopener noreferrer">
            Open another tab <span aria-hidden="true">↗</span>
          </a>
        </div>

        <div className="workspace">
          <section className="panel controls" aria-labelledby="controls-heading">
            <div className="section-heading">
              <h2 id="controls-heading">This tab</h2>
              <div className={`tab-state ${tab.phase.toLowerCase()}`}>
                <span className="indicator" /><span data-testid="tab-status">{tab.phase}</span>
              </div>
            </div>
            <p className="tab-detail" role="status">{tab.detail}</p>
            <div className="request-buttons">
              <button className="primary" disabled={controlsDisabled} onClick={() => start("shared")}>Hold shared</button>
              <button className="primary" disabled={controlsDisabled} onClick={() => start("exclusive")}>Hold exclusive</button>
            </div>
            <div className="request-buttons secondary-actions">
              <button disabled={tab.phase !== "Held"} onClick={() => active.current?.release?.()}>Release lock</button>
              <button disabled={tab.phase !== "Pending" || !active.current?.controller}
                onClick={() => active.current?.controller?.abort()}>Cancel request</button>
            </div>
            <div className="special-actions">
              <h3>Exclusive options</h3>
              <div className="special-row">
                <button disabled={controlsDisabled} onClick={() => start("exclusive", "try")}>Try if available</button>
                <p>Returns immediately if busy.</p>
              </div>
              <div className="special-row">
                <button disabled={controlsDisabled} onClick={() => start("exclusive", "steal")}>Steal lock</button>
                <p>Displaces current holders.</p>
              </div>
            </div>
          </section>

          <section className="panel snapshot" aria-labelledby="snapshot-heading">
            <div className="section-heading">
              <h2 id="snapshot-heading">Resource snapshot</h2>
              <span className="query-label">locks.query()</span>
            </div>
            <p className="resource-name"><span>Resource</span><code>{resource}</code></p>
            {(!navigator.locks || error) && <p className="snapshot-error" role="alert">
              {!navigator.locks ? "Web Locks is unavailable in this browser context." : `Snapshot unavailable. ${error}`}
            </p>}
            <div className="snapshot-grid">
              <SnapshotList kind="held" locks={snapshot?.held} />
              <SnapshotList kind="pending" locks={snapshot?.pending} />
            </div>
            <p className="snapshot-note">Counts include all tabs using this resource. Each row shows the lock mode and client ID suffix.</p>
          </section>
        </div>

        <section className="scenario" aria-labelledby="scenario-heading">
          <div className="scenario-heading">
            <h2 id="scenario-heading">Two readers, one writer</h2>
            <a className="issue-link" href="https://github.com/aermin/web-locks/issues/59" target="_blank" rel="noreferrer">Issue #59 <span aria-hidden="true">↗</span></a>
          </div>
          <ol className="scenario-steps">
            <li><strong>Start two readers</strong><p>Open two more tabs. Choose <b>Hold shared</b> in the first two.</p></li>
            <li><strong>Queue a writer</strong><p>Choose <b>Hold exclusive</b> in the third tab. It stays pending.</p></li>
            <li><strong>Release both readers</strong><p>Release either reader, then the other. The writer gets the lock after the last release.</p></li>
          </ol>
        </section>

        <section className="panel events" aria-labelledby="events-heading">
          <div className="section-heading">
            <h2 id="events-heading">Event log</h2>
            <span className="log-scope">This tab · newest first</span>
          </div>
          <ol data-testid="event-log" className="event-list">
            {log.map((event) => <li key={event.id}><time>{event.time}</time><span>{event.message}</span></li>)}
          </ol>
          {!log.length && <p className="empty-log">Request a lock to see its events here.</p>}
        </section>
      </main>
    </>
  );
}
