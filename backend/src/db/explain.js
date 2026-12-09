import { sanitizeInspector } from "./client.js";

function extractPlanNodes(stage, out = []) {
  if (!stage || typeof stage !== "object") return out;

  const details = {};
  if (stage.indexName) details.indexName = stage.indexName;
  if (typeof stage.isMultiKey === "boolean") details.isMultiKey = stage.isMultiKey;
  if (stage.keyPattern) details.keyPattern = stage.keyPattern;
  if (stage.direction) details.direction = stage.direction;
  if (typeof stage.keysExamined === "number") details.keysExamined = stage.keysExamined;
  if (typeof stage.docsExamined === "number") details.docsExamined = stage.docsExamined;
  if (typeof stage.limitAmount === "number") details.limitAmount = stage.limitAmount;
  if (stage.filter) details.filter = stage.filter;
  if (stage.sortPattern) details.sortPattern = stage.sortPattern;
  if (typeof stage.memUsage === "number") details.memUsage = stage.memUsage;

  const node = {
    stage: stage.stage || "STAGE",
    nReturned: typeof stage.nReturned === "number" ? stage.nReturned : null,
    executionTimeMillisEstimate:
      typeof stage.executionTimeMillisEstimate === "number"
        ? stage.executionTimeMillisEstimate
        : null,
    indexName: stage.indexName || null,
    isMultiKey: typeof stage.isMultiKey === "boolean" ? stage.isMultiKey : null,
    keyPattern: stage.keyPattern || null,
    details,
  };

  // Traverse children first so leaf stages (e.g. IXSCAN) appear at the bottom
  // and parent stages (e.g. FETCH, LIMIT) appear above them, matching Compass.
  if (stage.inputStage) {
    extractPlanNodes(stage.inputStage, out);
  }
  if (Array.isArray(stage.inputStages)) {
    for (const child of stage.inputStages) {
      extractPlanNodes(child, out);
    }
  }
  out.push(node);
  return out;
}

function collectIndexesAndSort(nodes) {
  const indexesMap = new Map();
  let inMemorySort = false;

  for (const n of nodes) {
    if (n.stage === "SORT") {
      inMemorySort = true;
    }
    if (n.indexName && !indexesMap.has(n.indexName)) {
      indexesMap.set(n.indexName, {
        name: n.indexName,
        keyPattern: n.keyPattern || {},
        isMultiKey: Boolean(n.isMultiKey),
      });
    }
  }

  return {
    indexesUsed: [...indexesMap.values()],
    inMemorySort,
  };
}

export function normalizeExplainOutput(rawExplain) {
  if (!rawExplain || typeof rawExplain !== "object") return null;

  // Case 1: Standard find() or cursor-level executionStats
  if (rawExplain.executionStats) {
    const es = rawExplain.executionStats;
    const nodes = extractPlanNodes(es.executionStages, []);
    const { indexesUsed, inMemorySort } = collectIndexesAndSort(nodes);

    return {
      executionTimeMillis:
        typeof es.executionTimeMillis === "number" ? es.executionTimeMillis : 0,
      summary: {
        nReturned: typeof es.nReturned === "number" ? es.nReturned : 0,
        totalDocsExamined:
          typeof es.totalDocsExamined === "number" ? es.totalDocsExamined : 0,
        totalKeysExamined:
          typeof es.totalKeysExamined === "number" ? es.totalKeysExamined : 0,
        executionTimeMillis:
          typeof es.executionTimeMillis === "number" ? es.executionTimeMillis : 0,
        inMemorySort,
        indexesUsed,
      },
      // Compass renders top-down from root stage (e.g. FETCH) down to leaf (e.g. IXSCAN)
      stages: [...nodes].reverse(),
      raw: sanitizeInspector(rawExplain),
    };
  }

  // Case 2: Aggregation pipeline explain (stages array)
  if (Array.isArray(rawExplain.stages) && rawExplain.stages.length > 0) {
    const visualStages = [];
    let totalDocsExamined = 0;
    let totalKeysExamined = 0;
    let nReturned = 0;
    let executionTimeMillis = 0;

    for (const s of rawExplain.stages) {
      if (s.$cursor?.executionStats) {
        const es = s.$cursor.executionStats;
        const cursorNodes = extractPlanNodes(es.executionStages, []);
        visualStages.push(...cursorNodes);
        totalDocsExamined += es.totalDocsExamined || 0;
        totalKeysExamined += es.totalKeysExamined || 0;
        nReturned = es.nReturned ?? nReturned;
        if (typeof es.executionTimeMillis === "number") {
          executionTimeMillis = Math.max(executionTimeMillis, es.executionTimeMillis);
        }
      } else {
        const stageKey = Object.keys(s).find((k) => k.startsWith("$")) || "STAGE";
        const stageVal = s[stageKey];
        const stageTime =
          typeof s.executionTimeMillisEstimate === "number"
            ? s.executionTimeMillisEstimate
            : null;
        if (stageTime !== null) {
          executionTimeMillis = Math.max(executionTimeMillis, stageTime);
        }
        if (typeof s.nReturned === "number") {
          nReturned = s.nReturned;
        }
        visualStages.push({
          stage: stageKey,
          nReturned: typeof s.nReturned === "number" ? s.nReturned : null,
          executionTimeMillisEstimate: stageTime,
          indexName: null,
          isMultiKey: null,
          keyPattern: null,
          details:
            stageVal && typeof stageVal === "object"
              ? sanitizeInspector(stageVal)
              : {},
        });
      }
    }

    const { indexesUsed, inMemorySort } = collectIndexesAndSort(visualStages);

    return {
      executionTimeMillis,
      summary: {
        nReturned,
        totalDocsExamined,
        totalKeysExamined,
        executionTimeMillis,
        inMemorySort,
        indexesUsed,
      },
      stages: [...visualStages].reverse(),
      raw: sanitizeInspector(rawExplain),
    };
  }

  return null;
}

export async function explainFind(
  db,
  collectionName,
  filter,
  { sort, limit, maxTimeMS } = {},
) {
  try {
    let cursor = db.collection(collectionName).find(filter || {});
    if (sort && Object.keys(sort).length > 0) cursor = cursor.sort(sort);
    if (typeof limit === "number") cursor = cursor.limit(limit);
    if (typeof maxTimeMS === "number") cursor = cursor.maxTimeMS(maxTimeMS);
    const raw = await cursor.explain("executionStats");
    return normalizeExplainOutput(raw);
  } catch {
    return null;
  }
}

export async function explainAggregate(
  db,
  collectionName,
  pipeline,
  { maxTimeMS } = {},
) {
  if (!Array.isArray(pipeline) || pipeline.length === 0) return null;
  try {
    const opts = typeof maxTimeMS === "number" ? { maxTimeMS } : {};
    const raw = await db
      .collection(collectionName)
      .aggregate(pipeline, opts)
      .explain("executionStats");
    return normalizeExplainOutput(raw);
  } catch {
    return null;
  }
}
