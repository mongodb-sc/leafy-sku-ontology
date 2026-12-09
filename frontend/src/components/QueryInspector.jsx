import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  ArrowUp,
  ArrowUpDown,
  Braces,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  FileSearch,
  FileText,
  GitBranch,
  KeyRound,
  Terminal,
  X,
} from "lucide-react";

function CopyableMqlBlock({ code }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Fallback for non-HTTPS / restricted clipboard contexts
      const textarea = document.createElement("textarea");
      textarea.value = code;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      document.body.removeChild(textarea);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  };

  return (
    <div style={{ position: "relative" }}>
      <button
        type="button"
        className="btn btn-sm"
        onClick={handleCopy}
        title={copied ? "Copied MQL" : "Copy MQL"}
        aria-label={copied ? "Copied MQL" : "Copy MQL"}
        style={{
          position: "absolute",
          top: "0.45rem",
          right: "0.45rem",
          padding: "0.2rem 0.45rem",
          fontSize: "0.7rem",
          gap: "0.25rem",
          display: "inline-flex",
          alignItems: "center",
          zIndex: 1,
          background: copied ? "rgba(0, 237, 100, 0.16)" : "rgba(0, 20, 29, 0.88)",
          borderColor: copied ? "var(--accent)" : undefined,
          color: copied ? "var(--accent)" : undefined,
        }}
      >
        {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
        <span>{copied ? "Copied" : "Copy"}</span>
      </button>
      <pre className="inspector-pre" style={{ paddingRight: "4.6rem" }}>
        {code}
      </pre>
    </div>
  );
}

function formatJson(value, indent = 2) {
  return JSON.stringify(value, null, indent);
}

function replaceConceptIdsWithVar(obj, varToken) {
  if (!obj || typeof obj !== "object") return obj;
  if (Array.isArray(obj)) {
    return obj.map((item) => replaceConceptIdsWithVar(item, varToken));
  }
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === "conceptIds" && v && typeof v === "object" && Array.isArray(v.$in)) {
      out[k] = { ...v, $in: varToken };
    } else {
      out[k] = replaceConceptIdsWithVar(v, varToken);
    }
  }
  return out;
}

function formatFindCall(collection, filter, { sort, limit, maxTimeMS, varSubstitutions } = {}) {
  let filterStr = formatJson(filter ?? {});
  if (varSubstitutions) {
    for (const [token, varName] of Object.entries(varSubstitutions)) {
      filterStr = filterStr.replaceAll(JSON.stringify(token), varName);
    }
  }
  let call = `db.${collection}.find(${filterStr})`;
  if (sort && Object.keys(sort).length > 0) {
    call += `.sort(${formatJson(sort, 0)})`;
  }
  if (typeof limit === "number") {
    call += `.limit(${limit})`;
  }
  if (typeof maxTimeMS === "number") {
    call += `.maxTimeMS(${maxTimeMS})`;
  }
  return call;
}

