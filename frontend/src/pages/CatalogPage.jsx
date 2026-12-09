import React, { useEffect, useRef, useState } from "react";
import { ArrowRight, CheckCircle2, Code2, GitBranch, Layers, RotateCcw, Search } from "lucide-react";
import { api } from "../api/client.js";
import { QueryInspector } from "../components/QueryInspector.jsx";
import { SkuImage } from "../components/SkuImage.jsx";

function InspectButton({ onClick, title, label = "MQL" }) {
  return (
    <button
      type="button"
      className="btn btn-sm"
      title={title}
      aria-label={title}
      onClick={onClick}
      style={{
        padding: "0.18rem 0.42rem",
        fontSize: "0.7rem",
        gap: "0.25rem",
        display: "inline-flex",
        alignItems: "center",
      }}
    >
      <Code2 size={12} aria-hidden="true" />
      {label ? <span>{label}</span> : null}
    </button>
  );
}

const MODE_LABELS = {
  browse: "browse",
  keyword: "keyword search",
  semantic: "semantic search",
};

const ONTOLOGY_LEVEL_STYLES = [
  { background: "rgba(0, 237, 100, 0.14)", borderColor: "rgba(0, 237, 100, 0.45)", color: "#00ed64" },
  { background: "rgba(6, 182, 212, 0.14)", borderColor: "rgba(6, 182, 212, 0.45)", color: "#22d3ee" },
  { background: "rgba(96, 165, 250, 0.14)", borderColor: "rgba(96, 165, 250, 0.45)", color: "#60a5fa" },
  { background: "rgba(167, 139, 250, 0.14)", borderColor: "rgba(167, 139, 250, 0.45)", color: "#c4b5fd" },
  { background: "rgba(251, 191, 36, 0.14)", borderColor: "rgba(251, 191, 36, 0.45)", color: "#fcd34d" },
  { background: "rgba(251, 113, 133, 0.14)", borderColor: "rgba(251, 113, 133, 0.45)", color: "#fda4af" },
  { background: "rgba(45, 212, 191, 0.14)", borderColor: "rgba(45, 212, 191, 0.45)", color: "#5eead4" },
];

// Dropdown options come from the server's facet buckets (counts reflect the other active filters).
// The selected value is kept even when its count is zero, so the control stays in sync.
function facetOptions(data, key, selected) {
  const rows = (data?.facets?.[key]?.buckets || []).map((b) => ({ value: b.value, count: b.count }));
  if (selected && !rows.some((r) => r.value === selected)) {
    rows.push({ value: selected, count: 0 });
  }
  return rows;
}

function facetSuffix(data, key, value) {
  if (!data?.facets) return "";
  const count = data.facets[key]?.buckets.find((b) => b.value === value)?.count ?? 0;
  return ` (${count})`;
}

