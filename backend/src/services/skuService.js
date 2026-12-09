import { sanitizeInspector } from "../db/client.js";
import { explainAggregate, explainFind } from "../db/explain.js";
import { MAX_CATALOG_PAGE_SIZE, MAX_HIERARCHY_DEPTH, MAX_ONTOLOGY_NODES } from "../db/schema.js";
import { MERCHANTS } from "../seed/merchantsData.js";
import { clampHops, expandConcept, resolveBreadcrumbsForConceptIds } from "./taxonomyService.js";

const DB_TIME_LIMIT_MS = 2000;
const SKU_COLLECTION = "merchant_skus";
export const SKU_TEXT_INDEX = "sku_search";
export const SKU_VECTOR_INDEX = "sku_vector_search";
// Semantic (vector) search returns a fixed candidate set; facet counts are computed over it.
export const SEMANTIC_CANDIDATE_LIMIT = MAX_CATALOG_PAGE_SIZE;

// Facets are keyed by the query parameter name. `path` is the document field they filter on.
// Concept (taxonomy) filtering is not a facet: it goes through $graphLookup expansion instead.
export const FACET_DEFS = [
  { key: "merchantId", path: "merchantId", label: "Merchant" },
  { key: "brand", path: "attributes.brand", label: "Brand" },
  { key: "packaging", path: "attributes.packaging", label: "Packaging" },
  { key: "theaterCircuit", path: "attributes.theaterCircuit", label: "Theater circuit" },
  { key: "genre", path: "attributes.genres", label: "Experience genre" },
  { key: "preparation", path: "attributes.preparation", label: "Preparation" },
  { key: "condition", path: "attributes.condition", label: "Condition" },
];

export async function getCatalogMeta(db, taxonomyVersion) {
  const [canonicalIds, totalSkus] = await Promise.all([
    db
      .collection("merchant_skus")
      .distinct("canonicalProductId", { taxonomyVersion, canonicalProductId: { $ne: null } }),
    db.collection("merchant_skus").countDocuments({ taxonomyVersion }),
  ]);

  return {
    taxonomyVersion,
    merchants: MERCHANTS,
    canonicalProductIds: canonicalIds.sort(),
    totalSkus,
  };
}

export async function getSkuById(db, skuId, taxonomyVersion) {
  const started = performance.now();
  const filter = { _id: skuId, taxonomyVersion };
  const [sku, explain] = await Promise.all([
    db.collection("merchant_skus").findOne(filter, { maxTimeMS: DB_TIME_LIMIT_MS }),
    explainFind(db, "merchant_skus", filter, { limit: 1, maxTimeMS: DB_TIME_LIMIT_MS }),
  ]);
  if (!sku) return null;

  const breadcrumbs = await resolveBreadcrumbsForConceptIds(db, sku.conceptIds, taxonomyVersion);
  const elapsedMs = Number((performance.now() - started).toFixed(2));

  return {
    sku: {
      ...sku,
      resolvedTags: (sku.conceptIds || []).map((cid) => ({
        conceptId: cid,
        label: breadcrumbs[cid]?.at(-1)?.label || cid,
        breadcrumb: breadcrumbs[cid] || [{ id: cid, label: cid }],
      })),
    },
    inspector: sanitizeInspector({
      operation: "getSkuById",
      collection: "merchant_skus",
      filter,
      consultedConceptIds: sku.conceptIds || [],
      elapsedMs,
      executionTimeMillis: explain?.executionTimeMillis ?? null,
      explain,
    }),
  };
}