function getInspectorMongoCalls(inspector) {
  if (!inspector || typeof inspector !== "object") {
    return [];
  }

  const calls = [];
  const maxTimeMS = inspector.limits?.dbTimeLimitMs;

  switch (inspector.operation) {
    case "querySkus": {
      const collection = inspector.collection || "merchant_skus";
      const combinedWithLookup = Boolean(inspector.categoryExpansion?.combinedWithLookup);
      const hasExpansion = Boolean(inspector.categoryExpansion?.pipeline) && !combinedWithLookup;
      if (hasExpansion) {
        const selectedId = inspector.categoryExpansion.selectedConceptId;
        const resolvedIds = inspector.consultedConceptIds || [];
        calls.push(
          `// 1. Expand category descendants (${selectedId}, hops: ${inspector.categoryExpansion.hops})\n` +
            `const expansion = db.taxonomy_nodes.aggregate(${formatJson(inspector.categoryExpansion.pipeline)}).toArray();\n` +
            `const conceptIds = [...new Set([${JSON.stringify(selectedId)}, ...expansion.flatMap((d) => d.traversedEdges.map((e) => e.targetID))])];\n` +
            `// conceptIds = ${JSON.stringify(resolvedIds)}`,
        );
      }

      if (inspector.resultsPipeline) {
        const opts = typeof maxTimeMS === "number" ? `, ${formatJson({ maxTimeMS }, 0)}` : "";
        if (combinedWithLookup) {
          const selectedId = inspector.categoryExpansion.selectedConceptId;
          calls.push(
            `// Expand category descendants (${selectedId}, hops: ${inspector.categoryExpansion.hops}) + $lookup matching SKUs in one pipeline\n` +
              `db.${collection}.aggregate(${formatJson(inspector.resultsPipeline)}${opts})`,
          );
        } else {
          const stepLabel = hasExpansion ? "// 2. " : "// ";
          const modeDesc =
            inspector.mode === "semantic"
              ? "Semantic vector search ($vectorSearch)"
              : "Keyword search ($search) + structured filters";
          calls.push(
            `${stepLabel}${modeDesc}\ndb.${collection}.aggregate(${formatJson(inspector.resultsPipeline)}${opts})`,
          );
        }
      } else {
        const varToken = "__CONCEPT_IDS_VAR__";
        const filter = hasExpansion
          ? replaceConceptIdsWithVar(inspector.mqlFilter || {}, varToken)
          : inspector.mqlFilter || {};
        const findCall = formatFindCall(collection, filter, {
          sort: inspector.sort,
          limit: inspector.limits?.requestedLimit,
          maxTimeMS,
          varSubstitutions: hasExpansion ? { [varToken]: "conceptIds" } : undefined,
        });
        calls.push(hasExpansion ? `// 2. Query matching SKUs\n${findCall}` : findCall);
      }
      return calls;
    }

    case "querySkuFacets": {
      const collection = inspector.collection || "merchant_skus";
      const combinedWithLookup = Boolean(inspector.categoryExpansion?.combinedWithLookup);
      const hasExpansion = Boolean(inspector.categoryExpansion?.pipeline) && !combinedWithLookup;
      if (hasExpansion) {
        const selectedId = inspector.categoryExpansion.selectedConceptId;
        calls.push(
          `// 1. Expand category descendants (${selectedId}, hops: ${inspector.categoryExpansion.hops})\n` +
            `db.taxonomy_nodes.aggregate(${formatJson(inspector.categoryExpansion.pipeline)})`,
        );
      }
      if (inspector.facetPipeline) {
        const opts = typeof maxTimeMS === "number" ? `, ${formatJson({ maxTimeMS }, 0)}` : "";
        const prefix = hasExpansion ? "// 2. " : "// ";
        const label = combinedWithLookup
          ? "Expand category descendants + disjunctive facet counts ($graphLookup + $lookup + $facet)"
          : "Disjunctive facet counts ($facet — each facet excludes its own filter)";
        calls.push(
          `${prefix}${label}\n` +
            `db.${collection}.aggregate(${formatJson(inspector.facetPipeline)}${opts})`,
        );
      } else if (inspector.resultsPipeline) {
        calls.push(
          `// Semantic mode: facet counts are computed in memory over the top $vectorSearch candidates\n` +
            `db.${collection}.aggregate(${formatJson(inspector.resultsPipeline)})`,
        );
      }
      return calls;
    }

    case "getSkuById": {
      const collection = inspector.collection || "merchant_skus";
      return [`db.${collection}.findOne(${formatJson(inspector.filter || {})})`];
    }

    case "getTaxonomyTree": {
      const queries = inspector.queries || [];
      for (const q of queries) {
        calls.push(formatFindCall(q.collection, q.filter, { maxTimeMS }));
      }
      return calls;
    }

    case "expandConcept": {
      if (inspector.pipeline) {
        calls.push(`db.taxonomy_nodes.aggregate(${formatJson(inspector.pipeline)})`);
      } else if (inspector.skippedTraversalBecauseZeroHops) {
        calls.push("// 0 hops requested — skipped $graphLookup traversal");
      }
      if (inspector.lateralQuery) {
        const { collection = "taxonomy_edges", filter = {} } = inspector.lateralQuery;
        const { endpointsIn, ...rest } = filter;
        const mqlFilter = endpointsIn
          ? {
              ...rest,
              $or: [
                { sourceID: { $in: endpointsIn } },
                { targetID: { $in: endpointsIn } },
              ],
            }
          : filter;
        calls.push(formatFindCall(collection, mqlFilter, { maxTimeMS }));
      }
      return calls;
    }

    case "getConceptDetail": {
      if (inspector.ancestorPipeline) {
        calls.push(`db.taxonomy_nodes.aggregate(${formatJson(inspector.ancestorPipeline)})`);
      }
      if (inspector.directChildrenFilter) {
        calls.push(formatFindCall("taxonomy_edges", inspector.directChildrenFilter, { maxTimeMS }));
      }
      if (inspector.lateralFilter) {
        calls.push(formatFindCall("taxonomy_edges", inspector.lateralFilter, { maxTimeMS }));
      }
      return calls;
    }

    case "listTaggingState": {
      const queries = inspector.queries || [];
      for (const q of queries) {
        calls.push(
          formatFindCall(q.collection, q.filter, {
            sort: q.sort,
            limit: q.limit,
            maxTimeMS,
          }),
        );
      }
      return calls;
    }

    case "createTaggingSuggestion": {
      const doc = {
        mode: inspector.mode,
        status: "pending",
        ...(inspector.branchConceptId ? { branchConceptId: inspector.branchConceptId } : {}),
        candidateIds: inspector.candidateIds || [],
      };
      return [
        "// Persist pending tagging review (merchant_skus unmodified)\n" +
          `db.tagging_reviews.insertOne(${formatJson(doc)})`,
      ];
    }

    case "applyReviewDecision": {
      return [
        [
          "// Multi-document ACID transaction",
          "session.withTransaction(() => {",
          `  db.merchant_skus.updateOne(${formatJson({ _id: inspector.skuId }, 0)}, ${formatJson({ $set: { conceptIds: inspector.resultingConceptIds || [] } }, 0)});`,
          `  db.tagging_reviews.updateOne(${formatJson({ _id: inspector.reviewId }, 0)}, ${formatJson({ $set: { status: "reviewed" } }, 0)});`,
          "});",
        ].join("\n"),
      ];
    }

    default:
      return [formatJson(inspector)];
  }
}