export function CatalogPage({
  meta,
  concepts,
  filters,
  onChangeFilters,
  onOpenOntology,
  onOpenTagReview,
}) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [selectedSkuId, setSelectedSkuId] = useState(null);
  const [selectedDetail, setSelectedDetail] = useState(null);
  const [skuDetailInspector, setSkuDetailInspector] = useState(null);
  const [activeInspector, setActiveInspector] = useState(null);
  const [inspectorTitle, setInspectorTitle] = useState(
    "Catalog Query Inspector (Sanitized MQL + $graphLookup + Evidence Paths)",
  );
  const [requestedTab, setRequestedTab] = useState(null);
  const [tabRequestKey, setTabRequestKey] = useState(0);
  const inspectorRef = useRef(null);
  const [cursorHistory, setCursorHistory] = useState([]);

  const openInspector = (payload, title) => {
    if (!payload) return;
    setActiveInspector(payload);
    if (title) setInspectorTitle(title);
    setRequestedTab("mql");
    setTabRequestKey((k) => k + 1);
    requestAnimationFrame(() => {
      inspectorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    api
      .querySkus({
        merchantId: filters.merchantId,
        sourceSkuId: filters.sourceSkuId,
        canonicalProductId: filters.canonicalProductId,
        conceptId: filters.conceptId,
        includeDescendants: filters.conceptId ? String(filters.includeDescendants) : undefined,
        hops: filters.conceptId ? filters.hops : undefined,
        brand: filters.brand,
        packaging: filters.packaging,
        theaterCircuit: filters.theaterCircuit,
        genre: filters.genre,
        preparation: filters.preparation,
        condition: filters.condition,
        search: filters.search,
        searchMode: filters.searchMode,
        limit: filters.limit || 25,
        cursor: filters.cursor || undefined,
      })
      .then((res) => {
        if (!active) return;
        setData(res);
        if (res.inspector) {
          setActiveInspector(res.inspector);
          setInspectorTitle("Catalog Query Inspector (Sanitized MQL + $graphLookup + Evidence Paths)");
        }
        const firstId = res.items?.[0]?._id || null;
        setSelectedSkuId((prev) =>
          prev && res.items?.some((item) => item._id === prev) ? prev : firstId,
        );
      })
      .catch((err) => {
        if (!active) return;
        setError(err.message || "Failed to query SKUs");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [filters]);

  useEffect(() => {
    if (!selectedSkuId) {
      setSelectedDetail(null);
      setSkuDetailInspector(null);
      return;
    }
    let active = true;
    api
      .getSku(selectedSkuId)
      .then((res) => {
        if (active) {
          setSelectedDetail(res.sku);
          setSkuDetailInspector(res.inspector || null);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [selectedSkuId]);

  const updateFilter = (patch) => {
    setCursorHistory([]);
    onChangeFilters((prev) => ({ ...prev, ...patch, cursor: "" }));
  };

  const handleNextPage = () => {
    if (!data?.nextCursor) return;
    setCursorHistory((prev) => [...prev, filters.cursor || ""]);
    onChangeFilters((prev) => ({ ...prev, cursor: data.nextCursor }));
  };

  const handlePrevPage = () => {
    if (cursorHistory.length === 0) return;
    const prevCursor = cursorHistory[cursorHistory.length - 1];
    setCursorHistory((prev) => prev.slice(0, -1));
    onChangeFilters((prev) => ({ ...prev, cursor: prevCursor }));
  };

  const clearFilters = () => {
    setCursorHistory([]);
    onChangeFilters({
      merchantId: "",
      sourceSkuId: "",
      canonicalProductId: "",
      conceptId: "",
      includeDescendants: true,
      hops: 6,
      theaterCircuit: "",
      genre: "",
      preparation: "",
      brand: "",
      packaging: "",
      condition: "",
      search: "",
      searchMode: "keyword",
      limit: 25,
      cursor: "",
    });
  };

  const activeSku =
    selectedDetail && selectedDetail._id === selectedSkuId
      ? selectedDetail
      : data?.items?.find((s) => s._id === selectedSkuId) || null;

  return (
    <div className="stack-md">
      {/* Filter Controls Card */}
      <section className="card card-accent-top" aria-label="Catalog filters">
        <div className="card-title">
          <span className="row-wrap">
            <Search size={16} color="#00ed64" aria-hidden="true" />
            <span>Merchant SKU Catalog</span>
          </span>
          <div className="row-wrap">
            {data?.inspector ? (
              <InspectButton
                title="Inspect Facet & Expansion MQL"
                onClick={() =>
                  openInspector(
                    { ...data.inspector, operation: "querySkuFacets" },
                    "Facet & Category Expansion MQL",
                  )
                }
              />
            ) : null}
            <button type="button" className="btn btn-sm" onClick={clearFilters}>
              <RotateCcw size={13} />
              Reset Filters
            </button>
          </div>
        </div>

        <div className="filters-grid">
          <div className="field">
            <label htmlFor="cat-merchant">Merchant (16 seeded)</label>
            <select
              id="cat-merchant"
              className="select"
              value={filters.merchantId}
              onChange={(e) => updateFilter({ merchantId: e.target.value })}
            >
              <option value="">All merchants</option>
              {(meta?.merchants || []).map((m) => (
                <option key={m.merchantId} value={m.merchantId}>
                  {m.merchantId} · {m.name} ({m.merchantType}){facetSuffix(data, "merchantId", m.merchantId)}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="cat-source-sku">Source SKU ID</label>
            <input
              id="cat-source-sku"
              className="input mono"
              placeholder="e.g. 8842 or 1001"
              value={filters.sourceSkuId}
              onChange={(e) => updateFilter({ sourceSkuId: e.target.value })}
            />
          </div>

          <div className="field">
            <label htmlFor="cat-canonical">Canonical Product ID</label>
            <select
              id="cat-canonical"
              className="select mono"
              value={filters.canonicalProductId}
              onChange={(e) => updateFilter({ canonicalProductId: e.target.value })}
            >
              <option value="">Any / ungrouped</option>
              {(meta?.canonicalProductIds || []).map((cp) => (
                <option key={cp} value={cp}>
                  {cp}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="cat-concept">Taxonomy Concept</label>
            <select
              id="cat-concept"
              className="select"
              value={filters.conceptId}
              onChange={(e) => updateFilter({ conceptId: e.target.value })}
            >
              <option value="">All concepts</option>
              {concepts.map((c) => (
                <option key={c._id} value={c._id}>
                  {"— ".repeat(c.depth || 0)}
                  {c.label} ({c._id})
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="cat-desc">Category Expansion</label>
            <label className="checkbox-row" htmlFor="cat-desc">
              <input
                id="cat-desc"
                type="checkbox"
                checked={Boolean(filters.includeDescendants)}
                disabled={!filters.conceptId}
                onChange={(e) => updateFilter({ includeDescendants: e.target.checked })}
              />
              <span>Include descendants</span>
            </label>
          </div>

          <div className="field">
            <label htmlFor="cat-hops">
              Max Hops: {filters.includeDescendants ? filters.hops : 0} (0–6)
            </label>
            <input
              id="cat-hops"
              type="range"
              min="0"
              max="6"
              value={filters.includeDescendants ? filters.hops : 0}
              disabled={!filters.conceptId || !filters.includeDescendants}
              onChange={(e) => updateFilter({ hops: Number(e.target.value) })}
            />
          </div>

          <div className="field">
            <label htmlFor="cat-search">Text Search (Name/Brand/Desc/SKU)</label>
            <input
              id="cat-search"
              className="input"
              placeholder="e.g. Heineken, Salmon, BROKEN"
              value={filters.search}
              onChange={(e) => updateFilter({ search: e.target.value })}
            />
          </div>

          <div className="field">
            <label htmlFor="cat-search-mode">Search Mode</label>
            <select
              id="cat-search-mode"
              className="select"
              value={filters.searchMode || "keyword"}
              onChange={(e) => updateFilter({ searchMode: e.target.value })}
            >
              <option value="keyword">Keyword (Atlas Search)</option>
              <option value="semantic">Semantic (Vector Search)</option>
            </select>
          </div>
        </div>

        {/* Facet attributes row (kept strictly separate from taxonomy hierarchy) */}
        <div
          className="filters-grid"
          style={{ marginTop: "0.75rem", paddingTop: "0.75rem", borderTop: "1px solid var(--border-subtle)" }}
        >
          <div className="field">
            <label htmlFor="cat-circuit">Facet: Theater Circuit</label>
            <select
              id="cat-circuit"
              className="select"
              value={filters.theaterCircuit}
              onChange={(e) => updateFilter({ theaterCircuit: e.target.value })}
            >
              <option value="">Any circuit</option>
              {facetOptions(data, "theaterCircuit", filters.theaterCircuit).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.value} ({o.count})
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="cat-genre">Facet: Experience Genre</label>
            <select
              id="cat-genre"
              className="select"
              value={filters.genre}
              onChange={(e) => updateFilter({ genre: e.target.value })}
            >
              <option value="">Any genre</option>
              {facetOptions(data, "genre", filters.genre).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.value} ({o.count})
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="cat-prep">Facet: Preparation</label>
            <select
              id="cat-prep"
              className="select"
              value={filters.preparation}
              onChange={(e) => updateFilter({ preparation: e.target.value })}
            >
              <option value="">Any preparation</option>
              {facetOptions(data, "preparation", filters.preparation).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.value} ({o.count})
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="cat-cond">Facet: Condition</label>
            <select
              id="cat-cond"
              className="select"
              value={filters.condition}
              onChange={(e) => updateFilter({ condition: e.target.value })}
            >
              <option value="">Any condition</option>
              {facetOptions(data, "condition", filters.condition).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.value} ({o.count})
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="cat-brand">Facet: Brand</label>
            <select
              id="cat-brand"
              className="select"
              value={filters.brand || ""}
              onChange={(e) => updateFilter({ brand: e.target.value })}
            >
              <option value="">Any brand</option>
              {facetOptions(data, "brand", filters.brand).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.value} ({o.count})
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="cat-packaging">Facet: Packaging</label>
            <select
              id="cat-packaging"
              className="select"
              value={filters.packaging || ""}
              onChange={(e) => updateFilter({ packaging: e.target.value })}
            >
              <option value="">Any packaging</option>
              {facetOptions(data, "packaging", filters.packaging).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.value} ({o.count})
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="cat-limit">Page Size (cap 50)</label>
            <select
              id="cat-limit"
              className="select mono"
              value={filters.limit}
              onChange={(e) => updateFilter({ limit: Number(e.target.value) })}
            >
              <option value={10}>10</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
            </select>
          </div>
        </div>
      </section>

      {data?.mode === "semantic" ? (
        <div className="callout">
          Semantic results: facet counts are computed over the top {data.totalCount} vector matches after filters
          are applied, so they are not disjunctive. Keyword mode counts every match.
        </div>
      ) : null}

      {error ? <div className="callout callout-err">{error}</div> : null}

      <div className="grid-2">
        {/* Left: Results Table */}
        <section className="card" aria-label="SKU results">
          <div className="card-title">
            <span className="row-wrap">
              <span>Matching Merchant SKUs</span>
              {data ? (
                <>
                  <span className="badge badge-muted">{MODE_LABELS[data.mode] || data.mode}</span>
                  <span className="badge badge-accepted">
                    {data.returnedCount} of {data.totalCount} total
                  </span>
                  {data.inspector?.elapsedMs !== undefined ? (
                    <span className="badge badge-muted">{data.inspector.elapsedMs} ms</span>
                  ) : null}
                  {data.truncated ? (
                    <span className="badge badge-proposed">PARTIAL / TRUNCATED</span>
                  ) : null}
                </>
              ) : null}
            </span>

            <div className="row-wrap">
              {data?.inspector ? (
                <InspectButton
                  title="Inspect Matching SKUs MQL"
                  onClick={() =>
                    openInspector(
                      data.inspector,
                      "Matching Merchant SKUs MQL",
                    )
                  }
                />
              ) : null}
              <button
                type="button"
                className="btn btn-sm"
                disabled={cursorHistory.length === 0 || loading}
                onClick={handlePrevPage}
              >
                ← Prev Page
              </button>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!data?.hasMore || loading}
                onClick={handleNextPage}
              >
                Next Page →
              </button>
            </div>
          </div>

          {loading ? (
            <div className="callout">Querying MongoDB `merchant_skus`…</div>
          ) : data && data.items.length === 0 ? (
            <div className="callout callout-warn">
              No SKUs matched the current filters. Try clearing attribute facets or enabling{" "}
              <strong>Include descendants</strong>.
            </div>
          ) : (
            <div className="table-wrap">
              <table className="sku-table">
                <thead>
                  <tr>
                    <th>SKU &amp; Merchant</th>
                    <th>Canonical Identity</th>
                    <th>Accepted Tags &amp; Match Explanation</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.items || []).map((sku) => {
                    const isSelected = sku._id === selectedSkuId;
                    return (
                      <tr
                        key={sku._id}
                        className={isSelected ? "selected" : ""}
                        onClick={() => setSelectedSkuId(sku._id)}
                      >
                        <td>
                          <div className="row-wrap" style={{ flexWrap: "nowrap", alignItems: "flex-start" }}>
                            <SkuImage imageLinks={sku.imageLinks} name={sku.name} size="thumb" />
                            <div>
                              <div style={{ fontWeight: 700, color: "var(--text-pri)" }}>{sku.name}</div>
                              <div className="mono" style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}>
                                {sku.merchantId} ({sku.sourceMetadata?.merchantName}) · sourceSkuId:{" "}
                                <strong style={{ color: "var(--text-sec)" }}>{sku.sourceSkuId}</strong>
                              </div>
                            </div>
                          </div>
                        </td>

                        <td>
                          {sku.canonicalProductId ? (
                            <span className="badge badge-muted">{sku.canonicalProductId}</span>
                          ) : (
                            <span className="mono" style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}>
                              null (unlinked)
                            </span>
                          )}
                        </td>

                        <td>
                          <div className="stack-sm" style={{ gap: "0.3rem" }}>
                            <div className="row-wrap">
                              {(sku.resolvedTags || []).length > 0 ? (
                                sku.resolvedTags.map((t) => (
                                  <span key={t.conceptId} className="badge badge-accepted">
                                    <CheckCircle2 size={11} aria-hidden="true" />
                                    {t.label}
                                  </span>
                                ))
                              ) : (
                                <span className="badge badge-proposed">UNTAGGED ({sku.tagStatus})</span>
                              )}
                            </div>

                            {sku.matchExplanation?.hierarchyPaths?.map((hp, i) => (
                              <div key={i} className="row-wrap">
                                <span
                                  className={`badge ${
                                    hp.matchType === "direct" ? "badge-accepted" : "badge-inherited"
                                  }`}
                                >
                                  {hp.matchType === "direct" ? "DIRECT" : "DESCENDANT"}:{" "}
                                  {hp.path.map((n) => n.label).join(" → ")}
                                </span>
                              </div>
                            ))}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Right: Selected SKU Full Detail */}
        <aside className="card" aria-label="SKU detail">
          <div className="card-title">
            <span className="row-wrap">
              <Layers size={16} color="#06b6d4" aria-hidden="true" />
              <span>Merchant SKU Detail</span>
            </span>
            <div className="row-wrap">
              {skuDetailInspector ? (
                <InspectButton
                  title="Inspect SKU Detail MQL"
                  onClick={() =>
                    openInspector(skuDetailInspector, `Merchant SKU Detail MQL (${activeSku?._id || ""})`)
                  }
                />
              ) : null}
              {activeSku ? <span className="badge badge-muted">{activeSku._id}</span> : null}
            </div>
          </div>

          {!activeSku ? (
            <div className="callout">Select any SKU row to inspect merchant-preserved metadata.</div>
          ) : (
            <div className="stack-md">
              <div className="row-wrap" style={{ flexWrap: "nowrap", alignItems: "flex-start" }}>
                <SkuImage imageLinks={activeSku.imageLinks} name={activeSku.name} size="hero" />
                <div className="stack-sm" style={{ gap: "0.3rem" }}>
                  <h2 style={{ fontSize: "1.1rem", color: "var(--text-pri)", lineHeight: 1.25 }}>
                    {activeSku.name}
                  </h2>
                  <p style={{ fontSize: "0.84rem", color: "var(--text-sec)" }}>
                    {activeSku.description}
                  </p>
                  <div className="row-wrap">
                    <span className="badge badge-muted">merchantId: {activeSku.merchantId}</span>
                    <span className="badge badge-muted">sourceSkuId: {activeSku.sourceSkuId}</span>
                    <span
                      className={`badge ${
                        activeSku.tagStatus === "accepted"
                          ? "badge-accepted"
                          : activeSku.tagStatus === "abstained"
                            ? "badge-error"
                            : "badge-proposed"
                      }`}
                    >
                      status: {activeSku.tagStatus}
                    </span>
                  </div>
                </div>
              </div>

              <div>
                <div className="kv-key" style={{ marginBottom: "0.35rem" }}>
                  Canonical Product Reference (Explicit Fixture Mapping)
                </div>
                <div className="callout" style={{ fontSize: "0.78rem" }}>
                  {activeSku.canonicalProductId ? (
                    <button
                      type="button"
                      className="badge badge-inherited mono"
                      style={{ cursor: "pointer", fontSize: "0.76rem", padding: "0.28rem 0.55rem" }}
                      title="Click to filter catalog SKUs by this canonical product ID"
                      onClick={() => {
                        updateFilter({ canonicalProductId: activeSku.canonicalProductId });
                        setSelectedSkuId(null);
                      }}
                    >
                      {activeSku.canonicalProductId}
                    </button>
                  ) : (
                    <span className="mono">null — distinct merchant offering</span>
                  )}
                </div>
              </div>

              <div>
                <div className="kv-key" style={{ marginBottom: "0.35rem" }}>
                  Accepted Direct Taxonomy Tags &amp; Ancestor Breadcrumbs
                </div>
                {(activeSku.resolvedTags || []).length === 0 ? (
                  <div className="callout callout-warn">
                    No accepted tags on this SKU yet. Send it to Tag Review to propose tags.
                  </div>
                ) : (
                  <div className="stack-sm">
                    {activeSku.resolvedTags.map((tag) => (
                      <div key={tag.conceptId} className="callout callout-ok stack-sm" style={{ gap: "0.45rem" }}>
                        <div className="row-wrap" style={{ justifyContent: "space-between", alignItems: "center" }}>
                          <div style={{ fontWeight: 700, color: "var(--text-pri)" }}>
                            {tag.label}{" "}
                            <span className="mono" style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}>
                              ({tag.conceptId})
                            </span>
                          </div>
                          <button
                            type="button"
                            className="btn btn-sm"
                            style={{ padding: "0.16rem 0.45rem", fontSize: "0.7rem", gap: "0.25rem" }}
                            onClick={() => onOpenOntology(tag.conceptId)}
                          >
                            <GitBranch size={11} />
                            Ontology
                          </button>
                        </div>
                        <div className="row-wrap" style={{ gap: "0.3rem", alignItems: "center" }}>
                          {tag.breadcrumb.map((b, idx) => {
                            const levelStyle = ONTOLOGY_LEVEL_STYLES[idx % ONTOLOGY_LEVEL_STYLES.length];
                            return (
                              <React.Fragment key={b.id}>
                                {idx > 0 ? (
                                  <span className="mono" style={{ fontSize: "0.7rem", color: "var(--text-muted)" }}>
                                    →
                                  </span>
                                ) : null}
                                <button
                                  type="button"
                                  className="badge mono"
                                  style={{
                                    cursor: "pointer",
                                    border: `1px solid ${levelStyle.borderColor}`,
                                    background: levelStyle.background,
                                    color: levelStyle.color,
                                    fontSize: "0.72rem",
                                    padding: "0.2rem 0.48rem",
                                  }}
                                  title={`Level ${idx + 1} — click to filter SKUs by ${b.label}`}
                                  onClick={() => {
                                    updateFilter({ conceptId: b.id, includeDescendants: true });
                                    setSelectedSkuId(null);
                                  }}
                                >
                                  {b.label}
                                </button>
                              </React.Fragment>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <div className="kv-key" style={{ marginBottom: "0.35rem" }}>
                  Product Attributes (Embedded Metadata — Never Modeled as Taxonomy Nodes)
                </div>
                <div className="kv-grid">
                  {Object.entries(activeSku.attributes || {}).map(([k, v]) => (
                    <div key={k} className="kv-item">
                      <div className="kv-key">{k}</div>
                      <div className="kv-val">
                        {Array.isArray(v) || typeof v === "object" ? JSON.stringify(v) : String(v)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <div className="kv-key" style={{ marginBottom: "0.35rem" }}>
                  Merchant Source Metadata (Separate from Item Classification)
                </div>
                <div className="kv-grid">
                  {Object.entries(activeSku.sourceMetadata || {}).map(([k, v]) => (
                    <div key={k} className="kv-item">
                      <div className="kv-key">{k}</div>
                      <div className="kv-val">
                        {Array.isArray(v) || typeof v === "object" ? JSON.stringify(v) : String(v)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="row-wrap" style={{ justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => onOpenTagReview(activeSku._id)}
                >
                  Open in Tag Review
                  <ArrowRight size={14} />
                </button>
              </div>
            </div>
          )}
        </aside>
      </div>

      <QueryInspector
        inspector={activeInspector || data?.inspector}
        title={inspectorTitle}
        containerRef={inspectorRef}
        requestedTab={requestedTab}
        tabRequestKey={tabRequestKey}
      />
    </div>
  );
}
