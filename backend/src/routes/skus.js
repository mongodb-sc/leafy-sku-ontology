import { Router } from "express";
import { getConfig } from "../config.js";
import { getDb } from "../db/client.js";
import { getCatalogMeta, getSkuById, querySkus, updateSkuClassification } from "../services/skuService.js";

const router = Router();

router.get("/meta", async (req, res, next) => {
  try {
    const db = getDb();
    const { taxonomyVersion } = getConfig();
    const meta = await getCatalogMeta(db, taxonomyVersion);
    res.json(meta);
  } catch (err) {
    next(err);
  }
});

router.get("/", async (req, res, next) => {
  try {
    const db = getDb();
    const { taxonomyVersion } = getConfig();
    const {
      merchantId,
      sourceSkuId,
      canonicalProductId,
      conceptId,
      includeDescendants,
      hops,
      brand,
      packaging,
      theaterCircuit,
      genre,
      preparation,
      condition,
      search,
      searchMode,
      limit,
      cursor,
    } = req.query;

    const result = await querySkus(db, {
      merchantId: merchantId || undefined,
      sourceSkuId: sourceSkuId || undefined,
      canonicalProductId: canonicalProductId || undefined,
      conceptId: conceptId || undefined,
      includeDescendants: includeDescendants === "true" || includeDescendants === "1",
      hops,
      brand: brand || undefined,
      packaging: packaging || undefined,
      theaterCircuit: theaterCircuit || undefined,
      genre: genre || undefined,
      preparation: preparation || undefined,
      condition: condition || undefined,
      search: search || undefined,
      searchMode: searchMode === "semantic" ? "semantic" : "keyword",
      limit,
      cursor: cursor || undefined,
      taxonomyVersion,
    });

    if (result.notFoundConcept) {
      return res.status(404).json({ error: `Concept '${result.notFoundConcept}' not found.` });
    }
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.get("/:id", async (req, res, next) => {
  try {
    const db = getDb();
    const { taxonomyVersion } = getConfig();
    const id = decodeURIComponent(req.params.id);
    const result = await getSkuById(db, id, taxonomyVersion);
    if (!result) {
      return res.status(404).json({ error: `SKU '${id}' not found.` });
    }
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.patch("/:id", async (req, res, next) => {
  try {
    const db = getDb();
    const { taxonomyVersion } = getConfig();
    const id = decodeURIComponent(req.params.id);
    const { addConceptIds, removeConceptIds, canonicalProductId } = req.body || {};

    const result = await updateSkuClassification(db, {
      skuId: id,
      addConceptIds,
      removeConceptIds,
      canonicalProductId,
      taxonomyVersion,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

export default router;
