import { sanitizeInspector } from "../db/client.js";
import { explainAggregate, explainFind } from "../db/explain.js";
import { MAX_HIERARCHY_DEPTH, MAX_ONTOLOGY_NODES } from "../db/schema.js";

const DB_TIME_LIMIT_MS = 2000;

export function clampHops(rawHops, fallback = MAX_HIERARCHY_DEPTH) {
  if (rawHops === undefined || rawHops === null || rawHops === "") return fallback;
  const parsed = Number(rawHops);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(0, Math.min(MAX_HIERARCHY_DEPTH, Math.trunc(parsed)));
}

/**
 * Reconstructs ordered parent->child paths from a set of parent-child edges.
 */
export function buildDescendantPaths(rootId, edges, nodeLabelMap) {
  const childrenBySource = new Map();
  for (const e of edges) {
    if (!childrenBySource.has(e.sourceID)) childrenBySource.set(e.sourceID, []);
    childrenBySource.get(e.sourceID).push(e.targetID);
  }
  for (const list of childrenBySource.values()) {
    list.sort((a, b) => (nodeLabelMap.get(a) || a).localeCompare(nodeLabelMap.get(b) || b));
  }

  const paths = new Map();
  paths.set(rootId, [rootId]);
  const queue = [rootId];
  const visited = new Set([rootId]);

  while (queue.length > 0) {
    const cur = queue.shift();
    const curPath = paths.get(cur);
    for (const childId of childrenBySource.get(cur) || []) {
      if (!visited.has(childId)) {
        visited.add(childId);
        paths.set(childId, [...curPath, childId]);
        queue.push(childId);
      }
    }
  }
  return paths;
}

/**
 * Reconstructs ordered root->...->conceptId ancestor chain from parent-child edges.
 */
export function buildAncestorChain(conceptId, edges) {
  const parentByTarget = new Map();
  for (const e of edges) {
    parentByTarget.set(e.targetID, e.sourceID);
  }
  const chain = [];
  const seen = new Set();
  let cur = parentByTarget.get(conceptId);
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    chain.unshift(cur);
    cur = parentByTarget.get(cur);
  }
  return chain;
}

export async function getTaxonomyTree(db, taxonomyVersion) {
  const started = performance.now();
  const nodesFilter = { taxonomyVersion };
  const edgesFilter = { taxonomyVersion, relationshipType: "parent-child" };
  const lateralFilter = { taxonomyVersion, relationshipType: "related-to" };

  const [nodes, parentEdges, lateralEdges] = await Promise.all([
    db.collection("taxonomy_nodes").find(nodesFilter, { maxTimeMS: DB_TIME_LIMIT_MS }).toArray(),
    db.collection("taxonomy_edges").find(edgesFilter, { maxTimeMS: DB_TIME_LIMIT_MS }).toArray(),
    db.collection("taxonomy_edges").find(lateralFilter, { maxTimeMS: DB_TIME_LIMIT_MS }).toArray(),
  ]);

  const sortedNodes = [...nodes].sort((a, b) => a.label.localeCompare(b.label));
  const nodeMap = new Map();
  for (const n of sortedNodes) {
    nodeMap.set(n._id, { ...n, children: [], lateralCount: 0 });
  }

  for (const le of lateralEdges) {
    if (nodeMap.has(le.sourceID)) nodeMap.get(le.sourceID).lateralCount += 1;
    if (nodeMap.has(le.targetID)) nodeMap.get(le.targetID).lateralCount += 1;
  }

  const childSet = new Set();
  for (const e of parentEdges) {
    childSet.add(e.targetID);
    const parent = nodeMap.get(e.sourceID);
    const child = nodeMap.get(e.targetID);
    if (parent && child) parent.children.push(child);
  }
  for (const node of nodeMap.values()) {
    node.children.sort((a, b) => a.label.localeCompare(b.label));
  }

  const roots = sortedNodes.filter((n) => !childSet.has(n._id)).map((n) => nodeMap.get(n._id));

  // Compute depth map and pre-order hierarchy list from roots (siblings sorted by label)
  const depthMap = new Map();
  const orderedConcepts = [];
  const visited = new Set();
  const rawById = new Map(sortedNodes.map((n) => [n._id, n]));

  const visit = (node, depth) => {
    if (visited.has(node._id)) return;
    visited.add(node._id);
    depthMap.set(node._id, depth);
    node.depth = depth;
    const raw = rawById.get(node._id);
    if (raw) {
      orderedConcepts.push({
        ...raw,
        depth,
        lateralCount: node.lateralCount ?? 0,
      });
    }
    for (const c of node.children) {
      visit(c, depth + 1);
    }
  };

  for (const r of roots) {
    visit(r, 0);
  }
  for (const n of sortedNodes) {
    if (!visited.has(n._id)) {
      orderedConcepts.push({
        ...n,
        depth: depthMap.get(n._id) ?? 0,
        lateralCount: nodeMap.get(n._id)?.lateralCount ?? 0,
      });
    }
  }

  const explain = await explainFind(db, "taxonomy_nodes", nodesFilter, {
    maxTimeMS: DB_TIME_LIMIT_MS,
  });
  const elapsedMs = Number((performance.now() - started).toFixed(2));
  return {
    taxonomyVersion,
    roots,
    concepts: orderedConcepts,
    lateralEdges,
    truncated: nodes.length > MAX_ONTOLOGY_NODES,
    inspector: sanitizeInspector({
      operation: "getTaxonomyTree",
      queries: [
        { collection: "taxonomy_nodes", filter: nodesFilter },
        { collection: "taxonomy_edges", filter: edgesFilter },
        { collection: "taxonomy_edges", filter: lateralFilter },
      ],
      limits: { maxNodes: MAX_ONTOLOGY_NODES, dbTimeLimitMs: DB_TIME_LIMIT_MS },
      elapsedMs,
      executionTimeMillis: explain?.executionTimeMillis ?? null,
      explain,
    }),
  };
}

