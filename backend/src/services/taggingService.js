import crypto from "node:crypto";
import { getConfig } from "../config.js";
import { sanitizeInspector } from "../db/client.js";
import { explainFind } from "../db/explain.js";
import { REPLAY_SUGGESTIONS } from "../seed/replayFixtures.js";
import { buildLiveLlmRequest, callLiveLlm } from "./llmAdapter.js";
import {
  buildAncestorChain,
  createConceptNode,
  expandConcept,
  resolveBreadcrumbsForConceptIds,
  slugifyConceptId,
} from "./taxonomyService.js";

const MAX_CANDIDATES = 10;
const MAX_SUGGESTIONS = 5;
const MAX_MISSING_PROPOSALS = 3;

function normalizeTokens(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

function getInputFieldValue(inputSnapshot, fieldPath) {
  if (!fieldPath || typeof fieldPath !== "string") return undefined;
  const parts = fieldPath.split(".");
  let cur = inputSnapshot;
  for (const part of parts) {
    if (cur && typeof cur === "object" && part in cur) {
      cur = cur[part];
    } else {
      return undefined;
    }
  }
  return cur;
}

function evidenceMatchesInput(inputSnapshot, evidence) {
  if (!evidence || typeof evidence !== "object") return false;
  if (!evidence.field || evidence.value === undefined || evidence.value === null) return false;
  const actual = getInputFieldValue(inputSnapshot, evidence.field);
  if (actual === undefined || actual === null) return false;

  const actualStr = Array.isArray(actual)
    ? actual.join(" ").toLowerCase()
    : typeof actual === "object"
      ? JSON.stringify(actual).toLowerCase()
      : String(actual).toLowerCase();
  const claimedStr = String(evidence.value).trim().toLowerCase();
  if (!claimedStr) return false;

  return actualStr.includes(claimedStr);
}

export function validateProposalOutput({
  output,
  inputSnapshot,
  candidateIds,
  validTaxonomyNodeIds,
}) {
  const errors = [];
  const candidateSet = new Set(candidateIds);
  const validNodeSet = new Set(validTaxonomyNodeIds);

  if (!output || typeof output !== "object") {
    throw new Error("Proposal output must be a JSON object.");
  }

  const rawSuggestions = Array.isArray(output.suggestions) ? output.suggestions : [];
  const rawMissing = Array.isArray(output.missingConceptProposals)
    ? output.missingConceptProposals
    : [];

  if (rawSuggestions.length > MAX_SUGGESTIONS) {
    errors.push(`Too many suggestions (${rawSuggestions.length} > max ${MAX_SUGGESTIONS}).`);
  }
  if (rawMissing.length > MAX_MISSING_PROPOSALS) {
    errors.push(`Too many missing-concept proposals (${rawMissing.length} > max ${MAX_MISSING_PROPOSALS}).`);
  }

  const seenConceptIds = new Set();
  const validatedSuggestions = [];

  for (const s of rawSuggestions) {
    if (!s || typeof s !== "object") {
      errors.push("Malformed suggestion entry.");
      continue;
    }
    if (!validNodeSet.has(s.conceptId)) {
      errors.push(`Unknown conceptId '${s.conceptId}' does not exist in taxonomy.`);
      continue;
    }
    if (!candidateSet.has(s.conceptId)) {
      errors.push(`Selected conceptId '${s.conceptId}' was not in the retrieved candidate list.`);
      continue;
    }
    if (seenConceptIds.has(s.conceptId)) {
      errors.push(`Duplicate suggestion for conceptId '${s.conceptId}'.`);
      continue;
    }
    if (!evidenceMatchesInput(inputSnapshot, s.evidence)) {
      errors.push(
        `Evidence for '${s.conceptId}' (${s.evidence?.field}: ${s.evidence?.value}) is missing or not present in SKU input.`,
      );
      continue;
    }
    seenConceptIds.add(s.conceptId);
    validatedSuggestions.push({
      conceptId: s.conceptId,
      evidence: {
        field: String(s.evidence.field),
        value: String(s.evidence.value),
      },
      rationale: String(s.rationale || "").slice(0, 400),
      decision: "pending",
    });
  }

  const validatedMissing = [];
  for (const m of rawMissing) {
    if (!m || typeof m !== "object") {
      errors.push("Malformed missing-concept proposal.");
      continue;
    }
    if (!m.proposedLabel || typeof m.proposedLabel !== "string") {
      errors.push("Missing-concept proposal requires proposedLabel.");
      continue;
    }
    if (!validNodeSet.has(m.proposedParentId)) {
      errors.push(`Invalid proposedParentId '${m.proposedParentId}' for missing concept '${m.proposedLabel}'.`);
      continue;
    }
    if (!evidenceMatchesInput(inputSnapshot, m.evidence)) {
      errors.push(
        `Evidence for missing concept '${m.proposedLabel}' is missing or not present in SKU input.`,
      );
      continue;
    }
    validatedMissing.push({
      proposalId: `gap:${crypto.randomUUID().slice(0, 8)}`,
      proposedLabel: m.proposedLabel.trim(),
      proposedParentId: m.proposedParentId,
      evidence: {
        field: String(m.evidence.field),
        value: String(m.evidence.value),
      },
      rationale: String(m.rationale || "").slice(0, 400),
      status: "queued",
    });
  }

  if (errors.length > 0) {
    const err = new Error(`Proposal validation rejected: ${errors.join("; ")}`);
    err.validationErrors = errors;
    err.status = 422;
    throw err;
  }

  const uncertainty = ["low", "medium", "high"].includes(output.uncertainty)
    ? output.uncertainty
    : validatedSuggestions.length === 0
      ? "high"
      : "medium";

  return {
    suggestions: validatedSuggestions,
    uncertainty,
    abstainedReason: output.abstainedReason ? String(output.abstainedReason) : null,
    missingConceptProposals: validatedMissing,
  };
}

export function buildCandidateRetrievalPipeline({ skuText, taxonomyVersion, allowedIds = null }) {
  const vectorFilter = allowedIds
    ? { $and: [{ taxonomyVersion: { $eq: taxonomyVersion } }, { _id: { $in: allowedIds } }] }
    : { taxonomyVersion: { $eq: taxonomyVersion } };

  const searchFilters = [{ equals: { path: "taxonomyVersion", value: taxonomyVersion } }];
  if (allowedIds) {
    searchFilters.push({ in: { path: "_id", value: allowedIds } });
  }

  return [
    {
      $rankFusion: {
        input: {
          pipelines: {
            vectorPipeline: [
              {
                $vectorSearch: {
                  index: "taxonomy_vector_search",
                  path: "description",
                  query: skuText,
                  filter: vectorFilter,
                  numCandidates: 50,
                  limit: MAX_CANDIDATES,
                },
              },
            ],
            searchPipeline: [
              {
                $search: {
                  index: "taxonomy_search",
                  compound: {
                    filter: searchFilters,
                    should: [
                      { phrase: { query: skuText, path: "label", score: { boost: { value: 10 } } } },
                      { phrase: { query: skuText, path: "synonyms", score: { boost: { value: 7 } } } },
                      { text: { query: skuText, path: "label", score: { boost: { value: 4 } } } },
                      { text: { query: skuText, path: "synonyms", score: { boost: { value: 2 } } } },
                      { text: { query: skuText, path: "description", score: { boost: { value: 1 } } } },
                    ],
                  },
                },
              },
              { $limit: MAX_CANDIDATES },
            ],
          },
        },
        combination: {
          weights: {
            vectorPipeline: 0.6,
            searchPipeline: 0.4,
          },
        },
        scoreDetails: true,
      },
    },
    { $addFields: { score: { $meta: "score" }, scoreDetails: { $meta: "scoreDetails" } } },
    { $limit: MAX_CANDIDATES },
    {
      $graphLookup: {
        from: "taxonomy_edges",
        startWith: "$_id",
        connectFromField: "sourceID",
        connectToField: "targetID",
        as: "ancestorEdges",
        maxDepth: 6,
        restrictSearchWithMatch: { taxonomyVersion, relationshipType: "parent-child" },
      },
    },
  ];
}

export async function retrieveCandidateConcepts(db, sku, { branchConceptId, taxonomyVersion }) {
  let allowedIds = null;
  if (branchConceptId) {
    const branch = await expandConcept(db, branchConceptId, {
      direction: "descendants",
      hops: 6,
      includeLateral: false,
      taxonomyVersion,
    });
    if (branch) {
      allowedIds = branch.hierarchyConceptIds;
    }
  }

  const skuText = [sku.name, sku.description, JSON.stringify(sku.attributes || {})]
    .filter(Boolean)
    .join(" ");

  const pipeline = buildCandidateRetrievalPipeline({ skuText, taxonomyVersion, allowedIds });

  try {
    const [docs, allNodes] = await Promise.all([
      db.collection("taxonomy_nodes").aggregate(pipeline).toArray(),
      db
        .collection("taxonomy_nodes")
        .find({ taxonomyVersion }, { projection: { _id: 1, label: 1 } })
        .toArray(),
    ]);
    const labelMap = new Map(allNodes.map((n) => [n._id, n.label]));

    const candidates = docs.map((doc) => {
      const chain = [...buildAncestorChain(doc._id, doc.ancestorEdges || []), doc._id];
      const breadcrumb = chain.map((id) => ({ id, label: labelMap.get(id) || id }));
      return {
        ...doc,
        retrievalScore: Number((doc.score ?? 0).toFixed(5)),
        breadcrumb,
        breadcrumbLabels: breadcrumb.map((b) => b.label).join(" -> "),
      };
    });

    return {
      candidates,
      retrievalEngine: "atlas-rankFusion",
      pipeline,
      fallbackReason: null,
    };
  } catch (err) {
    // Graceful fallback when running against local MongoMemoryReplSet without Atlas Search
    let scopedNodes = await db
      .collection("taxonomy_nodes")
      .find({ taxonomyVersion })
      .sort({ label: 1 })
      .toArray();
    if (allowedIds) {
      const allowedSet = new Set(allowedIds);
      scopedNodes = scopedNodes.filter((n) => allowedSet.has(n._id));
    }

    const skuLower = skuText.toLowerCase();
    const skuTokens = new Set(normalizeTokens(skuLower));

    const scored = scopedNodes.map((node) => {
      const labelLower = node.label.toLowerCase();
      let score = 0;
      if (skuLower.includes(labelLower)) score += 10;

      for (const syn of node.synonyms || []) {
        const synLower = syn.toLowerCase();
        if (skuLower.includes(synLower)) score += 7;
        for (const tok of normalizeTokens(synLower)) {
          if (skuTokens.has(tok)) score += 2;
        }
      }

      for (const tok of normalizeTokens(node.label)) {
        if (skuTokens.has(tok)) score += 4;
      }
      for (const tok of normalizeTokens(node.description)) {
        if (skuTokens.has(tok)) score += 1;
      }

      return { node, score };
    });

    scored.sort((a, b) => b.score - a.score || a.node.label.localeCompare(b.node.label));
    const topScored = scored.slice(0, MAX_CANDIDATES);
    const topCandidates = topScored.map((item) => item.node);
    const scoreById = new Map(topScored.map((item) => [item.node._id, item.score]));
    const breadcrumbs = await resolveBreadcrumbsForConceptIds(
      db,
      topCandidates.map((c) => c._id),
      taxonomyVersion,
    );

    const candidates = topCandidates.map((c) => ({
      ...c,
      retrievalScore: scoreById.get(c._id) ?? 0,
      breadcrumb: breadcrumbs[c._id] || [{ id: c._id, label: c.label }],
      breadcrumbLabels: (breadcrumbs[c._id] || []).map((b) => b.label).join(" -> "),
    }));

    return {
      candidates,
      retrievalEngine: "fallback-in-memory",
      pipeline,
      fallbackReason: err.message,
    };
  }
}

export async function createTaggingSuggestion(
  db,
  { skuId, mode = "replay", branchConceptId = null, taxonomyVersion, model = null },
) {
  const started = performance.now();
  const normalizedMode = mode === "live" ? "live" : "replay";

  const sku = await db.collection("merchant_skus").findOne({ _id: skuId, taxonomyVersion });
  if (!sku) {
    const err = new Error(`SKU '${skuId}' not found.`);
    err.status = 404;
    throw err;
  }

  const allNodes = await db
    .collection("taxonomy_nodes")
    .find({ taxonomyVersion })
    .sort({ label: 1 })
    .toArray();
  const validNodeIds = allNodes.map((n) => n._id);

  const { candidates, retrievalEngine, pipeline, fallbackReason } =
    await retrieveCandidateConcepts(db, sku, {
      branchConceptId,
      taxonomyVersion,
    });
  const candidateIds = candidates.map((c) => c._id);

  const inputSnapshot = {
    skuId: sku._id,
    merchantId: sku.merchantId,
    sourceSkuId: sku.sourceSkuId,
    name: sku.name,
    description: sku.description,
    attributes: sku.attributes,
    sourceMetadata: sku.sourceMetadata,
    taxonomyVersion,
  };

  let rawOutput;
  let modelInfo;
  let llmCall;

  if (normalizedMode === "replay") {
    const fixture = REPLAY_SUGGESTIONS[sku._id];
    if (!fixture) {
      const err = new Error(
        `No saved replay suggestion fixture exists for SKU '${sku._id}'. Try Mac & Cheese, Malbec, or House Special, or configure Live LLM mode.`,
      );
      err.status = 404;
      throw err;
    }
    rawOutput = fixture;
    const latencyMs = Number((performance.now() - started).toFixed(2));
    modelInfo = {
      model: "replay-fixture-authored",
      promptVersion: fixture.promptVersion || "replay-fixture-v1",
      latencyMs,
    };
    const { systemPrompt, userPayload } = buildLiveLlmRequest({
      sku,
      candidates,
      taxonomyVersion,
      allConcepts: allNodes,
    });
    llmCall = {
      executed: false,
      note: "Replay mode used a saved fixture — no live LLM API call was made. Below is the equivalent prompt payload Live mode would send.",
      model: modelInfo.model,
      latencyMs,
      systemPrompt,
      userPayload,
      response: rawOutput,
    };
  } else {
    const liveResult = await callLiveLlm({
      sku,
      candidates,
      taxonomyVersion,
      allConcepts: allNodes,
      model,
    });
    rawOutput = liveResult.output;
    modelInfo = liveResult.modelInfo;
    llmCall = liveResult.llmCall;
  }

  const validated = validateProposalOutput({
    output: rawOutput,
    inputSnapshot,
    candidateIds,
    validTaxonomyNodeIds: validNodeIds,
  });

  const now = new Date().toISOString();
  const shouldAutoTag =
    normalizedMode === "live" &&
    validated.uncertainty === "low" &&
    validated.suggestions.length > 0 &&
    !validated.abstainedReason &&
    validated.missingConceptProposals.length === 0;

  const finalSuggestions = shouldAutoTag
    ? validated.suggestions.map((s) => ({ ...s, decision: "accepted" }))
    : validated.suggestions;

  const reviewDoc = {
    _id: `review:${sku._id}:${Date.now()}`,
    skuId: sku._id,
    taxonomyVersion,
    mode: normalizedMode,
    status: shouldAutoTag ? "reviewed" : "pending",
    inputSnapshot,
    candidateIds,
    candidatesSummary: candidates.map((c) => ({
      _id: c._id,
      label: c.label,
      breadcrumbLabels: c.breadcrumbLabels,
    })),
    modelInfo,
    suggestions: finalSuggestions,
    uncertainty: validated.uncertainty,
    abstainedReason: validated.abstainedReason,
    missingConceptProposals: validated.missingConceptProposals,
    reviewerIdentity: shouldAutoTag ? "llm-auto-tag" : null,
    reviewedAt: shouldAutoTag ? now : null,
    createdAt: now,
    updatedAt: now,
  };

  await db.collection("tagging_reviews").insertOne(reviewDoc);

  let resultingSku = sku;
  if (shouldAutoTag) {
    const nextConceptIds = [
      ...new Set([...(sku.conceptIds || []), ...finalSuggestions.map((s) => s.conceptId)]),
    ];
    const nextCanonicalProductId =
      sku.canonicalProductId || (sku.name ? `product:${slugifyConceptId(sku.name)}` : null);
    await db.collection("merchant_skus").updateOne(
      { _id: sku._id },
      {
        $set: {
          conceptIds: nextConceptIds,
          canonicalProductId: nextCanonicalProductId,
          tagStatus: "accepted",
          updatedAt: now,
        },
      },
    );
    resultingSku =
      (await db.collection("merchant_skus").findOne({ _id: sku._id, taxonomyVersion })) || sku;
  }

  return {
    review: reviewDoc,
    sku: resultingSku,
    autoTagged: shouldAutoTag,
    inspector: sanitizeInspector({
      operation: "createTaggingSuggestion",
      mode: normalizedMode,
      branchConceptId: branchConceptId || null,
      retrievedCandidateCount: candidates.length,
      candidateIds,
      modelInfo,
      preLlm: {
        retrievalEngine,
        fallbackReason,
        skuQuery: {
          collection: "merchant_skus",
          filter: { _id: sku._id, taxonomyVersion },
        },
        pipeline,
        breadcrumbNote:
          "Breadcrumbs are NOT stored in MongoDB. They are computed dynamically from the $graphLookup ancestorEdges in the same aggregation pipeline.",
        topCandidates: candidates.map((c) => ({
          conceptId: c._id,
          label: c.label,
          score: c.retrievalScore ?? 0,
          computedBreadcrumb: c.breadcrumbLabels,
        })),
      },
      llmCall,
      authoritativeSkuTagsModified: shouldAutoTag,
      elapsedMs: Number((performance.now() - started).toFixed(2)),
    }),
  };
}

export async function applyReviewDecision(
  db,
  client,
  { reviewId, decisions = {}, removeConceptIds = [], reviewerIdentity, taxonomyVersion },
) {
  const cfg = getConfig();
  const actor = reviewerIdentity || cfg.reviewerIdentity;
  const started = performance.now();

  let updatedReview = null;
  let updatedSku = null;

  const session = client.startSession();
  try {
    await session.withTransaction(async () => {
      const review = await db
        .collection("tagging_reviews")
        .findOne({ _id: reviewId }, { session });
      if (!review) {
        const err = new Error(`Tagging review '${reviewId}' not found.`);
        err.status = 404;
        throw err;
      }

      const sku = await db
        .collection("merchant_skus")
        .findOne({ _id: review.skuId, taxonomyVersion }, { session });
      if (!sku) {
        const err = new Error(`SKU '${review.skuId}' not found.`);
        err.status = 404;
        throw err;
      }

      const nextSuggestions = (review.suggestions || []).map((s) => {
        const chosen = decisions[s.conceptId];
        if (chosen === "accepted" || chosen === "rejected" || chosen === "pending") {
          return { ...s, decision: chosen };
        }
        return s;
      });

      const acceptedIds = nextSuggestions
        .filter((s) => s.decision === "accepted")
        .map((s) => s.conceptId);

      // Preserve existing accepted direct tags unless explicitly removed
      const removeSet = new Set(Array.isArray(removeConceptIds) ? removeConceptIds : []);
      const mergedConceptSet = new Set(
        (sku.conceptIds || []).filter((id) => !removeSet.has(id)),
      );
      for (const id of acceptedIds) {
        if (!removeSet.has(id)) mergedConceptSet.add(id);
      }
      const nextConceptIds = [...mergedConceptSet];

      const nextTagStatus =
        nextConceptIds.length > 0
          ? "accepted"
          : review.abstainedReason
            ? "abstained"
            : "untagged";

      const now = new Date().toISOString();

      await db.collection("merchant_skus").updateOne(
        { _id: sku._id },
        {
          $set: {
            conceptIds: nextConceptIds,
            tagStatus: nextTagStatus,
            updatedAt: now,
          },
        },
        { session },
      );

      await db.collection("tagging_reviews").updateOne(
        { _id: review._id },
        {
          $set: {
            suggestions: nextSuggestions,
            status: "reviewed",
            reviewerIdentity: actor,
            reviewedAt: now,
            updatedAt: now,
          },
        },
        { session },
      );

      updatedReview = await db
        .collection("tagging_reviews")
        .findOne({ _id: review._id }, { session });
      updatedSku = await db
        .collection("merchant_skus")
        .findOne({ _id: sku._id }, { session });
    });
  } finally {
    await session.endSession();
  }

  return {
    review: updatedReview,
    sku: updatedSku,
    inspector: sanitizeInspector({
      operation: "applyReviewDecision",
      transaction: true,
      reviewId,
      skuId: updatedSku?._id,
      resultingConceptIds: updatedSku?.conceptIds || [],
      missingConceptsPublishedToTaxonomy: false,
      elapsedMs: Number((performance.now() - started).toFixed(2)),
    }),
  };
}

export async function listTaggingState(db, taxonomyVersion) {
  const started = performance.now();
  const reviewsFilter = { taxonomyVersion };
  const queueFilter = {
    taxonomyVersion,
    $or: [
      { tagStatus: { $in: ["untagged", "pending_review", "abstained"] } },
      { _id: { $in: ["sku:m05:MAC-01", "sku:m05:CAV-01", "sku:m10:WINE-MAL-750", "sku:m02:HS-001"] } },
    ],
  };
  const [reviews, queueSkus, explain] = await Promise.all([
    db.collection("tagging_reviews").find(reviewsFilter).sort({ createdAt: -1 }).limit(50).toArray(),
    db.collection("merchant_skus").find(queueFilter).sort({ _id: 1 }).toArray(),
    explainFind(db, "merchant_skus", queueFilter, {
      sort: { _id: 1 },
      maxTimeMS: DB_TIME_LIMIT_MS,
    }),
  ]);

  const missingConceptQueue = [];
  for (const r of reviews) {
    for (const m of r.missingConceptProposals || []) {
      if (m.status !== "queued") continue;
      missingConceptQueue.push({
        reviewId: r._id,
        skuId: r.skuId,
        skuName: r.inputSnapshot?.name || r.skuId,
        mode: r.mode,
        createdAt: r.createdAt,
        ...m,
      });
    }
  }

  return {
    reviews,
    reviewableSkus: queueSkus,
    missingConceptQueue,
    inspector: sanitizeInspector({
      operation: "listTaggingState",
      queries: [
        { collection: "tagging_reviews", filter: reviewsFilter, sort: { createdAt: -1 }, limit: 50 },
        { collection: "merchant_skus", filter: queueFilter, sort: { _id: 1 } },
      ],
      elapsedMs: Number((performance.now() - started).toFixed(2)),
      executionTimeMillis: explain?.executionTimeMillis ?? null,
      explain,
    }),
  };
}

export async function publishMissingConcept(
  db,
  client,
  {
    reviewId,
    proposalId,
    conceptId,
    label,
    parentId,
    description,
    synonyms = [],
    attachToSku = true,
    reviewerIdentity,
    taxonomyVersion,
  },
) {
  const cfg = getConfig();
  const actor = reviewerIdentity || cfg.reviewerIdentity;
  const started = performance.now();

  let createdNode = null;
  let createdEdge = null;
  let updatedReview = null;
  let updatedSku = null;

  const session = client.startSession();
  try {
    await session.withTransaction(async () => {
      const review = await db
        .collection("tagging_reviews")
        .findOne({ _id: reviewId, taxonomyVersion }, { session });
      if (!review) {
        const err = new Error(`Tagging review '${reviewId}' not found.`);
        err.status = 404;
        throw err;
      }

      const proposals = review.missingConceptProposals || [];
      const proposal = proposals.find((p) => p.proposalId === proposalId);
      if (!proposal) {
        const err = new Error(`Missing-concept proposal '${proposalId}' not found on review '${reviewId}'.`);
        err.status = 404;
        throw err;
      }
      if (proposal.status === "published") {
        const err = new Error(`Missing-concept proposal '${proposalId}' has already been published.`);
        err.status = 409;
        throw err;
      }

      const resolvedLabel = String(label || proposal.proposedLabel || "").trim();
      const resolvedParentId = parentId !== undefined ? parentId : proposal.proposedParentId;
      const resolvedDescription =
        String(description || "").trim() ||
        proposal.rationale ||
        `${resolvedLabel} concept promoted from missing-concept queue.`;

      const created = await createConceptNode(db, {
        conceptId: conceptId || resolvedLabel,
        label: resolvedLabel,
        parentId: resolvedParentId || null,
        description: resolvedDescription,
        synonyms,
        taxonomyVersion,
        session,
      });
      createdNode = created.node;
      createdEdge = created.edge;

      const now = new Date().toISOString();
      const nextProposals = proposals.map((p) =>
        p.proposalId === proposalId
          ? {
              ...p,
              status: "published",
              publishedConceptId: createdNode._id,
              publishedAt: now,
              publishedBy: actor,
            }
          : p,
      );

      await db.collection("tagging_reviews").updateOne(
        { _id: review._id },
        {
          $set: {
            missingConceptProposals: nextProposals,
            updatedAt: now,
          },
        },
        { session },
      );

      if (attachToSku && review.skuId) {
        const sku = await db
          .collection("merchant_skus")
          .findOne({ _id: review.skuId, taxonomyVersion }, { session });
        if (sku) {
          const nextConceptIds = [...new Set([...(sku.conceptIds || []), createdNode._id])];
          await db.collection("merchant_skus").updateOne(
            { _id: sku._id },
            {
              $set: {
                conceptIds: nextConceptIds,
                tagStatus: "accepted",
                updatedAt: now,
              },
            },
            { session },
          );
          updatedSku = await db
            .collection("merchant_skus")
            .findOne({ _id: sku._id }, { session });
        }
      }

      updatedReview = await db
        .collection("tagging_reviews")
        .findOne({ _id: review._id }, { session });
    });
  } finally {
    await session.endSession();
  }

  return {
    node: createdNode,
    edge: createdEdge,
    review: updatedReview,
    sku: updatedSku,
    inspector: sanitizeInspector({
      operation: "publishMissingConcept",
      transaction: true,
      reviewId,
      proposalId,
      createdNodeId: createdNode?._id,
      createdEdgeId: createdEdge?._id || null,
      attachedToSkuId: updatedSku?._id || null,
      elapsedMs: Number((performance.now() - started).toFixed(2)),
    }),
  };
}
