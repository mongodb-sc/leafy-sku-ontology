import React, { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Code2, HelpCircle, Link2, Plus, Sparkles, Tag, XCircle } from "lucide-react";
import { api } from "../api/client.js";
import { QueryInspector } from "../components/QueryInspector.jsx";
import { SkuImage } from "../components/SkuImage.jsx";

function slugify(text) {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function InspectButton({ onClick, title, label }) {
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

export function TagReviewPage({
  concepts,
  canonicalProductIds = [],
  selectedSkuId,
  onSelectSkuId,
  onSkuUpdated,
  onOpenOntology,
}) {
  const [state, setState] = useState(null);
  const [skuDetail, setSkuDetail] = useState(null);
  const [mode, setMode] = useState("live");
  const [branchConceptId, setBranchConceptId] = useState("");
  const [activeReview, setActiveReview] = useState(null);
  const [draftDecisions, setDraftDecisions] = useState({});
  const [manualConceptId, setManualConceptId] = useState("");
  const [canonicalDraft, setCanonicalDraft] = useState("");
  const [publishingItem, setPublishingItem] = useState(null);
  const [publishForm, setPublishForm] = useState({
    conceptId: "",
    label: "",
    parentId: "",
    description: "",
    synonyms: "",
    attachToSku: true,
  });
  const [inspector, setInspector] = useState(null);
  const [queueInspector, setQueueInspector] = useState(null);
  const [skuInspector, setSkuInspector] = useState(null);
  const [suggestInspector, setSuggestInspector] = useState(null);
  const [decisionInspector, setDecisionInspector] = useState(null);
  const [requestedTab, setRequestedTab] = useState(null);
  const [tabRequestKey, setTabRequestKey] = useState(0);
  const inspectorRef = useRef(null);
  const [liveError, setLiveError] = useState(null);
  const [saveBanner, setSaveBanner] = useState(null);
  const [busy, setBusy] = useState(false);
  const [liveModels, setLiveModels] = useState([]);
  const [selectedModel, setSelectedModel] = useState("");
  const [liveModelsError, setLiveModelsError] = useState(null);

  const openInspector = (payload, tab = "mql") => {
    if (!payload) return;
    setInspector(payload);
    setRequestedTab(tab);
    setTabRequestKey((k) => k + 1);
    requestAnimationFrame(() => {
      inspectorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  const loadTaggingState = async () => {
    const res = await api.getTaggingState();
    setState(res);
    if (res.inspector) setQueueInspector(res.inspector);
    return res;
  };

  useEffect(() => {
    loadTaggingState().catch(() => {});
    api
      .getLiveModels()
      .then((res) => {
        setLiveModels(res.models || []);
        setSelectedModel(res.defaultModel || "");
      })
      .catch((err) => setLiveModelsError(err.message));
  }, []);

  useEffect(() => {
    if (!selectedSkuId) return;
    let active = true;
    setLiveError(null);
    setSaveBanner(null);
    api
      .getSku(selectedSkuId)
      .then((res) => {
        if (!active) return;
        setSkuDetail(res.sku);
        setCanonicalDraft(res.sku?.canonicalProductId || "");
        setManualConceptId("");
        setSkuInspector(res.inspector);
        setInspector(res.inspector);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [selectedSkuId]);

  // Sync active review when SKU changes or reviews reload
  useEffect(() => {
    if (!state || !selectedSkuId) return;
    const latest = (state.reviews || []).find((r) => r.skuId === selectedSkuId) || null;
    setActiveReview(latest);
    if (latest) {
      const init = {};
      for (const s of latest.suggestions || []) {
        init[s.conceptId] = s.decision || "pending";
      }
      setDraftDecisions(init);
    } else {
      setDraftDecisions({});
    }
  }, [state, selectedSkuId]);

  const handleSuggest = async (overrideMode) => {
    if (!selectedSkuId) return;
    const runMode = overrideMode || mode;
    setBusy(true);
    setLiveError(null);
    setSaveBanner(null);
    try {
      const res = await api.suggestTags({
        skuId: selectedSkuId,
        mode: runMode,
        branchConceptId: branchConceptId || null,
        model: runMode === "live" ? selectedModel || null : null,
      });
      setActiveReview(res.review);
      setSkuDetail((prev) => ({ ...(prev || {}), ...res.sku }));
      setSuggestInspector(res.inspector);
      setInspector(res.inspector);
      const init = {};
      for (const s of res.review.suggestions || []) {
        init[s.conceptId] = s.decision || "pending";
      }
      setDraftDecisions(init);

      // Pre-select the top recommended concept in the Add Ontology Tag dropdown
      // and pre-fill a suggested canonical product ID if none is set yet.
      const existingConceptIds = new Set(res.sku?.conceptIds || []);
      const recommendedSuggestion = (res.review.suggestions || []).find(
        (s) => s.conceptId && !existingConceptIds.has(s.conceptId),
      );
      if (recommendedSuggestion) {
        setManualConceptId(recommendedSuggestion.conceptId);
      }
      if (!res.sku?.canonicalProductId && recommendedSuggestion && res.sku?.name) {
        setCanonicalDraft(`product:${slugify(res.sku.name)}`);
      } else if (res.sku?.canonicalProductId) {
        setCanonicalDraft(res.sku.canonicalProductId);
      }

      if (res.autoTagged) {
        const refreshedSku = await api.getSku(res.sku._id);
        setSkuDetail(refreshedSku.sku);
        setSaveBanner(
          `High confidence — auto-tagged ${res.sku.name} with: ${res.sku.conceptIds.join(", ")}.`,
        );
        onSkuUpdated?.();
      }

      await loadTaggingState();
    } catch (err) {
      if (runMode === "live") {
        setLiveError({
          message: err.message,
          code: err.payload?.code || "LIVE_LLM_ERROR",
          canSwitchToReplay: Boolean(err.payload?.canSwitchToReplay ?? true),
        });
      } else {
        setLiveError({
          message: err.message,
          code: "REPLAY_ERROR",
          canSwitchToReplay: false,
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSaveDecision = async () => {
    if (!activeReview) return;
    setBusy(true);
    setSaveBanner(null);
    try {
      const res = await api.submitDecision(activeReview._id, {
        decisions: draftDecisions,
      });
      setActiveReview(res.review);
      setDecisionInspector(res.inspector);
      setInspector(res.inspector);
      const refreshedSku = await api.getSku(res.sku._id);
      setSkuDetail(refreshedSku.sku);
      await loadTaggingState();
      onSkuUpdated?.();
      setSaveBanner(
        `Saved transactionally (${res.review.reviewerIdentity} at ${res.review.reviewedAt}). Accepted tags: ${
          res.sku.conceptIds.length ? res.sku.conceptIds.join(", ") : "none"
        }. Missing concepts remain queued.`,
      );
    } catch (err) {
      setLiveError({ message: err.message, code: "DECISION_ERROR", canSwitchToReplay: false });
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveAcceptedTag = async (conceptId) => {
    if (!skuDetail) return;
    setBusy(true);
    setLiveError(null);
    setSaveBanner(null);
    try {
      const res = await api.updateSkuClassification(skuDetail._id, {
        removeConceptIds: [conceptId],
      });
      setSkuDetail(res.sku);
      setSkuInspector(res.inspector);
      setInspector(res.inspector);
      await loadTaggingState();
      onSkuUpdated?.();
    } catch (err) {
      setLiveError({ message: err.message, code: "CLASSIFICATION_ERROR", canSwitchToReplay: false });
    } finally {
      setBusy(false);
    }
  };

  const handleManualAddTag = async () => {
    if (!skuDetail || !manualConceptId) return;
    setBusy(true);
    setLiveError(null);
    setSaveBanner(null);
    try {
      const res = await api.updateSkuClassification(skuDetail._id, {
        addConceptIds: [manualConceptId],
      });
      setSkuDetail(res.sku);
      setSkuInspector(res.inspector);
      setInspector(res.inspector);
      setManualConceptId("");
      await loadTaggingState();
      onSkuUpdated?.();
      setSaveBanner(`Added tag '${conceptLabel(manualConceptId)}' to ${res.sku.name}.`);
    } catch (err) {
      setLiveError({ message: err.message, code: "CLASSIFICATION_ERROR", canSwitchToReplay: false });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCanonicalId = async (nextValue) => {
    if (!skuDetail) return;
    setBusy(true);
    setLiveError(null);
    setSaveBanner(null);
    try {
      const res = await api.updateSkuClassification(skuDetail._id, {
        canonicalProductId: nextValue,
      });
      setSkuDetail(res.sku);
      setCanonicalDraft(res.sku?.canonicalProductId || "");
      setSkuInspector(res.inspector);
      setInspector(res.inspector);
      await loadTaggingState();
      onSkuUpdated?.();
      setSaveBanner(
        res.sku.canonicalProductId
          ? `Set canonicalProductId to '${res.sku.canonicalProductId}' on ${res.sku.name}.`
          : `Cleared canonicalProductId on ${res.sku.name}.`,
      );
    } catch (err) {
      setLiveError({ message: err.message, code: "CLASSIFICATION_ERROR", canSwitchToReplay: false });
    } finally {
      setBusy(false);
    }
  };

  const openPublishForm = (item) => {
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
    setBusy(true);
    setLiveError(null);
    setSaveBanner(null);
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
      setInspector(res.inspector);
      if (selectedSkuId) {
        const refreshedSku = await api.getSku(selectedSkuId);
        setSkuDetail(refreshedSku.sku);
        setCanonicalDraft(refreshedSku.sku?.canonicalProductId || "");
      }
      await loadTaggingState();
      onSkuUpdated?.();
      setSaveBanner(
        `Added '${res.node.label}' (${res.node._id}) to the ontology${
          res.sku ? ` and tagged ${res.sku.name}` : ""
        }.`,
      );
    } catch (err) {
      setLiveError({ message: err.message, code: "PUBLISH_CONCEPT_ERROR", canSwitchToReplay: false });
    } finally {
      setBusy(false);
    }
  };

  const conceptLabel = (id) => concepts.find((c) => c._id === id)?.label || id;

  return (
    <div className="stack-md">
      <div className="grid-review">
        {/* Left Sidebar: Mode + Queue + Missing Concept Queue */}
        <aside className="stack-md">
          <section className="card card-accent-top" aria-label="Execution mode and candidate scope">
            <div className="card-title">
              <span>Tagging Execution Mode</span>
              <span className={`badge ${mode === "live" ? "badge-inherited" : "badge-accepted"}`}>
                {mode === "live" ? "LIVE LLM" : "REPLAY FIXTURE"}
              </span>
            </div>

            <div className="stack-sm">
              <div className="mode-toggle" role="group" aria-label="Tagging execution mode">
                <button
                  type="button"
                  className={`mode-btn ${mode === "replay" ? "active" : ""}`}
                  onClick={() => {
                    setMode("replay");
                    setLiveError(null);
                  }}
                >
                  Replay (Fixture)
                </button>
                <button
                  type="button"
                  className={`mode-btn ${mode === "live" ? "active" : ""}`}
                  onClick={() => {
                    setMode("live");
                    setLiveError(null);
                  }}
                >
                  Live (Server LLM)
                </button>
              </div>

              <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                {mode === "replay"
                  ? "Replay uses saved fixture-authored proposals to demonstrate the review & validation workflow deterministically."
                  : state?.liveLlmConfigured
                    ? `Live mode invokes server-side model (${selectedModel || "none selected"}) with bounded <=10 candidates. Errors never fall back silently.`
                    : "Server LLM key is unset. Running Live mode will surface an explicit error and offer switching to Replay."}
              </div>

              {mode === "live" && (
                <div className="field">
                  <label htmlFor="rev-model">Model (cheapest first)</label>
                  <select
                    id="rev-model"
                    className="select"
                    value={selectedModel}
                    onChange={(e) => setSelectedModel(e.target.value)}
                    disabled={liveModels.length === 0}
                  >
                    {liveModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.displayName} · ${m.pricePerMTok.input} in / ${m.pricePerMTok.output} out per 1M
                      </option>
                    ))}
                  </select>
                  {liveModelsError && (
                    <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                      Could not load gateway models: {liveModelsError}
                    </div>
                  )}
                  {!liveModelsError && liveModels.length === 0 && (
                    <div style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                      No live models available (server LLM key may be unset).
                    </div>
                  )}
                </div>
              )}

              <div className="field">
                <label htmlFor="rev-branch">Optional Candidate Branch Scope</label>
                <select
                  id="rev-branch"
                  className="select"
                  value={branchConceptId}
                  onChange={(e) => setBranchConceptId(e.target.value)}
                >
                  <option value="">All concepts (top 10 retrieved)</option>
                  {concepts.map((c) => (
                    <option key={c._id} value={c._id}>
                      {"— ".repeat(c.depth || 0)}
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </section>

          <section className="card" aria-label="Reviewable SKUs">
            <div className="card-title">
              <span>Review Queue SKUs</span>
              <span className="row-wrap" style={{ gap: "0.35rem" }}>
                <span className="badge badge-muted">{state?.reviewableSkus?.length || 0}</span>
                {queueInspector ? (
                  <InspectButton
                    title="Inspect Review Queue MQL"
                    onClick={() => openInspector(queueInspector, "mql")}
                  />
                ) : null}
              </span>
            </div>
            <div className="stack-sm">
              {(state?.reviewableSkus || []).map((sku) => (
                <button
                  key={sku._id}
                  type="button"
                  className={`queue-item ${sku._id === selectedSkuId ? "active" : ""}`}
                  onClick={() => onSelectSkuId(sku._id)}
                >
                  <div className="row-wrap" style={{ justifyContent: "space-between" }}>
                    <strong style={{ color: "var(--text-pri)", fontSize: "0.84rem" }}>{sku.name}</strong>
                    <span
                      className={`badge ${
                        sku.tagStatus === "accepted"
                          ? "badge-accepted"
                          : sku.tagStatus === "abstained"
                            ? "badge-error"
                            : "badge-proposed"
                      }`}
                    >
                      {sku.tagStatus}
                    </span>
                  </div>
                  <div className="mono" style={{ fontSize: "0.7rem", color: "var(--text-muted)", marginTop: "0.2rem" }}>
                    {sku._id} · tags: {(sku.conceptIds || []).length}
                  </div>
                </button>
              ))}
            </div>
          </section>

          <section className="card" aria-label="Missing-concept queue">
            <div className="card-title">
              <span>Missing-Concept Queue</span>
              <span className="badge badge-proposed">
                {state?.missingConceptQueue?.length || 0} queued
              </span>
            </div>
            <p style={{ fontSize: "0.75rem", color: "var(--text-muted)", marginBottom: "0.6rem" }}>
              Gaps stay queued until a taxonomy owner promotes them into <span className="mono">taxonomy_nodes</span> and <span className="mono">taxonomy_edges</span>.
            </p>
            {(state?.missingConceptQueue || []).length === 0 ? (
              <div className="callout">No missing-concept proposals queued yet. Try suggesting tags for Malbec.</div>
            ) : (
              <div className="stack-sm">
                {state.missingConceptQueue.map((item) => {
                  const isEditing =
                    publishingItem?.reviewId === item.reviewId &&
                    publishingItem?.proposalId === item.proposalId;
                  return (
                    <div key={`${item.reviewId}:${item.proposalId}`} className="callout callout-warn">
                      <div className="row-wrap" style={{ justifyContent: "space-between" }}>
                        <strong>{item.proposedLabel}</strong>
                        <span className="badge badge-proposed">QUEUED</span>
                      </div>
                      <div className="mono" style={{ fontSize: "0.72rem", marginTop: "0.25rem" }}>
                        Parent: {conceptLabel(item.proposedParentId)} ({item.proposedParentId})
                      </div>
                      <div className="mono" style={{ fontSize: "0.7rem", opacity: 0.9, marginTop: "0.2rem" }}>
                        Evidence ({item.evidence?.field}): "{item.evidence?.value}"
                      </div>
                      <div style={{ fontSize: "0.72rem", marginTop: "0.25rem" }}>
                        From {item.skuName} ({item.skuId})
                      </div>

                      {!isEditing ? (
                        <div style={{ marginTop: "0.5rem" }}>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={busy}
                            onClick={() => openPublishForm(item)}
                          >
                            <Plus size={13} />
                            Add to Ontology
                          </button>
                        </div>
                      ) : (
                        <form onSubmit={handlePublishMissingConcept} className="stack-sm" style={{ marginTop: "0.6rem" }}>
                          <div className="field">
                            <label htmlFor={`pub-label-${item.proposalId}`}>Concept Label</label>
                            <input
                              id={`pub-label-${item.proposalId}`}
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
                            <label htmlFor={`pub-id-${item.proposalId}`}>Concept ID (slug)</label>
                            <input
                              id={`pub-id-${item.proposalId}`}
                              className="input mono"
                              value={publishForm.conceptId}
                              onChange={(e) =>
                                setPublishForm((prev) => ({ ...prev, conceptId: e.target.value }))
                              }
                              required
                            />
                          </div>
                          <div className="field">
                            <label htmlFor={`pub-parent-${item.proposalId}`}>Parent Concept</label>
                            <select
                              id={`pub-parent-${item.proposalId}`}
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
                            <label htmlFor={`pub-desc-${item.proposalId}`}>Description</label>
                            <input
                              id={`pub-desc-${item.proposalId}`}
                              className="input"
                              value={publishForm.description}
                              onChange={(e) =>
                                setPublishForm((prev) => ({ ...prev, description: e.target.value }))
                              }
                            />
                          </div>
                          <div className="field">
                            <label htmlFor={`pub-syn-${item.proposalId}`}>Synonyms (comma-separated)</label>
                            <input
                              id={`pub-syn-${item.proposalId}`}
                              className="input"
                              placeholder="e.g. argentine malbec, cahors"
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
                            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
                              Confirm &amp; Add Node
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={busy}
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
          </section>
        </aside>

        {/* Right Main Area: SKU Facts + Proposal + Accept/Reject */}
        <section className="stack-md" aria-label="SKU tagging workspace">
          {skuDetail ? (
            <div className="card card-accent-top">
              <div className="card-title">
                <span className="row-wrap">
                  <Sparkles size={16} color="#00ed64" aria-hidden="true" />
                  <span>Incoming SKU Facts</span>
                  <span className="badge badge-muted">{skuDetail._id}</span>
                  {skuInspector ? (
                    <InspectButton
                      title="Inspect SKU lookup MQL"
                      onClick={() => openInspector(skuInspector, "mql")}
                    />
                  ) : null}
                </span>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={() => handleSuggest()}
                >
                  {busy
                    ? "Running…"
                    : `Suggest Tags (${mode === "live" ? "Live LLM" : "Replay"})`}
                </button>
              </div>

              <div className="row-wrap" style={{ flexWrap: "nowrap", alignItems: "flex-start" }}>
                <SkuImage imageLinks={skuDetail.imageLinks} name={skuDetail.name} size="hero" />
                <div className="stack-sm" style={{ flex: 1 }}>
                  <h2 style={{ fontSize: "1.12rem", color: "var(--text-pri)" }}>{skuDetail.name}</h2>
                  <p style={{ fontSize: "0.86rem", color: "var(--text-sec)" }}>{skuDetail.description}</p>
                  <div className="row-wrap">
                    <span className="kv-key">Authoritative Accepted Tags:</span>
                    {(skuDetail.resolvedTags || []).length > 0 ? (
                      skuDetail.resolvedTags.map((t) => (
                        <span key={t.conceptId} className="badge badge-accepted">
                          <CheckCircle2 size={11} aria-hidden="true" />
                          ACCEPTED: {t.label}
                          <button
                            type="button"
                            aria-label={`Remove accepted tag ${t.label}`}
                            disabled={busy}
                            style={{
                              background: "transparent",
                              border: 0,
                              color: "inherit",
                              cursor: "pointer",
                              marginLeft: "0.25rem",
                              fontWeight: 800,
                            }}
                            onClick={() => handleRemoveAcceptedTag(t.conceptId)}
                          >
                            ×
                          </button>
                        </span>
                      ))
                    ) : (
                      <span className="badge badge-muted">None accepted yet</span>
                    )}
                  </div>

                  <div className="row-wrap">
                    <span className="kv-key">Canonical Product ID:</span>
                    {skuDetail.canonicalProductId ? (
                      <span className="badge badge-inherited mono">{skuDetail.canonicalProductId}</span>
                    ) : (
                      <span className="badge badge-muted">None (unlinked)</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid-2" style={{ gap: "0.75rem", marginTop: "0.85rem" }}>
                <div className="callout">
                  <div className="row-wrap" style={{ marginBottom: "0.4rem" }}>
                    <Tag size={13} color="#00ed64" aria-hidden="true" />
                    <span className="kv-key">Add Ontology Tag (Manual Classification)</span>
                  </div>
                  <div className="row-wrap" style={{ flexWrap: "nowrap" }}>
                    <select
                      aria-label="Select concept to add"
                      className="select"
                      value={manualConceptId}
                      onChange={(e) => setManualConceptId(e.target.value)}
                      style={{ flex: 1 }}
                    >
                      <option value="">Choose concept…</option>
                      {concepts
                        .filter((c) => !(skuDetail.conceptIds || []).includes(c._id))
                        .map((c) => (
                          <option key={c._id} value={c._id}>
                            {"— ".repeat(c.depth || 0)}
                            {c.label} ({c._id})
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busy || !manualConceptId}
                      onClick={handleManualAddTag}
                    >
                      <Plus size={13} />
                      Add Tag
                    </button>
                  </div>
                </div>

                <div className="callout">
                  <div className="row-wrap" style={{ marginBottom: "0.4rem" }}>
                    <Link2 size={13} color="#06b6d4" aria-hidden="true" />
                    <span className="kv-key">Set Canonical Product ID</span>
                  </div>
                  <div className="row-wrap" style={{ flexWrap: "nowrap" }}>
                    <input
                      aria-label="Canonical Product ID"
                      className="input mono"
                      list="canonical-product-ids-list"
                      placeholder="e.g. product:heineken-original-330ml-bottle"
                      value={canonicalDraft}
                      onChange={(e) => setCanonicalDraft(e.target.value)}
                      style={{ flex: 1 }}
                    />
                    <datalist id="canonical-product-ids-list">
                      {canonicalProductIds.map((id) => (
                        <option key={id} value={id} />
                      ))}
                    </datalist>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busy || canonicalDraft.trim() === (skuDetail.canonicalProductId || "")}
                      onClick={() => handleSaveCanonicalId(canonicalDraft)}
                    >
                      Save ID
                    </button>
                    {skuDetail.canonicalProductId ? (
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={busy}
                        onClick={() => handleSaveCanonicalId(null)}
                      >
                        Clear
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="kv-grid" style={{ marginTop: "0.85rem" }}>
                <div className="kv-item">
                  <div className="kv-key">attributes</div>
                  <div className="kv-val">{JSON.stringify(skuDetail.attributes || {})}</div>
                </div>
                <div className="kv-item">
                  <div className="kv-key">sourceMetadata</div>
                  <div className="kv-val">{JSON.stringify(skuDetail.sourceMetadata || {})}</div>
                </div>
              </div>
            </div>
          ) : null}

          {liveError ? (
            <div className="callout callout-err" role="alert">
              <div className="row-wrap" style={{ justifyContent: "space-between" }}>
                <span className="row-wrap">
                  <AlertTriangle size={16} aria-hidden="true" />
                  <strong>
                    Live LLM Error ({liveError.code}):
                  </strong>{" "}
                  <span>{liveError.message}</span>
                </span>
                {liveError.canSwitchToReplay ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setMode("replay");
                      setLiveError(null);
                    }}
                  >
                    Switch Explicitly to Replay Mode
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          {saveBanner ? <div className="callout callout-ok">{saveBanner}</div> : null}

          {activeReview ? (
            <div className="card">
              <div className="card-title">
                <span className="row-wrap">
                  <span>Tag Proposal &amp; Human Review</span>
                  <span
                    className={`badge ${
                      activeReview.mode === "live" ? "badge-inherited" : "badge-muted"
                    }`}
                  >
                    MODE: {activeReview.mode.toUpperCase()} ({activeReview.modelInfo?.model})
                  </span>
                  <span
                    className={`badge ${
                      activeReview.status === "reviewed" ? "badge-accepted" : "badge-proposed"
                    }`}
                  >
                    REVIEW: {activeReview.status.toUpperCase()}
                  </span>
                  <span className="badge badge-muted">
                    UNCERTAINTY: {activeReview.uncertainty?.toUpperCase()}
                  </span>
                  {suggestInspector?.llmCall ? (
                    <InspectButton
                      title="Inspect LLM Call prompt & response"
                      label="LLM"
                      onClick={() => openInspector(suggestInspector, "llm")}
                    />
                  ) : null}
                  {decisionInspector || suggestInspector ? (
                    <InspectButton
                      title="Inspect Review MQL"
                      label="MQL"
                      onClick={() => openInspector(decisionInspector || suggestInspector, "mql")}
                    />
                  ) : null}
                </span>

                {activeReview.suggestions?.length > 0 ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy}
                    onClick={handleSaveDecision}
                  >
                    Save Review Decision (Transaction)
                  </button>
                ) : null}
              </div>

              {/* Bounded retrieved candidates */}
              <div style={{ marginBottom: "0.9rem" }}>
                <div className="row-wrap" style={{ marginBottom: "0.35rem", gap: "0.45rem" }}>
                  <span className="kv-key">
                    Bounded Retrieved Candidates ({activeReview.candidateIds?.length || 0} / max 10)
                  </span>
                  {suggestInspector?.preLlm ? (
                    <InspectButton
                      title="Inspect Pre-LLM candidate retrieval & dynamic breadcrumbs"
                      label="PRE-LLM"
                      onClick={() => openInspector(suggestInspector, "pre-llm")}
                    />
                  ) : null}
                </div>
                <div className="row-wrap">
                  {(activeReview.candidatesSummary || []).map((c) => (
                    <button
                      key={c._id}
                      type="button"
                      className="badge badge-muted"
                      style={{ cursor: "pointer" }}
                      title={`${c.breadcrumbLabels} — click to open in Ontology`}
                      onClick={() => onOpenOntology?.(c._id)}
                    >
                      {c.label} ({c._id})
                    </button>
                  ))}
                </div>
              </div>

              {/* Abstention banner */}
              {activeReview.abstainedReason ? (
                <div className="callout callout-err" style={{ marginBottom: "0.9rem" }}>
                  <div className="row-wrap">
                    <HelpCircle size={16} aria-hidden="true" />
                    <strong>Abstained (No Authoritative Tag Invented):</strong>
                  </div>
                  <p style={{ marginTop: "0.3rem", fontSize: "0.84rem" }}>
                    {activeReview.abstainedReason}
                  </p>
                </div>
              ) : null}

              {/* Proposed suggestions */}
              {activeReview.suggestions?.length > 0 ? (
                <div className="stack-sm">
                  <div className="kv-key">
                    Proposed Existing-Concept Suggestions (Distinct from Accepted Tags until Saved)
                  </div>
                  {activeReview.suggestions.map((sug) => {
                    const decision = draftDecisions[sug.conceptId] || sug.decision || "pending";
                    return (
                      <div
                        key={sug.conceptId}
                        className="callout"
                        style={{
                          border: "1px dashed rgba(255, 199, 107, 0.55)",
                          background: "rgba(255, 199, 107, 0.06)",
                        }}
                      >
                        <div className="row-wrap" style={{ justifyContent: "space-between" }}>
                          <div className="row-wrap">
                            <span className="badge badge-proposed">
                              PROPOSED: {conceptLabel(sug.conceptId)} ({sug.conceptId})
                            </span>
                            <span
                              className={`badge ${
                                decision === "accepted"
                                  ? "badge-accepted"
                                  : decision === "rejected"
                                    ? "badge-error"
                                    : "badge-muted"
                              }`}
                            >
                              decision: {decision}
                            </span>
                          </div>

                          <div className="row-wrap">
                            <button
                              type="button"
                              className={`btn btn-sm btn-accept ${decision === "accepted" ? "selected" : ""}`}
                              onClick={() =>
                                setDraftDecisions((prev) => ({
                                  ...prev,
                                  [sug.conceptId]: "accepted",
                                }))
                              }
                            >
                              <CheckCircle2 size={13} />
                              Accept
                            </button>
                            <button
                              type="button"
                              className={`btn btn-sm btn-reject ${decision === "rejected" ? "selected" : ""}`}
                              onClick={() =>
                                setDraftDecisions((prev) => ({
                                  ...prev,
                                  [sug.conceptId]: "rejected",
                                }))
                              }
                            >
                              <XCircle size={13} />
                              Reject
                            </button>
                          </div>
                        </div>

                        <div className="mono" style={{ fontSize: "0.75rem", color: "var(--amber)", marginTop: "0.45rem" }}>
                          Cited Input Evidence — field: <strong>{sug.evidence?.field}</strong> → "
                          {sug.evidence?.value}"
                        </div>
                        <p style={{ fontSize: "0.82rem", color: "var(--text-sec)", marginTop: "0.25rem" }}>
                          {sug.rationale}
                        </p>
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {/* Missing-concept proposals inside this review */}
              {(activeReview.missingConceptProposals || []).length > 0 ? (
                <div className="stack-sm" style={{ marginTop: "0.9rem" }}>
                  <div className="kv-key">
                    Missing-Concept Proposals (Promote to Ontology from Queue or Below)
                  </div>
                  {activeReview.missingConceptProposals.map((m) => (
                    <div key={m.proposalId} className="callout callout-warn">
                      <div className="row-wrap" style={{ justifyContent: "space-between" }}>
                        <strong>
                          Proposed Concept: {m.proposedLabel} (under{" "}
                          {conceptLabel(m.proposedParentId)} / {m.proposedParentId})
                        </strong>
                        <span
                          className={`badge ${
                            m.status === "published" ? "badge-accepted" : "badge-proposed"
                          }`}
                        >
                          STATUS: {m.status.toUpperCase()}
                          {m.publishedConceptId ? ` (${m.publishedConceptId})` : ""}
                        </span>
                      </div>
                      <div className="mono" style={{ fontSize: "0.74rem", marginTop: "0.3rem" }}>
                        Evidence — field: <strong>{m.evidence?.field}</strong> → "{m.evidence?.value}"
                      </div>
                      <p style={{ fontSize: "0.82rem", marginTop: "0.25rem" }}>{m.rationale}</p>
                      {m.status === "queued" ? (
                        <div style={{ marginTop: "0.45rem" }}>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={busy}
                            onClick={() =>
                              openPublishForm({
                                reviewId: activeReview._id,
                                skuId: activeReview.skuId,
                                skuName: activeReview.inputSnapshot?.name || activeReview.skuId,
                                ...m,
                              })
                            }
                          >
                            <Plus size={13} />
                            Add to Ontology
                          </button>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}

              {activeReview.reviewedAt ? (
                <div className="mono" style={{ fontSize: "0.72rem", color: "var(--text-muted)", marginTop: "0.75rem" }}>
                  Reviewed by {activeReview.reviewerIdentity} at {activeReview.reviewedAt} · prompt:{" "}
                  {activeReview.modelInfo?.promptVersion} · latency: {activeReview.modelInfo?.latencyMs} ms
                </div>
              ) : null}
            </div>
          ) : (
            <div className="callout">
              Click <strong>Suggest Tags</strong> above to retrieve bounded candidate concepts and generate a reviewable proposal.
            </div>
          )}
        </section>
      </div>

      <QueryInspector
        inspector={inspector}
        title="Tagging & Review Transaction Inspector"
        containerRef={inspectorRef}
        requestedTab={requestedTab}
        tabRequestKey={tabRequestKey}
      />
    </div>
  );
}