export async function expandConcept(
  db,
  conceptId,
  { direction = "descendants", hops = MAX_HIERARCHY_DEPTH, includeLateral = false, taxonomyVersion },
) {
  const started = performance.now();
  const clampedHops = clampHops(hops, MAX_HIERARCHY_DEPTH);
  const normalizedDirection = direction === "ancestors" ? "ancestors" : "descendants";

  const rootNode = await db
    .collection("taxonomy_nodes")
    .findOne({ _id: conceptId, taxonomyVersion }, { maxTimeMS: DB_TIME_LIMIT_MS });
  if (!rootNode) {
    return null;
  }

  let hierarchyEdges = [];
  let executedPipeline = null;

  if (clampedHops > 0) {
    const isDesc = normalizedDirection === "descendants";
    executedPipeline = [
      { $match: { _id: conceptId, taxonomyVersion } },
      {
        $graphLookup: {
          from: "taxonomy_edges",
          startWith: "$_id",
          connectFromField: isDesc ? "targetID" : "sourceID",
          connectToField: isDesc ? "sourceID" : "targetID",
          restrictSearchWithMatch: {
            relationshipType: "parent-child",
            taxonomyVersion,
          },
          maxDepth: clampedHops - 1,
          depthField: "traversalDepth",
          as: "traversedEdges",
        },
      },
    ];

    const aggResult = await db
      .collection("taxonomy_nodes")
      .aggregate(executedPipeline, { maxTimeMS: DB_TIME_LIMIT_MS })
      .toArray();
    hierarchyEdges = aggResult[0]?.traversedEdges || [];
  }

  const hierarchyNodeIds = new Set([conceptId]);
  for (const e of hierarchyEdges) {
    hierarchyNodeIds.add(e.sourceID);
    hierarchyNodeIds.add(e.targetID);
  }

  let lateralEdges = [];
  const lateralNodeIds = new Set();
  if (includeLateral) {
    const scopeIds = [...hierarchyNodeIds];
    lateralEdges = await db
      .collection("taxonomy_edges")
      .find(
        {
          taxonomyVersion,
          relationshipType: "related-to",
          $or: [{ sourceID: { $in: scopeIds } }, { targetID: { $in: scopeIds } }],
        },
        { maxTimeMS: DB_TIME_LIMIT_MS },
      )
      .sort({ _id: 1 })
      .toArray();

    for (const le of lateralEdges) {
      lateralNodeIds.add(le.sourceID);
      lateralNodeIds.add(le.targetID);
    }
  }

  const combinedIds = [...new Set([...hierarchyNodeIds, ...lateralNodeIds])];
  const truncated = combinedIds.length > MAX_ONTOLOGY_NODES;
  const boundedIds = combinedIds.slice(0, MAX_ONTOLOGY_NODES);
  const boundedSet = new Set(boundedIds);

  const fetchedNodes = await db
    .collection("taxonomy_nodes")
    .find({ _id: { $in: boundedIds }, taxonomyVersion }, { maxTimeMS: DB_TIME_LIMIT_MS })
    .sort({ label: 1 })
    .toArray();

  const labelMap = new Map(fetchedNodes.map((n) => [n._id, n.label]));

  let orderedPaths = {};
  if (normalizedDirection === "descendants") {
    const pathsMap = buildDescendantPaths(conceptId, hierarchyEdges, labelMap);
    for (const [id, pathIds] of pathsMap.entries()) {
      orderedPaths[id] = pathIds.map((pid) => ({
        id: pid,
        label: labelMap.get(pid) || pid,
      }));
    }
  } else {
    const chainIds = buildAncestorChain(conceptId, hierarchyEdges);
    orderedPaths[conceptId] = [...chainIds, conceptId].map((pid) => ({
      id: pid,
      label: labelMap.get(pid) || pid,
    }));
  }

  const explain = executedPipeline
    ? await explainAggregate(db, "taxonomy_nodes", executedPipeline, {
        maxTimeMS: DB_TIME_LIMIT_MS,
      })
    : await explainFind(
        db,
        "taxonomy_nodes",
        { _id: conceptId, taxonomyVersion },
        { limit: 1, maxTimeMS: DB_TIME_LIMIT_MS },
      );

  const elapsedMs = Number((performance.now() - started).toFixed(2));

  return {
    concept: rootNode,
    direction: normalizedDirection,
    hops: clampedHops,
    includeLateral: Boolean(includeLateral),
    hierarchyConceptIds: [...hierarchyNodeIds].filter((id) => boundedSet.has(id)).sort(),
    nodes: fetchedNodes,
    hierarchyEdges: hierarchyEdges
      .filter((e) => boundedSet.has(e.sourceID) && boundedSet.has(e.targetID))
      .sort((a, b) => a._id.localeCompare(b._id)),
    lateralEdges: lateralEdges
      .filter((e) => boundedSet.has(e.sourceID) && boundedSet.has(e.targetID))
      .sort((a, b) => a._id.localeCompare(b._id)),
    paths: orderedPaths,
    truncated,
    inspector: sanitizeInspector({
      operation: "expandConcept",
      direction: normalizedDirection,
      hops: clampedHops,
      skippedTraversalBecauseZeroHops: clampedHops === 0,
      pipeline: executedPipeline,
      lateralQuery: includeLateral
        ? {
            collection: "taxonomy_edges",
            filter: {
              taxonomyVersion,
              relationshipType: "related-to",
              endpointsIn: [...hierarchyNodeIds].sort(),
            },
          }
        : null,
      consultedConceptIds: [...hierarchyNodeIds].sort(),
      edgeFilter: { relationshipType: "parent-child", taxonomyVersion },
      limits: { maxHops: MAX_HIERARCHY_DEPTH, maxNodes: MAX_ONTOLOGY_NODES, dbTimeLimitMs: DB_TIME_LIMIT_MS },
      truncated,
      elapsedMs,
      executionTimeMillis: explain?.executionTimeMillis ?? null,
      explain,
    }),
  };
}