function getPreLlmQueries(preLlm) {
  if (!preLlm) return [];
  const lines = [];
  if (preLlm.skuQuery) {
    lines.push(
      `// 1. Load target SKU facts\ndb.${preLlm.skuQuery.collection}.findOne(${formatJson(preLlm.skuQuery.filter)})`,
    );
  }
  if (preLlm.pipeline) {
    lines.push(
      `// 2. Hybrid $rankFusion (autoEmbed $vectorSearch + $search) + $graphLookup breadcrumbs\n` +
        `db.taxonomy_nodes.aggregate(${formatJson(preLlm.pipeline)})`,
    );
  }
  return lines;
}

function formatMs(value, { isIntegerServerStat = false } = {}) {
  if (typeof value !== "number" || Number.isNaN(value)) return null;
  if (value >= 1) {
    return `${Math.round(value)} ms`;
  }
  if (value > 0) {
    return `${value.toFixed(2)} ms`;
  }
  return isIntegerServerStat ? "<1 ms" : "0.00 ms";
}

function getServerTimeMs(inspector) {
  if (!inspector || typeof inspector !== "object") return null;
  if (typeof inspector.executionTimeMillis === "number") {
    return {
      value: inspector.executionTimeMillis,
      formatted: formatMs(inspector.executionTimeMillis, { isIntegerServerStat: true }),
      source: "server",
    };
  }
  if (typeof inspector.dbTimeMs === "number") {
    return {
      value: inspector.dbTimeMs,
      formatted: formatMs(inspector.dbTimeMs),
      source: "driver",
    };
  }
  return null;
}

