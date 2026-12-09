import React, { useEffect, useState } from "react";
import { ArrowRight, GitBranch, Network, Plus } from "lucide-react";
import { api } from "../api/client.js";
import { OntologyGraph } from "../components/OntologyGraph.jsx";
import { QueryTimeTrigger } from "../components/QueryInspector.jsx";

function slugify(text) {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function TreeNode({ node, selectedId, onSelect, expandedSet, onToggle }) {
  const hasChildren = (node.children || []).length > 0;
  const isExpanded = expandedSet.has(node._id);
  const isActive = node._id === selectedId;

  return (
    <div>
      <div
        className={`tree-row ${isActive ? "active" : ""}`}
        onClick={() => onSelect(node._id)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelect(node._id);
          }
        }}
      >
        {hasChildren ? (
          <button
            type="button"
            className="tree-toggle"
            aria-label={isExpanded ? `Collapse ${node.label}` : `Expand ${node.label}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggle(node._id);
            }}
          >
            {isExpanded ? "−" : "+"}
          </button>
        ) : (
          <span style={{ width: 20, display: "inline-block", textAlign: "center", opacity: 0.4 }}>
            ·
          </span>
        )}
        <span style={{ flex: 1 }}>{node.label}</span>
        {node.lateralCount > 0 ? (
          <span className="badge badge-lateral" title="Has lateral related-to edges">
            ↔ {node.lateralCount}
          </span>
        ) : null}
      </div>

      {hasChildren && isExpanded ? (
        <div className="tree-children">
          {node.children.map((child) => (
            <TreeNode
              key={child._id}
              node={child}
              selectedId={selectedId}
              onSelect={onSelect}
              expandedSet={expandedSet}
              onToggle={onToggle}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function OntologyPage({
  treeData,
  selectedConceptId,
  onSelectConcept,
  includeLateral,
  onToggleLateral,
  onFilterCatalogByConcept,
  onOntologyUpdated,
}) {
  const [direction, setDirection] = useState("descendants");
  const [hops, setHops] = useState(6);
  const [detail, setDetail] = useState(null);
  const [expansion, setExpansion] = useState(null);
  const [loading, setLoading] = useState(false);
  const [expandedSet, setExpandedSet] = useState(() => new Set(["beverage", "food", "electronics", "experience", "alcohol", "seafood", "fatty-fish", "salmon", "performing-arts", "theater", "live-music"]));
  const [missingQueue, setMissingQueue] = useState([]);
  const [missingQueueInspector, setMissingQueueInspector] = useState(null);
  const [publishingItem, setPublishingItem] = useState(null);
  const [publishForm, setPublishForm] = useState({
    conceptId: "",
    label: "",
    parentId: "",
    description: "",
    synonyms: "",
    attachToSku: true,
  });
  const [publishBusy, setPublishBusy] = useState(false);
  const [publishMsg, setPublishMsg] = useState(null);
  const [publishErr, setPublishErr] = useState(null);

  const loadMissingQueue = () => {
    api
      .getTaggingState()
      .then((res) => {
        setMissingQueue(res.missingConceptQueue || []);
        if (res.inspector) setMissingQueueInspector(res.inspector);
      })
      .catch(() => {});
  };

  useEffect(() => {
    loadMissingQueue();
  }, []);

  useEffect(() => {
    if (!selectedConceptId) return;
    let active = true;
    setLoading(true);
    Promise.all([
      api.getConceptDetail(selectedConceptId),
      api.expandConcept(selectedConceptId, { direction, hops, includeLateral }),
    ])
      .then(([det, exp]) => {
        if (!active) return;
        setDetail(det);
        setExpansion(exp);
        // Ensure ancestors of selected concept are expanded in tree
        if (det?.ancestors?.length) {
          setExpandedSet((prev) => {
            const next = new Set(prev);
            for (const a of det.ancestors) next.add(a._id);
            next.add(selectedConceptId);
            return next;
          });
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedConceptId, direction, hops, includeLateral]);

  const toggleNode = (id) => {
    setExpandedSet((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const concepts = treeData?.concepts || [];
  const conceptLabel = (id) => concepts.find((c) => c._id === id)?.label || id;

  const openPublishForm = (item) => {
    setPublishErr(null);
    setPublishMsg(null);
    setPublishingItem(item);
    setPublishForm({
      conceptId: slugify(item.proposedLabel),
      label: item.proposedLabel || "",
      parentId: item.proposedParentId || "",
      description: item.rationale || "",
      synonyms: "",
      attachToSku: true,
    });
  };

  const handlePublishMissingConcept = async (e) => {
    e.preventDefault();
    if (!publishingItem) return;
    setPublishBusy(true);
    setPublishErr(null);
    setPublishMsg(null);
    try {
      const synonyms = publishForm.synonyms
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await api.publishMissingConcept(
        publishingItem.reviewId,
        publishingItem.proposalId,
        {
          conceptId: publishForm.conceptId,
          label: publishForm.label,
          parentId: publishForm.parentId || null,
          description: publishForm.description,
          synonyms,
          attachToSku: publishForm.attachToSku,
        },
      );
      setPublishingItem(null);
      loadMissingQueue();
      await onOntologyUpdated?.();
      if (res.node?._id) {
        onSelectConcept(res.node._id);
      }
      setPublishMsg(
        `Added '${res.node.label}' (${res.node._id}) to the ontology${
          res.sku ? ` and tagged ${res.sku.name}` : ""
        }.`,
      );
    } catch (err) {
      setPublishErr(err.message);
    } finally {
      setPublishBusy(false);
    }
  };

  return (
    <div className="stack-md">
      <div className="grid-ontology">
        {/* Left: Collapsible Tree + Missing-Concept Queue */}
        <aside className="stack-md" aria-label="Taxonomy hierarchy tree">
          <div className="card card-accent-top">
            <div className="card-title">
              <span className="row-wrap">
                <GitBranch size={16} color="#00ed64" aria-hidden="true" />
                <span>Single-Parent Taxonomy</span>
              </span>
              <span className="row-wrap" style={{ gap: "0.35rem" }}>
                <span className="badge badge-muted">{treeData?.concepts?.length || 0} nodes</span>
                <QueryTimeTrigger
                  inspector={treeData?.inspector}
                  title="Single-Parent Taxonomy Tree MQL"
                  triggerId="ontology-tree"
                />
              </span>
            </div>
            <p style={{ fontSize: "0.78rem", color: "var(--text-muted)", marginBottom: "0.75rem" }}>
              Roots have depth 0; max depth 6 edges. Depth &amp; breadcrumbs are computed dynamically from{" "}
              <span className="mono">taxonomy_edges</span>.
            </p>

            <div className="stack-sm" style={{ gap: "0.15rem", maxHeight: 520, overflowY: "auto" }}>
              {(treeData?.roots || []).map((root) => (
                <TreeNode
                  key={root._id}
                  node={root}
                  selectedId={selectedConceptId}
                  onSelect={onSelectConcept}
                  expandedSet={expandedSet}
                  onToggle={toggleNode}
                />
              ))}
            </div>
          </div>

          <div className="card" aria-label="Missing-concept queue">
            <div className="card-title">
              <span>Missing-Concept Queue</span>
              <span className="row-wrap" style={{ gap: "0.35rem" }}>
                <span className="badge badge-proposed">{missingQueue.length} queued</span>
                <QueryTimeTrigger
                  inspector={missingQueueInspector}
                  title="Missing-Concept Queue MQL"
                  triggerId="ontology-missing-queue"
                />
              </span>
            </div>
            {publishMsg ? (
              <div className="callout callout-ok" style={{ marginBottom: "0.5rem" }}>
                {publishMsg}
              </div>
            ) : null}
            {publishErr ? (
              <div className="callout callout-err" style={{ marginBottom: "0.5rem" }}>
                {publishErr}
              </div>
            ) : null}
            {missingQueue.length === 0 ? (
              <div className="callout">No missing concepts queued. Proposals from Tag Review appear here.</div>
            ) : (
              <div className="stack-sm">
                {missingQueue.map((item) => {
                  const isEditing =
                    publishingItem?.reviewId === item.reviewId &&
                    publishingItem?.proposalId === item.proposalId;
                  return (
                    <div key={`${item.reviewId}:${item.proposalId}`} className="callout callout-warn">
                      <div className="row-wrap" style={{ justifyContent: "space-between" }}>
                        <strong>{item.proposedLabel}</strong>
                        <span className="badge badge-proposed">QUEUED</span>
                      </div>
                      <div className="mono" style={{ fontSize: "0.72rem", marginTop: "0.2rem" }}>
                        Parent: {conceptLabel(item.proposedParentId)} ({item.proposedParentId})
                      </div>
                      <div style={{ fontSize: "0.72rem", marginTop: "0.2rem" }}>
                        From {item.skuName} ({item.skuId})
                      </div>
                      {!isEditing ? (
                        <div style={{ marginTop: "0.5rem" }}>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={publishBusy}
                            onClick={() => openPublishForm(item)}
                          >
                            <Plus size={13} />
                            Add to Ontology
                          </button>
                        </div>
                      ) : (
                        <form onSubmit={handlePublishMissingConcept} className="stack-sm" style={{ marginTop: "0.6rem" }}>
                          <div className="field">
                            <label htmlFor={`ont-pub-label-${item.proposalId}`}>Concept Label</label>
                            <input
                              id={`ont-pub-label-${item.proposalId}`}
                              className="input"
                              value={publishForm.label}
                              onChange={(e) =>
                                setPublishForm((prev) => ({
                                  ...prev,
                                  label: e.target.value,
                                  conceptId: slugify(e.target.value),
                                }))
                              }
                              required
                            />
                          </div>
                          <div className="field">
                            <label htmlFor={`ont-pub-id-${item.proposalId}`}>Concept ID (slug)</label>
                            <input
                              id={`ont-pub-id-${item.proposalId}`}
                              className="input mono"
                              value={publishForm.conceptId}
                              onChange={(e) =>
                                setPublishForm((prev) => ({ ...prev, conceptId: e.target.value }))
                              }
                              required
                            />
                          </div>
                          <div className="field">
                            <label htmlFor={`ont-pub-parent-${item.proposalId}`}>Parent Concept</label>
                            <select
                              id={`ont-pub-parent-${item.proposalId}`}
                              className="select"
                              value={publishForm.parentId}
                              onChange={(e) =>
                                setPublishForm((prev) => ({ ...prev, parentId: e.target.value }))
                              }
                            >
                              <option value="">(Root concept — depth 0)</option>
                              {concepts.map((c) => (
                                <option key={c._id} value={c._id}>
                                  {"— ".repeat(c.depth || 0)}
                                  {c.label} ({c._id})
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="field">
                            <label htmlFor={`ont-pub-desc-${item.proposalId}`}>Description</label>
                            <input
                              id={`ont-pub-desc-${item.proposalId}`}
                              className="input"
                              value={publishForm.description}
                              onChange={(e) =>
                                setPublishForm((prev) => ({ ...prev, description: e.target.value }))
                              }
                            />
                          </div>
                          <div className="field">
                            <label htmlFor={`ont-pub-syn-${item.proposalId}`}>Synonyms (comma-separated)</label>
                            <input
                              id={`ont-pub-syn-${item.proposalId}`}
                              className="input"
                              value={publishForm.synonyms}
                              onChange={(e) =>
                                setPublishForm((prev) => ({ ...prev, synonyms: e.target.value }))
                              }
                            />
                          </div>
                          <label className="checkbox-row">
                            <input
                              type="checkbox"
                              checked={publishForm.attachToSku}
                              onChange={(e) =>
                                setPublishForm((prev) => ({ ...prev, attachToSku: e.target.checked }))
                              }
                            />
                            <span>Also tag {item.skuName}</span>
                          </label>
                          <div className="row-wrap">
                            <button type="submit" className="btn btn-primary btn-sm" disabled={publishBusy}>
                              Confirm &amp; Add Node
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={publishBusy}
                              onClick={() => setPublishingItem(null)}
                            >
                              Cancel
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </aside>

        {/* Right: Concept Detail + D3 Neighborhood */}
        <section className="stack-md" aria-label="Selected concept neighborhood">
          <div className="card card-accent-top">
            <div className="card-title">
              <span className="row-wrap">
                <Network size={16} color="#06b6d4" aria-hidden="true" />
                <span>{detail?.concept?.label || selectedConceptId}</span>
                <span className="badge badge-muted">{selectedConceptId}</span>
                {detail?.counts ? (
                  <>
                    <span className="badge badge-accepted">{detail.counts.directSkus} direct SKUs</span>
                    <span className="badge badge-inherited">{detail.counts.subtreeSkus} subtree SKUs</span>
                  </>
                ) : null}
              </span>
              <div className="row-wrap">
                <QueryTimeTrigger
                  inspector={detail?.inspector}
                  title={`Concept Detail MQL (${selectedConceptId})`}
                  triggerId="ontology-concept-detail"
                />
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => onFilterCatalogByConcept(selectedConceptId)}
                >
                  Filter Catalog by Concept
                  <ArrowRight size={13} />
                </button>
              </div>
            </div>

            {detail ? (
              <div className="stack-sm">
                <p style={{ fontSize: "0.86rem", color: "var(--text-sec)" }}>
                  {detail.concept.description}
                </p>

                {detail.concept.synonyms?.length > 0 ? (
                  <div className="row-wrap">
                    <span className="kv-key">Synonyms:</span>
                    {detail.concept.synonyms.map((syn) => (
                      <span key={syn} className="badge badge-muted">
                        {syn}
                      </span>
                    ))}
                  </div>
                ) : null}

                <div>
                  <div className="kv-key" style={{ marginBottom: "0.3rem" }}>
                    Ancestor Chain (parent-child)
                  </div>
                  <div className="breadcrumb-row">
                    {detail.breadcrumb.map((b, idx) => (
                      <React.Fragment key={b._id}>
                        {idx > 0 ? <span style={{ color: "var(--text-muted)" }}>→</span> : null}
                        <button
                          type="button"
                          className={`crumb-btn ${b._id === selectedConceptId ? "current" : ""}`}
                          onClick={() => onSelectConcept(b._id)}
                        >
                          {b.label}
                        </button>
                      </React.Fragment>
                    ))}
                  </div>
                </div>

                <div className="grid-2" style={{ gap: "0.75rem", marginTop: "0.25rem" }}>
                  <div className="callout">
                    <div className="kv-key" style={{ marginBottom: "0.35rem" }}>
                      Immediate Children ({detail.children.length})
                    </div>
                    {detail.children.length === 0 ? (
                      <span style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
                        Leaf concept (no narrower concepts)
                      </span>
                    ) : (
                      <div className="row-wrap">
                        {detail.children.map((c) => (
                          <button
                            key={c._id}
                            type="button"
                            className="crumb-btn"
                            onClick={() => onSelectConcept(c._id)}
                          >
                            {c.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="callout">
                    <div className="kv-key" style={{ marginBottom: "0.35rem" }}>
                      Direct Lateral Relationships (related-to)
                    </div>
                    {detail.lateralRelationships.length === 0 ? (
                      <span style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
                        No lateral edges on this concept
                      </span>
                    ) : (
                      <div className="stack-sm" style={{ gap: "0.35rem" }}>
                        <div className="row-wrap">
                          {detail.lateralRelationships.map((lr) => (
                            <button
                              key={lr.edgeId}
                              type="button"
                              className="badge badge-lateral"
                              style={{ cursor: "pointer" }}
                              onClick={() => onSelectConcept(lr.neighbor._id)}
                            >
                              ↔ related-to: {lr.neighbor.label}
                            </button>
                          ))}
                        </div>
                        <span style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}>
                          Symmetric peer association only — never expands descendant queries.
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : null}
          </div>

          {/* Neighborhood Controls + Bounded D3 Graph */}
          <div className="card">
            <div className="card-title">
              <span className="row-wrap">
                <span>Bounded $graphLookup Neighborhood</span>
                <QueryTimeTrigger
                  inspector={expansion?.inspector}
                  title="Ontology Traversal ($graphLookup Pipeline + Lateral Filter)"
                  triggerId="ontology-neighborhood"
                />
              </span>
              <div className="row-wrap">
                <div className="mode-toggle" role="group" aria-label="Traversal direction">
                  <button
                    type="button"
                    className={`mode-btn ${direction === "descendants" ? "active" : ""}`}
                    onClick={() => setDirection("descendants")}
                  >
                    Descendants
                  </button>
                  <button
                    type="button"
                    className={`mode-btn ${direction === "ancestors" ? "active" : ""}`}
                    onClick={() => setDirection("ancestors")}
                  >
                    Ancestors
                  </button>
                </div>

                <label className="row-wrap mono" style={{ fontSize: "0.76rem", color: "var(--text-sec)" }}>
                  <span>Hops: {hops}</span>
                  <input
                    type="range"
                    min="0"
                    max="6"
                    value={hops}
                    onChange={(e) => setHops(Number(e.target.value))}
                  />
                </label>

                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={includeLateral}
                    onChange={(e) => onToggleLateral(e.target.checked)}
                  />
                  <span>Show lateral (related-to)</span>
                </label>
              </div>
            </div>

            {expansion?.truncated ? (
              <div className="callout callout-warn" style={{ marginBottom: "0.75rem" }}>
                Neighborhood output capped at 100 nodes (`truncated: true`).
              </div>
            ) : null}

            {loading && !expansion ? (
              <div className="callout">Loading $graphLookup neighborhood…</div>
            ) : (
              <OntologyGraph
                expansion={expansion}
                selectedConceptId={selectedConceptId}
                onSelectConcept={onSelectConcept}
                includeLateral={includeLateral}
              />
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