export async function getConceptDetail(db, conceptId, taxonomyVersion) {
  const started = performance.now();
  const concept = await db
    .collection("taxonomy_nodes")
    .findOne({ _id: conceptId, taxonomyVersion }, { maxTimeMS: DB_TIME_LIMIT_MS });
  if (!concept) return null;

  const ancestorPipeline = [
    { $match: { _id: conceptId, taxonomyVersion } },
    {
      $graphLookup: {
        from: "taxonomy_edges",
        startWith: "$_id",
        connectFromField: "sourceID",
        connectToField: "targetID",
        restrictSearchWithMatch: { relationshipType: "parent-child", taxonomyVersion },
        maxDepth: MAX_HIERARCHY_DEPTH - 1,
        depthField: "traversalDepth",
        as: "ancestorEdges",
      },
    },
  ];

  const [ancestorAgg, directChildEdges, lateralEdges, directSkuCount] = await Promise.all([
    db.collection("taxonomy_nodes").aggregate(ancestorPipeline, { maxTimeMS: DB_TIME_LIMIT_MS }).toArray(),
    db
      .collection("taxonomy_edges")
      .find({ taxonomyVersion, relationshipType: "parent-child", sourceID: conceptId }, { maxTimeMS: DB_TIME_LIMIT_MS })
      .toArray(),
    db
      .collection("taxonomy_edges")
      .find(
        {
          taxonomyVersion,
          relationshipType: "related-to",
          $or: [{ sourceID: conceptId }, { targetID: conceptId }],
        },
        { maxTimeMS: DB_TIME_LIMIT_MS },
      )
      .sort({ _id: 1 })
      .toArray(),
    db.collection("merchant_skus").countDocuments({ taxonomyVersion, conceptIds: conceptId }),
  ]);

  const ancestorEdges = ancestorAgg[0]?.ancestorEdges || [];
  const ancestorIds = buildAncestorChain(conceptId, ancestorEdges);
  const childIds = directChildEdges.map((e) => e.targetID);
  const lateralNeighborIds = lateralEdges.map((e) =>
    e.sourceID === conceptId ? e.targetID : e.sourceID,
  );

  const lookupIds = [...new Set([...ancestorIds, ...childIds, ...lateralNeighborIds])];
  const relatedNodes = lookupIds.length
    ? await db
        .collection("taxonomy_nodes")
        .find({ _id: { $in: lookupIds }, taxonomyVersion }, { maxTimeMS: DB_TIME_LIMIT_MS })
        .toArray()
    : [];
  const nodeMap = new Map(relatedNodes.map((n) => [n._id, n]));

  const ancestors = ancestorIds.map((id) => nodeMap.get(id) || { _id: id, label: id });
  const children = childIds
    .map((id) => nodeMap.get(id) || { _id: id, label: id })
    .sort((a, b) => a.label.localeCompare(b.label));
  const lateralRelationships = lateralEdges
    .map((e) => {
      const neighborId = e.sourceID === conceptId ? e.targetID : e.sourceID;
      return {
        edgeId: e._id,
        relationshipType: e.relationshipType,
        neighbor: nodeMap.get(neighborId) || { _id: neighborId, label: neighborId },
      };
    })
    .sort((a, b) => a.neighbor.label.localeCompare(b.neighbor.label));

  // Subtree SKU count via descendant expansion
  const descExpansion = await expandConcept(db, conceptId, {
    direction: "descendants",
    hops: MAX_HIERARCHY_DEPTH,
    includeLateral: false,
    taxonomyVersion,
  });
  const [subtreeSkuCount, explain] = await Promise.all([
    db.collection("merchant_skus").countDocuments({
      taxonomyVersion,
      conceptIds: { $in: descExpansion.hierarchyConceptIds },
    }),
    explainAggregate(db, "taxonomy_nodes", ancestorPipeline, {
      maxTimeMS: DB_TIME_LIMIT_MS,
    }),
  ]);

  const elapsedMs = Number((performance.now() - started).toFixed(2));

  return {
    concept,
    ancestors,
    breadcrumb: [...ancestors, concept],
    children,
    lateralRelationships,
    counts: {
      directSkus: directSkuCount,
      subtreeSkus: subtreeSkuCount,
      descendantConcepts: descExpansion.hierarchyConceptIds.length - 1,
    },
    inspector: sanitizeInspector({
      operation: "getConceptDetail",
      ancestorPipeline,
      directChildrenFilter: { taxonomyVersion, relationshipType: "parent-child", sourceID: conceptId },
      lateralFilter: {
        taxonomyVersion,
        relationshipType: "related-to",
        $or: [{ sourceID: conceptId }, { targetID: conceptId }],
      },
      consultedConceptIds: [conceptId, ...ancestorIds, ...childIds],
      lateralNeighborIds,
      elapsedMs,
      executionTimeMillis: explain?.executionTimeMillis ?? null,
      explain,
    }),
  };
}