function ExplainStageCard({ stage }) {
  const [expanded, setExpanded] = useState(false);
  const hasDetails = stage.details && Object.keys(stage.details).length > 0;
  const rawStageMs =
    typeof stage.executionTimeMillisEstimate === "number"
      ? stage.executionTimeMillisEstimate
      : 0;
  const timeVal =
    rawStageMs >= 1
      ? `${Math.round(rawStageMs)}`
      : rawStageMs > 0
        ? rawStageMs.toFixed(2)
        : "<1";

  return (
    <div className="explain-stage-card">
      <div className="explain-stage-top">
        <button
          type="button"
          className="explain-stage-toggle"
          onClick={() => hasDetails && setExpanded((v) => !v)}
          aria-expanded={expanded}
          disabled={!hasDetails}
        >
          {hasDetails ? (
            expanded ? (
              <ChevronDown size={14} aria-hidden="true" />
            ) : (
              <ChevronRight size={14} aria-hidden="true" />
            )
          ) : null}
          <span className="explain-stage-name">{stage.stage}</span>
        </button>

        <div className="explain-stage-dial" title="Stage execution time estimate (ms)">
          <span className="explain-dial-val">{timeVal}</span>
          <span className="explain-dial-unit">ms</span>
        </div>
      </div>

      <div className="explain-stage-metrics">
        {typeof stage.nReturned === "number" ? (
          <span className="explain-metric-inline">
            <span>Returned</span>
            <span className="explain-returned-pill">{stage.nReturned}</span>
          </span>
        ) : null}
        <span className="explain-metric-inline" style={{ color: "var(--text-muted)" }}>
          Execution Time
        </span>
      </div>

      {stage.indexName ? (
        <div className="explain-stage-index-meta">
          <div>
            Index Name: <strong>{stage.indexName}</strong>
          </div>
          {typeof stage.isMultiKey === "boolean" ? (
            <div>
              Multi Key Index: <strong>{stage.isMultiKey ? "yes" : "no"}</strong>
            </div>
          ) : null}
        </div>
      ) : null}

      {expanded && hasDetails ? (
        <pre className="explain-stage-details">{formatJson(stage.details)}</pre>
      ) : null}
    </div>
  );
}