export async function updateSkuClassification(
  db,
  { skuId, addConceptIds = [], removeConceptIds = [], canonicalProductId, taxonomyVersion },
) {
  const started = performance.now();
  const filter = { _id: skuId, taxonomyVersion };
  const sku = await db.collection("merchant_skus").findOne(filter, { maxTimeMS: DB_TIME_LIMIT_MS });
  if (!sku) {
    const err = new Error(`SKU '${skuId}' not found.`);
    err.status = 404;
    throw err;
  }

  const toAdd = Array.isArray(addConceptIds)
    ? [...new Set(addConceptIds.map((id) => String(id).trim()).filter(Boolean))]
    : [];
  const toRemove = new Set(
    Array.isArray(removeConceptIds)
      ? removeConceptIds.map((id) => String(id).trim()).filter(Boolean)
      : [],
  );

  if (toAdd.length > 0) {
    const existingNodes = await db
      .collection("taxonomy_nodes")
      .find({ _id: { $in: toAdd }, taxonomyVersion }, { projection: { _id: 1 }, maxTimeMS: DB_TIME_LIMIT_MS })
      .toArray();
    const validSet = new Set(existingNodes.map((n) => n._id));
    const missing = toAdd.filter((id) => !validSet.has(id));
    if (missing.length > 0) {
      const err = new Error(`Unknown conceptId(s): ${missing.join(", ")}.`);
      err.status = 400;
      throw err;
    }
  }

  const nextConceptSet = new Set((sku.conceptIds || []).filter((id) => !toRemove.has(id)));
  for (const id of toAdd) {
    if (!toRemove.has(id)) nextConceptSet.add(id);
  }
  const nextConceptIds = [...nextConceptSet];
  if (nextConceptIds.length > 20) {
    const err = new Error("SKU cannot have more than 20 conceptIds.");
    err.status = 400;
    throw err;
  }

  const nextTagStatus =
    nextConceptIds.length > 0
      ? "accepted"
      : sku.tagStatus === "accepted"
        ? "untagged"
        : sku.tagStatus;

  const now = new Date().toISOString();
  const $set = {
    conceptIds: nextConceptIds,
    tagStatus: nextTagStatus,
    updatedAt: now,
  };

  if (canonicalProductId !== undefined) {
    if (canonicalProductId === null || String(canonicalProductId).trim() === "") {
      $set.canonicalProductId = null;
    } else {
      $set.canonicalProductId = String(canonicalProductId).trim();
    }
  }

  await db.collection("merchant_skus").updateOne(filter, { $set });
  const updated = await getSkuById(db, skuId, taxonomyVersion);
  const elapsedMs = Number((performance.now() - started).toFixed(2));

  return {
    sku: updated.sku,
    inspector: sanitizeInspector({
      operation: "updateSkuClassification",
      collection: "merchant_skus",
      filter,
      update: { $set },
      elapsedMs,
    }),
  };
}