export async function resolveBreadcrumbsForConceptIds(db, conceptIds, taxonomyVersion) {
  if (!conceptIds || conceptIds.length === 0) return {};
  const allParentEdges = await db
    .collection("taxonomy_edges")
    .find({ taxonomyVersion, relationshipType: "parent-child" }, { maxTimeMS: DB_TIME_LIMIT_MS })
    .toArray();
  const allNodes = await db
    .collection("taxonomy_nodes")
    .find({ taxonomyVersion }, { projection: { _id: 1, label: 1 }, maxTimeMS: DB_TIME_LIMIT_MS })
    .toArray();
  const labelMap = new Map(allNodes.map((n) => [n._id, n.label]));

  const out = {};
  for (const cid of conceptIds) {
    const chain = [...buildAncestorChain(cid, allParentEdges), cid];
    out[cid] = chain.map((id) => ({ id, label: labelMap.get(id) || id }));
  }
  return out;
}

export function slugifyConceptId(label) {
  return String(label || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export async function createConceptNode(
  db,
  { conceptId, label, parentId = null, description = "", synonyms = [], taxonomyVersion, session = null },
) {
  const sessionOpt = session ? { session } : {};
  const cleanLabel = String(label || "").trim();
  if (!cleanLabel) {
    const err = new Error("Concept label is required.");
    err.status = 400;
    throw err;
  }

  const cleanId = slugifyConceptId(conceptId || cleanLabel);
  if (!cleanId) {
    const err = new Error("Concept ID must contain alphanumeric characters.");
    err.status = 400;
    throw err;
  }

  const existingNode = await db
    .collection("taxonomy_nodes")
    .findOne({ _id: cleanId, taxonomyVersion }, sessionOpt);

  if (existingNode) {
    const err = new Error(`Concept '${cleanId}' already exists in taxonomy.`);
    err.status = 409;
    throw err;
  }

  let edgeDoc = null;
  if (parentId) {
    const parentNode = await db
      .collection("taxonomy_nodes")
      .findOne({ _id: parentId, taxonomyVersion }, sessionOpt);
    if (!parentNode) {
      const err = new Error(`Parent concept '${parentId}' not found.`);
      err.status = 404;
      throw err;
    }

    const parentEdges = await db
      .collection("taxonomy_edges")
      .find({ taxonomyVersion, relationshipType: "parent-child" }, sessionOpt)
      .toArray();
    const parentDepth = buildAncestorChain(parentId, parentEdges).length;
    if (parentDepth + 1 > MAX_HIERARCHY_DEPTH) {
      const err = new Error(
        `Adding child under '${parentId}' would exceed max hierarchy depth of ${MAX_HIERARCHY_DEPTH} edges.`,
      );
      err.status = 400;
      throw err;
    }

    edgeDoc = {
      _id: `edge:parent:${parentId}:${cleanId}`,
      sourceID: parentId,
      targetID: cleanId,
      relationshipType: "parent-child",
      taxonomyVersion,
    };
  }

  const cleanSynonyms = Array.isArray(synonyms)
    ? [...new Set(synonyms.map((s) => String(s).trim()).filter(Boolean))]
    : [];

  const nodeDoc = {
    _id: cleanId,
    label: cleanLabel,
    synonyms: cleanSynonyms,
    description: String(description || "").trim() || `${cleanLabel} concept.`,
    taxonomyVersion,
  };

  await db.collection("taxonomy_nodes").insertOne(nodeDoc, sessionOpt);
  if (edgeDoc) {
    await db.collection("taxonomy_edges").insertOne(edgeDoc, sessionOpt);
  }

  return { node: nodeDoc, edge: edgeDoc };
}
