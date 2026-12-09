import React, { useEffect, useState } from "react";
import { Check, ChevronDown, ChevronRight, Copy, Terminal } from "lucide-react";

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

export function QueryInspector({
  inspector,
  title = "Explainable Query Inspector",
  containerRef = null,
  requestedTab = null,
  tabRequestKey = 0,
}) {
  const [open, setOpen] = useState(true);
  const [activeTab, setActiveTab] = useState("mql");

  const preLlm = inspector?.preLlm || null;
  const llmCall = inspector?.llmCall || null;
  const hasTabs = Boolean(preLlm || llmCall);

  useEffect(() => {
    if (requestedTab) {
      if (requestedTab === "llm" && llmCall) {
        setActiveTab("llm");
        setOpen(true);
      } else if (requestedTab === "pre-llm" && preLlm) {
        setActiveTab("pre-llm");
        setOpen(true);
      } else {
        setActiveTab("mql");
        setOpen(true);
      }
    }
  }, [requestedTab, tabRequestKey, preLlm, llmCall]);

  useEffect(() => {
    if (!llmCall && activeTab === "llm") {
      setActiveTab("mql");
    } else if (!preLlm && activeTab === "pre-llm") {
      setActiveTab("mql");
    }
  }, [preLlm, llmCall, activeTab]);

  if (!inspector) return null;

  const consulted = inspector.consultedConceptIds || [];
  const evidencePaths = inspector.evidencePaths || [];

  return (
    <section ref={containerRef} className="inspector-box" aria-label={title}>
      <button
        type="button"
        className="inspector-header"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span className="row-wrap">
          <Terminal size={15} color="#00ed64" aria-hidden="true" />
          <span>{title}</span>
          {inspector.operation ? (
            <span className="badge badge-muted">{inspector.operation}</span>
          ) : null}
          {typeof inspector.elapsedMs === "number" ? (
            <span className="badge badge-accepted">{inspector.elapsedMs} ms</span>
          ) : null}
          {inspector.hasMore ? (
            <span className="badge badge-proposed">PAGINATED (hasMore)</span>
          ) : null}
          {inspector.truncated ? (
            <span className="badge badge-proposed">TRUNCATED / BOUNDED</span>
          ) : null}
        </span>
        <span className="row-wrap" style={{ color: "var(--text-muted)" }}>
          <span>{open ? (hasTabs ? "Hide" : "Hide MQL") : hasTabs ? "Show" : "Show MQL"}</span>
          {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        </span>
      </button>

      {open ? (
        <div className="inspector-body stack-sm">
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

          {activeTab === "pre-llm" && preLlm ? (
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
    </section>
  );
}