function ExplainPlanView({ explain }) {
  const [viewMode, setViewMode] = useState("visual");

  if (!explain) return null;
  const { summary, stages = [], raw } = explain;
  const indexesUsed = summary?.indexesUsed || [];

  return (
    <div className="stack-sm">
      <div className="row-wrap" style={{ justifyContent: "space-between" }}>
        <div className="mode-toggle" role="tablist" aria-label="Explain plan view">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "visual"}
            className={`mode-btn ${viewMode === "visual" ? "active" : ""}`}
            onClick={() => setViewMode("visual")}
          >
            <span className="row-wrap" style={{ gap: "0.3rem" }}>
              <GitBranch size={12} aria-hidden="true" />
              Visual Tree
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "raw"}
            className={`mode-btn ${viewMode === "raw" ? "active" : ""}`}
            onClick={() => setViewMode("raw")}
          >
            <span className="row-wrap" style={{ gap: "0.3rem" }}>
              <Braces size={12} aria-hidden="true" />
              Raw Output
            </span>
          </button>
        </div>
        <span className="mono" style={{ fontSize: "0.7rem", color: "var(--text-muted)" }}>
          MongoDB executionStats
        </span>
      </div>

      {viewMode === "raw" ? (
        <CopyableMqlBlock code={formatJson(raw)} />
      ) : (
        <div className="explain-grid">
          {/* Visual Stage Tree (Compass top-down: root stage at top, leaf IXSCAN at bottom, arrows pointing up) */}
          <div className="explain-tree-col">
            {stages.length === 0 ? (
              <div className="callout">No execution stages returned for this operation.</div>
            ) : (
              stages.map((stage, idx) => (
                <React.Fragment key={`${stage.stage}-${idx}`}>
                  {idx > 0 ? (
                    <div className="explain-arrow" aria-hidden="true">
                      <ArrowUp size={15} />
                    </div>
                  ) : null}
                  <ExplainStageCard stage={stage} />
                </React.Fragment>
              ))
            )}
          </div>

          {/* Query Performance Summary Card */}
          {summary ? (
            <div className="explain-summary-card">
              <div className="explain-summary-title">Query Performance Summary</div>

              <div className="explain-summary-list">
                <div className="explain-summary-row">
                  <FileText size={14} className="explain-summary-icon" aria-hidden="true" />
                  <span>
                    <strong className="explain-summary-val">{summary.nReturned}</strong> documents returned
                  </span>
                </div>
                <div className="explain-summary-row">
                  <FileSearch size={14} className="explain-summary-icon" aria-hidden="true" />
                  <span>
                    <strong className="explain-summary-val">{summary.totalDocsExamined}</strong> documents examined
                  </span>
                </div>
                <div className="explain-summary-row">
                  <Clock size={14} className="explain-summary-icon" aria-hidden="true" />
                  <span>
                    <strong className="explain-summary-val">
                      {formatMs(summary.executionTimeMillis, { isIntegerServerStat: true })}
                    </strong>{" "}
                    execution time
                  </span>
                </div>
                <div className="explain-summary-row">
                  <ArrowUpDown size={14} className="explain-summary-icon" aria-hidden="true" />
                  <span style={{ color: summary.inMemorySort ? "var(--amber)" : undefined }}>
                    {summary.inMemorySort ? "Is sorted in memory" : "Is not sorted in memory"}
                  </span>
                </div>
                <div className="explain-summary-row">
                  <KeyRound size={14} className="explain-summary-icon" aria-hidden="true" />
                  <span>
                    <strong className="explain-summary-val">{summary.totalKeysExamined}</strong> index keys examined
                  </span>
                </div>
              </div>

              <div className="explain-index-section">
                <div className="explain-index-heading">
                  {indexesUsed.length > 0
                    ? "Query used the following index:"
                    : "No index used (collection scan):"}
                </div>
                {indexesUsed.length > 0 ? (
                  <div className="stack-sm" style={{ gap: "0.45rem" }}>
                    {indexesUsed.map((ix) => (
                      <div key={ix.name} className="stack-sm" style={{ gap: "0.3rem" }}>
                        <div className="mono" style={{ fontSize: "0.7rem", color: "var(--text-muted)" }}>
                          {ix.name}
                        </div>
                        <div className="row-wrap" style={{ gap: "0.3rem" }}>
                          {Object.entries(ix.keyPattern || {}).map(([field, dir]) => (
                            <span key={field} className="explain-key-chip">
                              {field} {dir === -1 ? "↓" : "↑"}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <span className="badge badge-proposed">COLLSCAN</span>
                )}
              </div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

const QueryInspectorContext = createContext(null);

function resolveInitialTab(inspector, requestedTab) {
  if (requestedTab === "explain" && inspector?.explain) return "explain";
  if (requestedTab === "llm" && inspector?.llmCall) return "llm";
  if (requestedTab === "pre-llm" && inspector?.preLlm) return "pre-llm";
  return "mql";
}

export function QueryInspectorProvider({ children }) {
  const [state, setState] = useState({
    isOpen: false,
    inspector: null,
    title: "Explainable Query Inspector",
    activeTab: "mql",
    triggerId: null,
  });

  const openInspector = useCallback(
    ({ inspector, title = "Explainable Query Inspector", tab = "mql", triggerId = null }) => {
      if (!inspector) return;
      const nextTab = resolveInitialTab(inspector, tab);
      setState((prev) => {
        if (
          prev.isOpen &&
          triggerId &&
          prev.triggerId === triggerId &&
          prev.activeTab === nextTab
        ) {
          return { ...prev, isOpen: false };
        }
        return {
          isOpen: true,
          inspector,
          title,
          activeTab: nextTab,
          triggerId,
        };
      });
    },
    [],
  );

  const syncInspector = useCallback((triggerId, inspector, title) => {
    if (!triggerId || !inspector) return;
    setState((prev) => {
      if (!prev.isOpen || prev.triggerId !== triggerId || prev.inspector === inspector) {
        return prev;
      }
      return {
        ...prev,
        inspector,
        title: title || prev.title,
        activeTab: resolveInitialTab(inspector, prev.activeTab),
      };
    });
  }, []);

  const closeInspector = useCallback(() => {
    setState((prev) => (prev.isOpen ? { ...prev, isOpen: false } : prev));
  }, []);

  const setActiveTab = useCallback((tab) => {
    setState((prev) => ({ ...prev, activeTab: tab }));
  }, []);

  return (
    <QueryInspectorContext.Provider
      value={{
        ...state,
        openInspector,
        syncInspector,
        closeInspector,
        setActiveTab,
      }}
    >
      {children}
    </QueryInspectorContext.Provider>
  );
}

export function useQueryInspector() {
  const ctx = useContext(QueryInspectorContext);
  if (!ctx) {
    throw new Error("useQueryInspector must be used within a QueryInspectorProvider");
  }
  return ctx;
}

export function QueryTimeTrigger({
  inspector,
  title = "Explainable Query Inspector",
  tab = "mql",
  label = null,
  triggerId = null,
  hideTime = false,
  className = "",
}) {
  const { isOpen, triggerId: activeTriggerId, activeTab, openInspector, syncInspector } =
    useQueryInspector();

  const resolvedId = triggerId || `${title}:${tab}`;

  useEffect(() => {
    if (inspector && resolvedId) {
      syncInspector(resolvedId, inspector, title);
    }
  }, [inspector, resolvedId, title, syncInspector]);

  if (!inspector) return null;

  const timing = !hideTime ? getServerTimeMs(inspector) : null;
  const timeText = timing ? timing.formatted : null;
  const isActive = isOpen && activeTriggerId === resolvedId && activeTab === tab;

  const tooltip = [
    title,
    timeText
      ? `(${timeText} ${timing.source === "server" ? "MongoDB executionTimeMillis" : "database time"})`
      : null,
    "— click to inspect query",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <button
      type="button"
      className={`query-time-trigger ${isActive ? "active" : ""} ${className}`.trim()}
      title={tooltip}
      aria-label={tooltip}
      aria-expanded={isActive}
      onClick={(e) => {
        e.stopPropagation();
        openInspector({ inspector, title, tab, triggerId: resolvedId });
      }}
    >
      <Terminal size={12} aria-hidden="true" className="query-time-icon" />
      {label ? <span className="query-time-label">{label}</span> : null}
      {timeText ? <span className="query-time-ms">{timeText}</span> : null}
    </button>
  );
}

export function QueryInspectorDrawer() {
  const { isOpen, inspector, title, activeTab, setActiveTab, closeInspector } =
    useQueryInspector();

  const explain = inspector?.explain || null;
  const preLlm = inspector?.preLlm || null;
  const llmCall = inspector?.llmCall || null;
  const hasTabs = Boolean(explain || preLlm || llmCall);
  const headerTiming = getServerTimeMs(inspector);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        closeInspector();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, closeInspector]);

  useEffect(() => {
    if (!explain && activeTab === "explain") {
      setActiveTab("mql");
    } else if (!llmCall && activeTab === "llm") {
      setActiveTab("mql");
    } else if (!preLlm && activeTab === "pre-llm") {
      setActiveTab("mql");
    }
  }, [explain, preLlm, llmCall, activeTab, setActiveTab]);

  const consulted = inspector?.consultedConceptIds || [];
  const evidencePaths = inspector?.evidencePaths || [];

  return (
    <>
      <div
        className={`inspector-drawer-backdrop ${isOpen ? "open" : ""}`}
        onClick={closeInspector}
        aria-hidden="true"
      />
      <aside
        className={`inspector-drawer ${isOpen ? "open" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        aria-hidden={!isOpen}
      >
        <div className="inspector-drawer-header">
          <div className="inspector-drawer-title-group">
            <div className="row-wrap" style={{ gap: "0.45rem" }}>
              <Terminal size={16} color="#00ed64" aria-hidden="true" />
              <span className="inspector-drawer-title">{title}</span>
            </div>
            {inspector ? (
              <div className="row-wrap" style={{ gap: "0.35rem", marginTop: "0.4rem" }}>
                {inspector.operation ? (
                  <span className="badge badge-muted">{inspector.operation}</span>
                ) : null}
                {headerTiming ? (
                  <span
                    className="badge badge-accepted"
                    title={
                      headerTiming.source === "server"
                        ? "MongoDB server-side executionTimeMillis"
                        : "Database round-trip time measured by the backend"
                    }
                  >
                    DB {headerTiming.formatted}
                  </span>
                ) : null}
                {inspector.hasMore ? (
                  <span className="badge badge-proposed">PAGINATED (hasMore)</span>
                ) : null}
                {inspector.truncated ? (
                  <span className="badge badge-proposed">TRUNCATED / BOUNDED</span>
                ) : null}
              </div>
            ) : null}
          </div>
          <button
            type="button"
            className="inspector-drawer-close"
            onClick={closeInspector}
            aria-label="Close query inspector"
            title="Close (Esc)"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {inspector ? (
          <div className="inspector-drawer-body stack-sm">
            {hasTabs ? (
              <div className="row-wrap" style={{ justifyContent: "space-between" }}>
                <div className="mode-toggle" role="tablist" aria-label="Inspector view">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "mql"}
                    className={`mode-btn ${activeTab === "mql" ? "active" : ""}`}
                    onClick={() => setActiveTab("mql")}
                  >
                    MQL
                  </button>
                  {explain ? (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === "explain"}
                      className={`mode-btn ${activeTab === "explain" ? "active" : ""}`}
                      onClick={() => setActiveTab("explain")}
                    >
                      Explain Plan
                    </button>
                  ) : null}
                  {preLlm ? (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === "pre-llm"}
                      className={`mode-btn ${activeTab === "pre-llm" ? "active" : ""}`}
                      onClick={() => setActiveTab("pre-llm")}
                    >
                      PRE-LLM
                    </button>
                  ) : null}
                  {llmCall ? (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === "llm"}
                      className={`mode-btn ${activeTab === "llm" ? "active" : ""}`}
                      onClick={() => setActiveTab("llm")}
                    >
                      LLM Call
                    </button>
                  ) : null}
                </div>
                {activeTab === "llm" && llmCall ? (
                  <div className="row-wrap">
                    <span className={`badge ${llmCall.executed ? "badge-inherited" : "badge-muted"}`}>
                      {llmCall.executed ? "LIVE API CALL" : "REPLAY (NOT SENT)"}
                    </span>
                    {llmCall.model ? (
                      <span className="badge badge-muted">{llmCall.model}</span>
                    ) : null}
                    {typeof llmCall.temperature === "number" ? (
                      <span className="badge badge-muted">temp: {llmCall.temperature}</span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}

            {activeTab === "explain" && explain ? (
              <ExplainPlanView explain={explain} />
            ) : activeTab === "pre-llm" && preLlm ? (
              <div className="stack-sm">
                <div className="row-wrap">
                  <span
                    className={`badge ${
                      preLlm.retrievalEngine === "atlas-rankFusion" ? "badge-accepted" : "badge-proposed"
                    }`}
                  >
                    {preLlm.retrievalEngine === "atlas-rankFusion"
                      ? "ATLAS $rankFusion (autoEmbed + $search)"
                      : "FALLBACK: IN-MEMORY SCORING"}
                  </span>
                  {preLlm.fallbackReason ? (
                    <span className="mono" style={{ fontSize: "0.72rem", color: "var(--amber)" }}>
                      ({preLlm.fallbackReason})
                    </span>
                  ) : null}
                </div>
                {preLlm.breadcrumbNote ? (
                  <div className="callout" style={{ padding: "0.55rem 0.75rem", fontSize: "0.78rem" }}>
                    {preLlm.breadcrumbNote}
                  </div>
                ) : null}
                <div>
                  <div className="kv-key">Pre-LLM MongoDB Aggregation</div>
                  <div className="stack-sm">
                    {getPreLlmQueries(preLlm).map((code, idx) => (
                      <CopyableMqlBlock key={idx} code={code} />
                    ))}
                  </div>
                </div>
                <div>
                  <div className="kv-key">
                    Top {preLlm.topCandidates?.length || 0} Ranked Candidates &amp; Computed Breadcrumbs
                  </div>
                  <pre className="inspector-pre">{formatJson(preLlm.topCandidates || [])}</pre>
                </div>
              </div>
            ) : activeTab === "llm" && llmCall ? (
              <div className="stack-sm">
                {llmCall.note ? (
                  <div className="callout" style={{ padding: "0.55rem 0.75rem", fontSize: "0.78rem" }}>
                    {llmCall.note}
                  </div>
                ) : null}
                {llmCall.endpoint ? (
                  <div className="mono" style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}>
                    POST <strong style={{ color: "var(--text-pri)" }}>{llmCall.endpoint}</strong>
                  </div>
                ) : null}
                <div>
                  <div className="kv-key">System Prompt</div>
                  <pre className="inspector-pre">{llmCall.systemPrompt}</pre>
                </div>
                <div>
                  <div className="kv-key">User Payload</div>
                  <pre className="inspector-pre">{formatJson(llmCall.userPayload)}</pre>
                </div>
                <div>
                  <div className="kv-key">
                    {llmCall.executed ? "Model Response (JSON)" : "Fixture Response (JSON)"}
                  </div>
                  <pre className="inspector-pre">{formatJson(llmCall.response)}</pre>
                </div>
              </div>
            ) : (
              <>
                <div className="row-wrap">
                  {consulted.length > 0 ? (
                    <span className="mono" style={{ fontSize: "0.74rem", color: "var(--text-muted)" }}>
                      Consulted concepts ({consulted.length}):{" "}
                      <strong style={{ color: "var(--text-pri)" }}>{consulted.join(", ")}</strong>
                    </span>
                  ) : null}
                  {inspector.categoryExpansion?.lateralExcluded ? (
                    <span className="badge badge-lateral">related-to excluded from category expansion</span>
                  ) : null}
                </div>

                {evidencePaths.length > 0 ? (
                  <div className="callout" style={{ padding: "0.55rem 0.75rem" }}>
                    <div className="kv-key" style={{ marginBottom: "0.35rem" }}>
                      Resolved Hierarchy Evidence Paths (sample of displayed SKUs)
                    </div>
                    <div className="stack-sm" style={{ gap: "0.25rem" }}>
                      {evidencePaths.slice(0, 6).map((ep) => (
                        <div key={ep.skuId} className="mono" style={{ fontSize: "0.72rem" }}>
                          <span style={{ color: "var(--accent)" }}>{ep.skuId}</span>:{" "}
                          {ep.paths && ep.paths.length > 0
                            ? ep.paths
                                .map(
                                  (p) =>
                                    `[${p.matchType.toUpperCase()}] ${p.path.map((n) => n.label).join(" -> ")}`,
                                )
                                .join(" | ")
                            : "Non-category filter match"}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div className="stack-sm">
                  {getInspectorMongoCalls(inspector).map((code, idx) => (
                    <CopyableMqlBlock key={idx} code={code} />
                  ))}
                </div>
              </>
            )}
          </div>
        ) : null}
      </aside>
    </>
  );
}
