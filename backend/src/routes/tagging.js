import { Router } from "express";
import { getConfig } from "../config.js";
import { getClient, getDb } from "../db/client.js";
import {
  applyReviewDecision,
  createTaggingSuggestion,
  listTaggingState,
  publishMissingConcept,
} from "../services/taggingService.js";
import { isAllowedLiveModel, listLiveModels } from "../services/modelService.js";

const router = Router();

router.get("/models", async (req, res, next) => {
  try {
    res.json(await listLiveModels());
  } catch (err) {
    next(err);
  }
});

router.get("/", async (req, res, next) => {
  try {
    const db = getDb();
    const cfg = getConfig();
    const data = await listTaggingState(db, cfg.taxonomyVersion);
    res.json({
      ...data,
      liveLlmConfigured: cfg.llm.configured,
      liveModel: cfg.llm.configured ? cfg.llm.model : null,
    });
  } catch (err) {
    next(err);
  }
});

router.post("/suggest", async (req, res, next) => {
  try {
    const { skuId, mode = "replay", branchConceptId = null, model = null } = req.body || {};
    if (!skuId || typeof skuId !== "string") {
      return res.status(400).json({ error: "skuId is required." });
    }
    if (model !== null && (typeof model !== "string" || !(await isAllowedLiveModel(model)))) {
      return res.status(400).json({ error: `Model '${model}' is not an enabled live model.` });
    }
    const db = getDb();
    const { taxonomyVersion } = getConfig();
    const result = await createTaggingSuggestion(db, {
      skuId,
      mode,
      branchConceptId: branchConceptId || null,
      taxonomyVersion,
      model: model || null,
    });
    res.status(201).json(result);
  } catch (err) {
    if (err.name === "LiveLlmError") {
      return res.status(err.status || 502).json({
        error: err.message,
        code: err.code,
        mode: "live",
        canSwitchToReplay: true,
      });
    }
    next(err);
  }
});

router.post("/:reviewId/decision", async (req, res, next) => {
  try {
    const db = getDb();
    const client = getClient();
    const { taxonomyVersion, reviewerIdentity } = getConfig();
    const reviewId = decodeURIComponent(req.params.reviewId);
    const { decisions, removeConceptIds } = req.body || {};

    if (!decisions || typeof decisions !== "object") {
      return res.status(400).json({ error: "decisions map is required." });
    }

    const result = await applyReviewDecision(db, client, {
      reviewId,
      decisions,
      removeConceptIds,
      reviewerIdentity,
      taxonomyVersion,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post("/:reviewId/missing-concepts/:proposalId/publish", async (req, res, next) => {
  try {
    const db = getDb();
    const client = getClient();
    const { taxonomyVersion, reviewerIdentity } = getConfig();
    const reviewId = decodeURIComponent(req.params.reviewId);
    const proposalId = decodeURIComponent(req.params.proposalId);
    const { conceptId, label, parentId, description, synonyms, attachToSku = true } = req.body || {};

    const result = await publishMissingConcept(db, client, {
      reviewId,
      proposalId,
      conceptId,
      label,
      parentId,
      description,
      synonyms,
      attachToSku: Boolean(attachToSku),
      reviewerIdentity,
      taxonomyVersion,
    });
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

export default router;