// Tokenizes user text into lowercase letter/number runs (Unicode-aware, so "château" survives).
function tokenizeQuery(text) {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

// Keyword search: every query token must match name/description/sourceSkuId/brand, either fuzzily
// (one typo) or as a prefix. Exact phrase matches on name get a relevance boost.
export function buildKeywordSearchStage(text) {
  const tokens = tokenizeQuery(text);
  const paths = ["name", "description", "sourceSkuId", "attributes.brand"];
  return {
    $search: {
      index: SKU_TEXT_INDEX,
      compound: {
        must: tokens.map((token) => ({
          compound: {
            should: [
              { text: { query: token, path: paths, fuzzy: { maxEdits: 1, prefixLength: 1 } } },
              { wildcard: { query: `${token}*`, path: paths, allowAnalyzedField: true } },
            ],
            minimumShouldMatch: 1,
          },
        })),
        should: [{ phrase: { query: text.trim(), path: "name", score: { boost: { value: 5 } } } }],
      },
    },
  };
}

// Semantic search: embeds the query with the same autoEmbed model used for description.
// Structured filters are applied as $vectorSearch prefilters, so results are not post-filtered.
export function buildSemanticSearchStage(text, vectorFilter) {
  return {
    $vectorSearch: {
      index: SKU_VECTOR_INDEX,
      path: "description",
      query: text.trim(),
      filter: vectorFilter,
      numCandidates: 200,
      limit: SEMANTIC_CANDIDATE_LIMIT,
    },
  };
}

// Builds the structured (non-text) match. Passing excludeKey omits that facet's own filter,
// which gives disjunctive counts: selecting Brand=Heineken still shows counts for other brands.
function buildStructuredMatch(
  { taxonomyVersion, sourceSkuId, canonicalProductId, conceptFilter, facetValues },
  excludeKey = null,
) {
  const match = { taxonomyVersion };
  if (sourceSkuId) match.sourceSkuId = sourceSkuId;
  if (canonicalProductId) match.canonicalProductId = canonicalProductId;
  if (conceptFilter) match.conceptIds = conceptFilter;
  for (const def of FACET_DEFS) {
    if (def.key === excludeKey) continue;
    const value = facetValues[def.key];
    if (value) match[def.path] = value;
  }
  return match;
}

function buildFacetOnlyMatch(facetValues, excludeKey = null) {
  const match = {};
  for (const def of FACET_DEFS) {
    if (def.key === excludeKey) continue;
    const value = facetValues[def.key];
    if (value) match[def.path] = value;
  }
  return match;
}

function buildBrowseExpansionStages({ conceptId, taxonomyVersion, hops }) {
  const stages = [{ $match: { _id: conceptId, taxonomyVersion } }];
  if (hops > 0) {
    stages.push({
      $graphLookup: {
        from: "taxonomy_edges",
        startWith: "$_id",
        connectFromField: "targetID",
        connectToField: "sourceID",
        restrictSearchWithMatch: {
          relationshipType: "parent-child",
          taxonomyVersion,
        },
        maxDepth: hops - 1,
        depthField: "traversalDepth",
        as: "traversedEdges",
      },
    });
  }
  stages.push({
    $project: {
      conceptIds:
        hops > 0 ? { $setUnion: [["$_id"], "$traversedEdges.targetID"] } : ["$_id"],
    },
  });
  return stages;
}

// $vectorSearch prefilters accept $eq/$in, not bare values.
function toVectorFilter(match) {
  return Object.fromEntries(
    Object.entries(match).map(([key, value]) => [key, typeof value === "string" ? { $eq: value } : value]),
  );
}

function facetPipelineFor(def, args) {
  return [
    { $match: buildStructuredMatch(args, def.key) },
    { $unwind: `$${def.path}` },
    { $group: { _id: `$${def.path}`, count: { $sum: 1 } } },
    { $sort: { count: -1, _id: 1 } },
  ];
}

// One aggregation: each facet gets its own sub-pipeline with its own filter excluded.
function buildFacetPipeline(prefix, args) {
  const spec = Object.fromEntries(FACET_DEFS.map((def) => [def.key, facetPipelineFor(def, args)]));
  return [...prefix, { $facet: spec }];
}

async function aggregateFacets(db, pipeline) {
  const [raw = {}] = await db
    .collection(SKU_COLLECTION)
    .aggregate(pipeline, { maxTimeMS: DB_TIME_LIMIT_MS })
    .toArray();
  return raw;
}

function readPath(doc, path) {
  return path.split(".").reduce((node, key) => (node == null ? undefined : node[key]), doc);
}

// Facet counts over an in-memory candidate set (used for semantic results, which are
// already capped at SEMANTIC_CANDIDATE_LIMIT docs).
function countFacetsInMemory(docs) {
  return Object.fromEntries(
    FACET_DEFS.map((def) => {
      const counts = new Map();
      for (const doc of docs) {
        const raw = readPath(doc, def.path);
        const values = Array.isArray(raw) ? raw : [raw];
        for (const value of new Set(values.filter((v) => v !== undefined && v !== null))) {
          counts.set(value, (counts.get(value) || 0) + 1);
        }
      }
      const rows = [...counts]
        .map(([_id, count]) => ({ _id, count }))
        .sort((a, b) => b.count - a.count || String(a._id).localeCompare(String(b._id)));
      return [def.key, rows];
    }),
  );
}

function formatFacets(rawByKey) {
  return Object.fromEntries(
    FACET_DEFS.map((def) => [
      def.key,
      {
        label: def.label,
        buckets: (rawByKey[def.key] || []).map((row) => ({ value: row._id, count: row.count })),
      },
    ]),
  );
}

function resolveMode(searchText, searchMode) {
  if (!searchText) return "browse";
  if (searchMode === "semantic") return "semantic";
  return tokenizeQuery(searchText).length > 0 ? "keyword" : "browse";
}

// Browse cursors are _id values; keyword and semantic cursors are numeric offsets.
function parseOffset(cursor) {
  const n = Number.parseInt(cursor ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export async function querySkus(
  db,
  {
    merchantId,
    sourceSkuId,
    canonicalProductId,
    conceptId,
    includeDescendants = false,
    hops = MAX_HIERARCHY_DEPTH,
    brand,
    packaging,
    theaterCircuit,
    genre,
    preparation,
    condition,
    search,
    searchMode = "keyword",
    limit = 25,
    cursor,
    taxonomyVersion,
  },
) {
  const started = performance.now();
  const clampedLimit = Math.max(1, Math.min(MAX_CATALOG_PAGE_SIZE, Number(limit) || 25));
  const clampedHops = clampHops(hops, MAX_HIERARCHY_DEPTH);
  const searchText = (search || "").trim();
  const mode = resolveMode(searchText, searchMode);

  const useSingleBrowseExpansion =
    mode === "browse" && Boolean(conceptId) && Boolean(includeDescendants);

  let conceptFilter = null;
  let expansion = null;
  let consultedConceptIds = [];

  if (conceptId && !useSingleBrowseExpansion) {
    if (includeDescendants) {
      expansion = await expandConcept(db, conceptId, {
        direction: "descendants",
        hops: clampedHops,
        includeLateral: false,
        taxonomyVersion,
      });
      if (!expansion) {
        return {
          notFoundConcept: conceptId,
        };
      }
      consultedConceptIds = expansion.hierarchyConceptIds;
      conceptFilter = { $in: consultedConceptIds };
    } else {
      const exists = await db
        .collection("taxonomy_nodes")
        .findOne({ _id: conceptId, taxonomyVersion }, { maxTimeMS: DB_TIME_LIMIT_MS });
      if (!exists) {
        return {
          notFoundConcept: conceptId,
        };
      }
      consultedConceptIds = [conceptId];
      conceptFilter = conceptId;
    }
  }

  const facetValues = { merchantId, brand, packaging, theaterCircuit, genre, preparation, condition };
  const activeFacets = Object.fromEntries(Object.entries(facetValues).filter(([, value]) => value));
  const args = { taxonomyVersion, sourceSkuId, canonicalProductId, conceptFilter, facetValues: activeFacets };
  const baseMatch = buildStructuredMatch({ ...args, facetValues: {} });
  const fullMatch = buildStructuredMatch(args);

  let items;
  let totalCount;
  let hasMore;
  let nextCursor;
  let truncated = Boolean(expansion?.truncated);
  let facetRaw;
  let mqlFilter = fullMatch;
  let searchStage = null;
  let vectorStage = null;
  let resultsCollection = SKU_COLLECTION;
  let resultsPipeline = null;
  let facetPipeline = null;
  let browseExpansionStages = null;

  if (useSingleBrowseExpansion) {
    browseExpansionStages = buildBrowseExpansionStages({
      conceptId,
      taxonomyVersion,
      hops: clampedHops,
    });
    const baseMatchWithoutConcept = buildStructuredMatch({
      taxonomyVersion,
      sourceSkuId,
      canonicalProductId,
      conceptFilter: null,
      facetValues: {},
    });
    const activeFacetMatch = buildFacetOnlyMatch(activeFacets);
    const fullMatchWithoutConcept = buildStructuredMatch({
      taxonomyVersion,
      sourceSkuId,
      canonicalProductId,
      conceptFilter: null,
      facetValues: activeFacets,
    });
    const pageMatchWithoutConcept = cursor
      ? { $and: [fullMatchWithoutConcept, { _id: { $gt: cursor } }] }
      : fullMatchWithoutConcept;
    const rowFacetMatch = cursor
      ? Object.keys(activeFacetMatch).length > 0
        ? { $and: [activeFacetMatch, { _id: { $gt: cursor } }] }
        : { _id: { $gt: cursor } }
      : activeFacetMatch;

    const facetSpec = Object.fromEntries(
      FACET_DEFS.map((def) => {
        const fMatch = buildFacetOnlyMatch(activeFacets, def.key);
        return [
          def.key,
          [
            ...(Object.keys(fMatch).length > 0 ? [{ $match: fMatch }] : []),
            { $unwind: `$${def.path}` },
            { $group: { _id: `$${def.path}`, count: { $sum: 1 } } },
            { $sort: { count: -1, _id: 1 } },
          ],
        ];
      }),
    );

    const combinedPipeline = [
      ...browseExpansionStages,
      {
        $lookup: {
          from: SKU_COLLECTION,
          localField: "conceptIds",
          foreignField: "conceptIds",
          pipeline: [
            { $match: baseMatchWithoutConcept },
            {
              $facet: {
                rows: [
                  ...(Object.keys(rowFacetMatch).length > 0 ? [{ $match: rowFacetMatch }] : []),
                  { $sort: { _id: 1 } },
                  { $limit: clampedLimit + 1 },
                ],
                count: [
                  ...(Object.keys(activeFacetMatch).length > 0 ? [{ $match: activeFacetMatch }] : []),
                  { $count: "n" },
                ],
                ...facetSpec,
              },
            },
          ],
          as: "result",
        },
      },
    ];

    const [doc] = await db
      .collection("taxonomy_nodes")
      .aggregate(combinedPipeline, { maxTimeMS: DB_TIME_LIMIT_MS })
      .toArray();
    if (!doc) {
      return {
        notFoundConcept: conceptId,
      };
    }

    consultedConceptIds = [...(doc.conceptIds || [conceptId])].sort();
    truncated = consultedConceptIds.length > MAX_ONTOLOGY_NODES;
    const lookupResult = doc.result?.[0] || {};
    const rows = lookupResult.rows || [];
    totalCount = lookupResult.count?.[0]?.n ?? 0;
    hasMore = rows.length > clampedLimit;
    items = hasMore ? rows.slice(0, clampedLimit) : rows;
    nextCursor = hasMore ? items[items.length - 1]._id : null;
    facetRaw = lookupResult;

    resultsCollection = "taxonomy_nodes";
    resultsPipeline = [
      ...browseExpansionStages,
      {
        $lookup: {
          from: SKU_COLLECTION,
          localField: "conceptIds",
          foreignField: "conceptIds",
          pipeline: [
            { $match: pageMatchWithoutConcept },
            { $sort: { _id: 1 } },
            { $limit: clampedLimit },
          ],
          as: "skus",
        },
      },
      { $unwind: "$skus" },
      { $replaceRoot: { newRoot: "$skus" } },
    ];
    facetPipeline = [
      ...browseExpansionStages,
      {
        $lookup: {
          from: SKU_COLLECTION,
          localField: "conceptIds",
          foreignField: "conceptIds",
          pipeline: [{ $match: baseMatchWithoutConcept }, { $facet: facetSpec }],
          as: "facets",
        },
      },
    ];
  } else if (mode === "browse") {
    const pageFilter = cursor ? { $and: [fullMatch, { _id: { $gt: cursor } }] } : fullMatch;
    mqlFilter = pageFilter;
    facetPipeline = buildFacetPipeline([{ $match: baseMatch }], args);
    const [count, rows, raw] = await Promise.all([
      db.collection(SKU_COLLECTION).countDocuments(fullMatch, { maxTimeMS: DB_TIME_LIMIT_MS }),
      db
        .collection(SKU_COLLECTION)
        .find(pageFilter, { maxTimeMS: DB_TIME_LIMIT_MS })
        .sort({ _id: 1 })
        .limit(clampedLimit + 1)
        .toArray(),
      aggregateFacets(db, facetPipeline),
    ]);
    totalCount = count;
    hasMore = rows.length > clampedLimit;
    items = hasMore ? rows.slice(0, clampedLimit) : rows;
    nextCursor = hasMore ? items[items.length - 1]._id : null;
    facetRaw = raw;
  } else if (mode === "keyword") {
    searchStage = buildKeywordSearchStage(searchText);
    const prefix = [searchStage, { $match: baseMatch }];
    const offset = parseOffset(cursor);
    resultsPipeline = [
      ...prefix,
      { $match: fullMatch },
      { $addFields: { searchScore: { $meta: "searchScore" } } },
      { $sort: { searchScore: -1, _id: 1 } },
      { $skip: offset },
      { $limit: clampedLimit + 1 },
    ];
    facetPipeline = buildFacetPipeline(prefix, args);
    const [countRows, rows, raw] = await Promise.all([
      db
        .collection(SKU_COLLECTION)
        .aggregate([...prefix, { $match: fullMatch }, { $count: "n" }], { maxTimeMS: DB_TIME_LIMIT_MS })
        .toArray(),
      db
        .collection(SKU_COLLECTION)
        .aggregate(resultsPipeline, { maxTimeMS: DB_TIME_LIMIT_MS })
        .toArray(),
      aggregateFacets(db, facetPipeline),
    ]);
    totalCount = countRows[0]?.n ?? 0;
    hasMore = rows.length > clampedLimit;
    items = hasMore ? rows.slice(0, clampedLimit) : rows;
    nextCursor = hasMore ? String(offset + clampedLimit) : null;
    facetRaw = raw;
  } else {
    vectorStage = buildSemanticSearchStage(searchText, toVectorFilter(fullMatch));
    resultsPipeline = [vectorStage, { $addFields: { vectorScore: { $meta: "vectorSearchScore" } } }];
    const candidates = await db
      .collection(SKU_COLLECTION)
      .aggregate(resultsPipeline, { maxTimeMS: DB_TIME_LIMIT_MS })
      .toArray();
    const offset = parseOffset(cursor);
    totalCount = candidates.length;
    items = candidates.slice(offset, offset + clampedLimit);
    hasMore = offset + clampedLimit < candidates.length;
    nextCursor = hasMore ? String(offset + clampedLimit) : null;
    truncated = truncated || candidates.length >= SEMANTIC_CANDIDATE_LIMIT;
    facetRaw = countFacetsInMemory(candidates);
  }

  const facets = formatFacets(facetRaw);
  truncated = truncated || hasMore;

  // Resolve breadcrumbs for displayed SKUs
  const allTagIds = [...new Set(items.flatMap((s) => s.conceptIds || []))];
  const breadcrumbs = await resolveBreadcrumbsForConceptIds(db, allTagIds, taxonomyVersion);

  const attributeFilters = Object.fromEntries(
    Object.entries(activeFacets).filter(([key]) => key !== "merchantId"),
  );

  const enrichedItems = items.map((sku) => {
    const resolvedTags = (sku.conceptIds || []).map((cid) => ({
      conceptId: cid,
      label: breadcrumbs[cid]?.at(-1)?.label || cid,
      breadcrumb: breadcrumbs[cid] || [{ id: cid, label: cid }],
    }));

    const explanationPaths = [];
    if (conceptId) {
      for (const cid of sku.conceptIds || []) {
        if (consultedConceptIds.includes(cid)) {
          if (cid === conceptId) {
            explanationPaths.push({
              matchType: "direct",
              matchedTagId: cid,
              path: breadcrumbs[cid]?.slice(-1) || [{ id: cid, label: cid }],
            });
          } else {
            const crumb = breadcrumbs[cid];
            const startIdx = crumb ? crumb.findIndex((step) => step.id === conceptId) : -1;
            const descendantPath =
              expansion?.paths?.[cid] || (startIdx >= 0 ? crumb.slice(startIdx) : null);
            if (descendantPath) {
              explanationPaths.push({
                matchType: "descendant",
                matchedTagId: cid,
                path: descendantPath,
              });
            }
          }
        }
      }
    }

    return {
      ...sku,
      resolvedTags,
      matchExplanation: {
        hierarchyPaths: explanationPaths,
        canonicalProductMatch: canonicalProductId ? sku.canonicalProductId === canonicalProductId : false,
        attributeFiltersApplied: Object.keys(attributeFilters).length > 0 ? attributeFilters : null,
      },
    };
  });

  const sortByMode =
    mode === "browse"
      ? { _id: 1 }
      : mode === "keyword"
        ? { searchScore: -1, _id: 1 }
        : { vectorSearchScore: -1 };

  const [explain, facetExplain] = await Promise.all([
    resultsPipeline
      ? explainAggregate(db, resultsCollection, resultsPipeline, { maxTimeMS: DB_TIME_LIMIT_MS })
      : explainFind(db, resultsCollection, mqlFilter, {
          sort: sortByMode,
          limit: clampedLimit,
          maxTimeMS: DB_TIME_LIMIT_MS,
        }),
    facetPipeline
      ? explainAggregate(db, resultsCollection, facetPipeline, { maxTimeMS: DB_TIME_LIMIT_MS })
      : Promise.resolve(null),
  ]);

  const elapsedMs = Number((performance.now() - started).toFixed(2));

  return {
    mode,
    items: enrichedItems,
    totalCount,
    returnedCount: enrichedItems.length,
    limit: clampedLimit,
    hasMore,
    nextCursor,
    truncated,
    facets,
    inspector: sanitizeInspector({
      operation: "querySkus",
      mode,
      collection: resultsCollection,
      mqlFilter,
      sort: sortByMode,
      searchStage,
      vectorStage,
      resultsPipeline,
      facetPipeline,
      facetStrategy:
        mode === "semantic"
          ? "computed in memory over the semantic candidate set (not disjunctive)"
          : "one $facet aggregation; each facet excludes its own filter (disjunctive)",
      categoryExpansion: useSingleBrowseExpansion
        ? {
            selectedConceptId: conceptId,
            includeDescendants: true,
            hops: clampedHops,
            combinedWithLookup: true,
            pipeline: browseExpansionStages,
            edgeFilter: { relationshipType: "parent-child", taxonomyVersion },
            lateralExcluded: true,
          }
        : expansion
          ? {
              selectedConceptId: conceptId,
              includeDescendants: true,
              hops: clampedHops,
              pipeline: expansion.inspector.pipeline,
              edgeFilter: { relationshipType: "parent-child", taxonomyVersion },
              lateralExcluded: true,
            }
          : conceptId
            ? {
                selectedConceptId: conceptId,
                includeDescendants: false,
                hops: 0,
                pipeline: null,
                lateralExcluded: true,
              }
            : null,
      attributeFilters,
      consultedConceptIds,
      evidencePaths: enrichedItems.slice(0, 10).map((s) => ({
        skuId: s._id,
        paths: s.matchExplanation.hierarchyPaths,
      })),
      limits: {
        pageCap: MAX_CATALOG_PAGE_SIZE,
        requestedLimit: clampedLimit,
        maxHops: MAX_HIERARCHY_DEPTH,
        dbTimeLimitMs: DB_TIME_LIMIT_MS,
        semanticCandidateLimit: SEMANTIC_CANDIDATE_LIMIT,
      },
      totalCount,
      returnedCount: enrichedItems.length,
      hasMore,
      truncated,
      elapsedMs,
      executionTimeMillis: explain?.executionTimeMillis ?? null,
      explain,
      facetExplain,
    }),
  };
}
