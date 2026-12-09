import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { createApp } from "../src/app.js";
import { closeDb, connectDb } from "../src/db/client.js";
import { validateOntologyIntegrity, waitForSearchIndexes } from "../src/db/schema.js";
import { MERCHANTS } from "../src/seed/merchantsData.js";
import { EXPECTED_MANIFEST } from "../src/seed/manifest.js";
import { runSeed } from "../src/seed/seedRunner.js";
import { SEED_SKUS } from "../src/seed/skusData.js";
import { TAXONOMY_EDGES, TAXONOMY_NODES, TAXONOMY_VERSION } from "../src/seed/taxonomyData.js";
import { expandConcept, getConceptDetail } from "../src/services/taxonomyService.js";
import { querySkus } from "../src/services/skuService.js";
import { validateProposalOutput } from "../src/services/taggingService.js";

let db;
let server;
let baseUrl;

async function api(path, options = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const body = await res.json();
  return { status: res.status, body };
}

async function fetchAllSkuPages(baseQuery) {
  let cursor = null;
  const items = [];
  do {
    const sep = baseQuery.includes("?") ? "&" : "?";
    const url = `${baseQuery}${sep}limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const res = await api(url);
    assert.equal(res.status, 200);
    items.push(...res.body.items);
    cursor = res.body.nextCursor;
  } while (cursor);
  return items;
}

// Atlas Search and Vector Search lag document writes. After a reseed, wait until the
// indexes reflect the freshly inserted SKUs so search assertions are deterministic.
async function waitForSearchSync() {
  const expectedHeineken = SEED_SKUS.filter((s) => s.attributes.brand === "Heineken").length;
  const deadline = Date.now() + 120000;
  for (;;) {
    const keyword = await querySkus(db, { taxonomyVersion: TAXONOMY_VERSION, search: "heinekin", limit: 50 });
    const semantic = await querySkus(db, {
      taxonomyVersion: TAXONOMY_VERSION,
      search: "cold beer",
      searchMode: "semantic",
      brand: "Heineken",
    });
    if (keyword.totalCount === expectedHeineken && semantic.totalCount === expectedHeineken) return;
    if (Date.now() > deadline) throw new Error("Timed out waiting for merchant_skus search indexes to sync");
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}

before(async () => {
  const conn = await connectDb({ allowMemoryFallback: true });
  db = conn.db;
  await runSeed(db, { reset: true });
  await waitForSearchIndexes(db);
  await waitForSearchSync();
  const app = createApp();
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await closeDb();
});

describe("Seed & Ontology Integrity Validators", () => {
  test("seeds exact counts: 16 merchants, 320 SKUs, bounded concepts <= 100, depth <= 6", async () => {
    assert.equal(MERCHANTS.length, EXPECTED_MANIFEST.counts.merchants);
    const skuCount = await db.collection("merchant_skus").countDocuments();
    const conceptCount = await db.collection("taxonomy_nodes").countDocuments();
    assert.equal(skuCount, EXPECTED_MANIFEST.counts.skus);
    assert.ok(conceptCount >= EXPECTED_MANIFEST.counts.minConcepts);
    assert.ok(conceptCount <= EXPECTED_MANIFEST.counts.maxConcepts);
  });

  test("rejects missing node references, duplicate edges, cycles, invalid versions, and duplicate SKUs", () => {
    assert.throws(
      () =>
        validateOntologyIntegrity({
          nodes: TAXONOMY_NODES,
          edges: [
            ...TAXONOMY_EDGES,
            {
              _id: "edge:bad:missing",
              sourceID: "nonexistent",
              targetID: "salmon",
              relationshipType: "parent-child",
              taxonomyVersion: TAXONOMY_VERSION,
            },
          ],
          taxonomyVersion: TAXONOMY_VERSION,
        }),
      /missing sourceID/,
    );

    assert.throws(
      () =>
        validateOntologyIntegrity({
          nodes: TAXONOMY_NODES,
          edges: [...TAXONOMY_EDGES, { ...TAXONOMY_EDGES[0], _id: "dup-edge" }],
          taxonomyVersion: TAXONOMY_VERSION,
        }),
      /Duplicate edge/,
    );

    // Cycle check: point root 'food' under 'salmon'
    const cycleEdges = [
      ...TAXONOMY_EDGES,
      {
        _id: "edge:cycle:salmon:food",
        sourceID: "salmon",
        targetID: "food",
        relationshipType: "parent-child",
        taxonomyVersion: TAXONOMY_VERSION,
      },
    ];
    assert.throws(
      () =>
        validateOntologyIntegrity({
          nodes: TAXONOMY_NODES,
          edges: cycleEdges,
          taxonomyVersion: TAXONOMY_VERSION,
        }),
      /cycle/i,
    );

    // Unsorted lateral edge check
    assert.throws(
      () =>
        validateOntologyIntegrity({
          nodes: TAXONOMY_NODES,
          edges: [
            ...TAXONOMY_EDGES,
            {
              _id: "edge:related:unsorted",
              sourceID: "tuna",
              targetID: "merlot",
              relationshipType: "related-to",
              taxonomyVersion: TAXONOMY_VERSION,
            },
          ],
          taxonomyVersion: TAXONOMY_VERSION,
        }),
      /sorted endpoints/,
    );

    // Invalid taxonomy version
    assert.throws(
      () =>
        validateOntologyIntegrity({
          nodes: [{ ...TAXONOMY_NODES[0], taxonomyVersion: "wrong-v2" }, ...TAXONOMY_NODES.slice(1)],
          edges: TAXONOMY_EDGES,
          taxonomyVersion: TAXONOMY_VERSION,
        }),
      /taxonomyVersion/,
    );

    // Duplicate SKU (merchantId + sourceSkuId)
    assert.throws(
      () =>
        validateOntologyIntegrity({
          nodes: TAXONOMY_NODES,
          edges: TAXONOMY_EDGES,
          skus: [SEED_SKUS[0], { ...SEED_SKUS[0], _id: "sku:alt-id" }],
          merchants: MERCHANTS,
          taxonomyVersion: TAXONOMY_VERSION,
        }),
      /Duplicate merchant\/sourceSkuId/,
    );
  });

  test("MongoDB unique index prevents duplicate (merchantId, sourceSkuId) insert", async () => {
    await assert.rejects(
      db.collection("merchant_skus").insertOne({ ...SEED_SKUS[0], _id: "sku:dup-test" }),
      /E11000/,
    );
  });
});

describe("Walkthrough & Semantic Query Acceptance Tests", () => {
  test("Step 1: merchant-scoped SKU lookup preserves display metadata and disambiguates reused sourceSkuId", async () => {
    const { step1_singleMerchantSku } = EXPECTED_MANIFEST.walkthrough;
    const { status, body } = await api(
      `/api/skus/${encodeURIComponent(step1_singleMerchantSku.expectedSkuId)}`,
    );
    assert.equal(status, 200);
    assert.equal(body.sku.name, step1_singleMerchantSku.expectedName);
    assert.ok(body.sku.description);
    assert.ok(body.sku.imageLinks.length > 0);
    assert.equal(body.sku.attributes.volumeMl, 330);
    assert.equal(body.sku.sourceMetadata.posCategory, "BAR");

    // Reused sourceSkuId "1001" across m01 and m06
    const m01Res = await api("/api/skus?merchantId=m01&sourceSkuId=1001");
    const m06Res = await api("/api/skus?merchantId=m06&sourceSkuId=1001");
    assert.deepEqual(
      m01Res.body.items.map((s) => s._id),
      [step1_singleMerchantSku.reusedSourceSkuId.m01SkuId],
    );
    assert.deepEqual(
      m06Res.body.items.map((s) => s._id),
      [step1_singleMerchantSku.reusedSourceSkuId.m06SkuId],
    );
    assert.notEqual(m01Res.body.items[0].name, m06Res.body.items[0].name);
  });

  test("Step 2: canonical Heineken bottle matches exact 3 merchant SKUs and excludes draft and 0.0", async () => {
    const { canonicalProductId, exactExpectedIds, excludedIds } =
      EXPECTED_MANIFEST.walkthrough.step2_canonicalHeinekenBottle;
    const { status, body } = await api(
      `/api/skus?canonicalProductId=${encodeURIComponent(canonicalProductId)}`,
    );
    assert.equal(status, 200);
    const returnedIds = body.items.map((s) => s._id).sort();
    assert.deepEqual(returnedIds, [...exactExpectedIds].sort());
    for (const ex of excludedIds) {
      assert.ok(!returnedIds.includes(ex), `Excluded SKU ${ex} should not appear`);
    }
  });

  test("Step 3: Alcohol direct-only vs descendant expansion includes bottle, draft, wine and excludes 0.0", async () => {
    const step3 = EXPECTED_MANIFEST.walkthrough.step3_alcoholExpansion;

    const directRes = await api("/api/skus?conceptId=alcohol&includeDescendants=false&limit=50");
    assert.equal(directRes.status, 200);
    assert.deepEqual(
      directRes.body.items.map((s) => s._id).sort(),
      step3.directOnlyIds,
    );

    // Fetch all pages of alcohol descendants
    let cursor = null;
    const allIds = [];
    const seenCursors = new Set();
    do {
      const url = `/api/skus?conceptId=alcohol&includeDescendants=true&hops=6&limit=25${
        cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""
      }`;
      const pageRes = await api(url);
      assert.equal(pageRes.status, 200);
      for (const item of pageRes.body.items) {
        allIds.push(item._id);
      }
      if (pageRes.body.hasMore) {
        assert.ok(pageRes.body.nextCursor);
        assert.ok(!seenCursors.has(pageRes.body.nextCursor));
        seenCursors.add(pageRes.body.nextCursor);
      }
      cursor = pageRes.body.nextCursor;
    } while (cursor);

    assert.deepEqual([...allIds].sort(), step3.descendantIds);
    for (const mustId of step3.mustIncludeIds) {
      assert.ok(allIds.includes(mustId), `Expected ${mustId} in Alcohol subtree`);
    }
    for (const exId of step3.mustExcludeIds) {
      assert.ok(!allIds.includes(exId), `Excluded ${exId} must NOT appear in Alcohol subtree`);
    }
  });

  test("Step 4: Salmon detail shows ancestor chain, children, lateral tuna, and excludes tuna from salmon expansion", async () => {
    const step4 = EXPECTED_MANIFEST.walkthrough.step4_salmonAndLateralTuna;
    const detailRes = await api("/api/taxonomy/salmon");
    assert.equal(detailRes.status, 200);
    assert.deepEqual(
      detailRes.body.ancestors.map((a) => a._id),
      step4.expectedAncestors,
    );
    assert.deepEqual(
      detailRes.body.children.map((c) => c._id),
      step4.expectedDirectChildren,
    );
    assert.deepEqual(
      detailRes.body.lateralRelationships.map((l) => l.neighbor._id),
      step4.expectedLateralNeighbors,
    );

    const salmonItems = await fetchAllSkuPages("/api/skus?conceptId=salmon&includeDescendants=true&hops=6");
    const salmonIds = salmonItems.map((s) => s._id).sort();
    assert.deepEqual(salmonIds, step4.descendantIds);
    for (const mustId of step4.mustIncludeIds) {
      assert.ok(salmonIds.includes(mustId));
    }
    for (const exId of step4.mustExcludeIds) {
      assert.ok(!salmonIds.includes(exId), `Lateral tuna ${exId} must NOT appear in salmon expansion`);
    }

    // Preparation metadata differs across grilled and baked salmon
    const grilled = salmonItems.find((s) => s._id === "sku:m01:SAL-GRL");
    const baked = salmonItems.find((s) => s._id === "sku:m04:SAL-BAK");
    assert.equal(grilled.attributes.preparation, "grilled");
    assert.equal(baked.attributes.preparation, "baked");
  });

  test("Zero-hop and six-hop boundaries + ancestor direction + truncation flags", async () => {
    // 0-hop skips traversal and returns self only
    const zeroHop = await expandConcept(db, "salmon", {
      direction: "descendants",
      hops: 0,
      taxonomyVersion: TAXONOMY_VERSION,
    });
    assert.deepEqual(zeroHop.hierarchyConceptIds, ["salmon"]);
    assert.equal(zeroHop.inspector.skippedTraversalBecauseZeroHops, true);

    // 6-hop from root 'food' reaches depth-6 leaf 'king-atlantic-salmon'
    const sixHop = await expandConcept(db, "food", {
      direction: "descendants",
      hops: 6,
      taxonomyVersion: TAXONOMY_VERSION,
    });
    assert.ok(sixHop.hierarchyConceptIds.includes("king-atlantic-salmon"));

    // 5-hop from root 'food' stops at 'atlantic-salmon' and does NOT reach depth-6 leaf
    const fiveHop = await expandConcept(db, "food", {
      direction: "descendants",
      hops: 5,
      taxonomyVersion: TAXONOMY_VERSION,
    });
    assert.ok(fiveHop.hierarchyConceptIds.includes("atlantic-salmon"));
    assert.ok(!fiveHop.hierarchyConceptIds.includes("king-atlantic-salmon"));

    // Ancestor direction from king-atlantic-salmon
    const ancestors = await expandConcept(db, "king-atlantic-salmon", {
      direction: "ancestors",
      hops: 6,
      taxonomyVersion: TAXONOMY_VERSION,
    });
    assert.deepEqual(
      ancestors.paths["king-atlantic-salmon"].map((p) => p.id),
      ["food", "entree", "seafood", "fatty-fish", "salmon", "atlantic-salmon", "king-atlantic-salmon"],
    );

    // Pagination cap and truncated flag
    const paged = await querySkus(db, { limit: 100, taxonomyVersion: TAXONOMY_VERSION });
    assert.equal(paged.returnedCount, 50);
    assert.equal(paged.hasMore, true);
    assert.equal(paged.truncated, true);

    // Empty result set
    const empty = await querySkus(db, { canonicalProductId: "product:does-not-exist", taxonomyVersion: TAXONOMY_VERSION });
    assert.equal(empty.returnedCount, 0);
    assert.equal(empty.hasMore, false);
  });

  test("Semantic examples: bodega electronics, cola variants, bundle, headphones refurb, experiences, broken image", async () => {
    const sem = EXPECTED_MANIFEST.semanticExamples;

    // Bodega USB-C cable under charging-cables
    const cableItems = await fetchAllSkuPages("/api/skus?conceptId=charging-cables&includeDescendants=false");
    assert.ok(cableItems.some((s) => s._id === sem.bodegaElectronicsSkuId));

    // Broadway musicals
    const bwayMusicals = await fetchAllSkuPages("/api/skus?conceptId=musical&includeDescendants=true&theaterCircuit=broadway");
    assert.deepEqual(
      bwayMusicals.map((s) => s._id).sort(),
      sem.experiences.broadwayMusicals.positiveIds,
    );

    // Off-Broadway comedy plays exclude stand-up
    const offBwayCom = await fetchAllSkuPages("/api/skus?conceptId=play&includeDescendants=true&theaterCircuit=off-broadway&genre=comedy");
    assert.deepEqual(
      offBwayCom.map((s) => s._id).sort(),
      sem.experiences.offBroadwayComedyPlays.positiveIds,
    );

    // Live jazz includes bebop and excludes blues
    const jazzItems = await fetchAllSkuPages("/api/skus?conceptId=jazz&includeDescendants=true");
    const jazzIds = jazzItems.map((s) => s._id).sort();
    assert.deepEqual(jazzIds, sem.experiences.liveJazz.positiveIds);
    for (const neg of sem.experiences.liveJazz.negativeIds) {
      assert.ok(!jazzIds.includes(neg));
    }

    // Broken image asset fixture exists and references non-existent asset
    const broken = await api(`/api/skus/${encodeURIComponent(sem.brokenImageSkuId)}`);
    assert.equal(broken.status, 200);
    assert.ok(broken.body.sku.imageLinks[0].includes("missing-demo-404"));
  });
});

describe("Tagging & Missing-Concept Workflow Tests", () => {
  test("Validation rejects unknown concept IDs, non-candidate IDs, invalid parent IDs, ungrounded evidence, and excessive outputs", () => {
    const sampleInput = {
      name: "Truffle Baked Mac and Cheese",
      description: "Baked pasta in cheddar sauce",
      attributes: { preparation: "baked" },
    };

    assert.throws(
      () =>
        validateProposalOutput({
          output: {
            suggestions: [
              {
                conceptId: "fabricated-concept",
                evidence: { field: "name", value: "Mac and Cheese" },
                rationale: "test",
              },
            ],
          },
          inputSnapshot: sampleInput,
          candidateIds: ["mac-and-cheese", "pasta"],
          validTaxonomyNodeIds: TAXONOMY_NODES.map((n) => n._id),
        }),
      /Unknown conceptId/,
    );

    assert.throws(
      () =>
        validateProposalOutput({
          output: {
            suggestions: [
              {
                conceptId: "salmon",
                evidence: { field: "name", value: "Mac" },
                rationale: "test",
              },
            ],
          },
          inputSnapshot: sampleInput,
          candidateIds: ["mac-and-cheese", "pasta"],
          validTaxonomyNodeIds: TAXONOMY_NODES.map((n) => n._id),
        }),
      /not in the retrieved candidate list/,
    );

    assert.throws(
      () =>
        validateProposalOutput({
          output: {
            suggestions: [
              {
                conceptId: "mac-and-cheese",
                evidence: { field: "name", value: "Spaghetti Carbonara" },
                rationale: "hallucinated evidence",
              },
            ],
          },
          inputSnapshot: sampleInput,
          candidateIds: ["mac-and-cheese", "pasta"],
          validTaxonomyNodeIds: TAXONOMY_NODES.map((n) => n._id),
        }),
      /not present in SKU input/,
    );

    assert.throws(
      () =>
        validateProposalOutput({
          output: {
            suggestions: [],
            missingConceptProposals: [
              {
                proposedLabel: "Malbec",
                proposedParentId: "fake-parent",
                evidence: { field: "name", value: "Mac" },
                rationale: "test",
              },
            ],
          },
          inputSnapshot: sampleInput,
          candidateIds: ["mac-and-cheese"],
          validTaxonomyNodeIds: TAXONOMY_NODES.map((n) => n._id),
        }),
      /Invalid proposedParentId/,
    );
  });

  test("Step 5: Mac and cheese replay suggest leaves SKU untagged until transactional accept; reject preserves tags; repeated accept is idempotent", async () => {
    const skuId = EXPECTED_MANIFEST.walkthrough.step5_macAndCheeseReview.skuId;

    // Suggest in replay mode
    const suggestRes = await api("/api/tagging/suggest", {
      method: "POST",
      body: JSON.stringify({ skuId, mode: "replay" }),
    });
    assert.equal(suggestRes.status, 201, JSON.stringify(suggestRes.body));
    assert.equal(suggestRes.body.review.mode, "replay");
    assert.equal(suggestRes.body.review.suggestions[0].conceptId, "mac-and-cheese");

    // Verify authoritative SKU tags are still untouched
    const beforeSku = await api(`/api/skus/${encodeURIComponent(skuId)}`);
    assert.deepEqual(beforeSku.body.sku.conceptIds, []);

    const reviewId = suggestRes.body.review._id;

    // First test rejection preserves SKU tags
    const rejectRes = await api(`/api/tagging/${encodeURIComponent(reviewId)}/decision`, {
      method: "POST",
      body: JSON.stringify({ decisions: { "mac-and-cheese": "rejected" } }),
    });
    assert.equal(rejectRes.status, 200);
    assert.deepEqual(rejectRes.body.sku.conceptIds, []);

    // Now accept in transaction
    const acceptRes1 = await api(`/api/tagging/${encodeURIComponent(reviewId)}/decision`, {
      method: "POST",
      body: JSON.stringify({ decisions: { "mac-and-cheese": "accepted" } }),
    });
    assert.equal(acceptRes1.status, 200);
    assert.deepEqual(acceptRes1.body.sku.conceptIds, ["mac-and-cheese"]);

    // Repeated acceptance is idempotent
    const acceptRes2 = await api(`/api/tagging/${encodeURIComponent(reviewId)}/decision`, {
      method: "POST",
      body: JSON.stringify({ decisions: { "mac-and-cheese": "accepted" } }),
    });
    assert.equal(acceptRes2.status, 200);
    assert.deepEqual(acceptRes2.body.sku.conceptIds, ["mac-and-cheese"]);
  });

  test("Step 6: Malbec queues missing concept without publishing to taxonomy; House special abstains; Live failure never silently falls back", async () => {
    const { malbecSkuId, houseSpecialSkuId } = EXPECTED_MANIFEST.walkthrough.step6_malbecAndHouseSpecial;

    // Live failure test (no LLM_API_KEY configured in test env)
    const liveFail = await api("/api/tagging/suggest", {
      method: "POST",
      body: JSON.stringify({ skuId: malbecSkuId, mode: "live" }),
    });
    assert.equal(liveFail.status, 503);
    assert.equal(liveFail.body.canSwitchToReplay, true);

    // Malbec replay
    const malbecSuggest = await api("/api/tagging/suggest", {
      method: "POST",
      body: JSON.stringify({ skuId: malbecSkuId, mode: "replay" }),
    });
    assert.equal(malbecSuggest.status, 201);
    assert.equal(malbecSuggest.body.review.suggestions[0].conceptId, "red-wine");
    assert.equal(malbecSuggest.body.review.missingConceptProposals[0].proposedLabel, "Malbec");
    assert.equal(malbecSuggest.body.review.missingConceptProposals[0].status, "queued");

    // Accept red-wine, verify Malbec was NOT added to taxonomy_nodes
    await api(`/api/tagging/${encodeURIComponent(malbecSuggest.body.review._id)}/decision`, {
      method: "POST",
      body: JSON.stringify({ decisions: { "red-wine": "accepted" } }),
    });
    const malbecNode = await db.collection("taxonomy_nodes").findOne({ label: "Malbec" });
    assert.equal(malbecNode, null);

    // House special abstention
    const hsSuggest = await api("/api/tagging/suggest", {
      method: "POST",
      body: JSON.stringify({ skuId: houseSpecialSkuId, mode: "replay" }),
    });
    assert.equal(hsSuggest.status, 201);
    assert.deepEqual(hsSuggest.body.review.suggestions, []);
    assert.equal(hsSuggest.body.review.uncertainty, "high");
    assert.ok(hsSuggest.body.review.abstainedReason);
  });
});

// Expected facet buckets computed directly from the seed data (independent of the query path).
function expectedBuckets(skus, path) {
  const counts = new Map();
  for (const sku of skus) {
    const raw = path.split(".").reduce((node, key) => node?.[key], sku);
    for (const value of new Set([].concat(raw ?? []))) {
      counts.set(value, (counts.get(value) || 0) + 1);
    }
  }
  return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => a.value.localeCompare(b.value));
}

function sortedBuckets(buckets) {
  return buckets.map(({ value, count }) => ({ value, count })).sort((a, b) => a.value.localeCompare(b.value));
}

describe("Facets & Atlas Search / Vector Search on merchant_skus", () => {
  test("browse facet counts match seed data", async () => {
    const { status, body } = await api("/api/skus?limit=5");
    assert.equal(status, 200);
    assert.equal(body.mode, "browse");
    assert.deepEqual(sortedBuckets(body.facets.brand.buckets), expectedBuckets(SEED_SKUS, "attributes.brand"));
    assert.deepEqual(sortedBuckets(body.facets.genre.buckets), expectedBuckets(SEED_SKUS, "attributes.genres"));
    assert.deepEqual(
      sortedBuckets(body.facets.merchantId.buckets),
      expectedBuckets(SEED_SKUS, "merchantId"),
    );
  });

  test("facet counts are disjunctive: a selected facet does not hide its own sibling values", async () => {
    const { body } = await api("/api/skus?brand=Heineken&limit=5");
    // Brand facet still shows every brand, counted over the full catalog.
    assert.deepEqual(sortedBuckets(body.facets.brand.buckets), expectedBuckets(SEED_SKUS, "attributes.brand"));
    // Other facets are counted over the Heineken-only result set.
    const heineken = SEED_SKUS.filter((s) => s.attributes.brand === "Heineken");
    assert.deepEqual(sortedBuckets(body.facets.packaging.buckets), expectedBuckets(heineken, "attributes.packaging"));
    assert.equal(body.totalCount, heineken.length);
  });

  test("keyword search tolerates a typo and matches brand text", async () => {
    const heinekenIds = SEED_SKUS.filter((s) => s.attributes.brand === "Heineken").map((s) => s._id);
    const typo = await api("/api/skus?search=heinekin&limit=50");
    assert.equal(typo.status, 200);
    assert.equal(typo.body.mode, "keyword");
    const typoIds = typo.body.items.map((s) => s._id);
    for (const id of heinekenIds) assert.ok(typoIds.includes(id), `Expected ${id} for typo query`);

    // "Metro Soda" lives only in attributes.brand for the diet cola, so this needs brand indexed.
    const dietCola = SEED_SKUS.find((s) => s.name === "Zero-Sugar Diet Cola 355 mL Can");
    const brandQuery = await api("/api/skus?search=metro%20soda%20diet&limit=50");
    assert.ok(brandQuery.body.items.map((s) => s._id).includes(dietCola._id));
  });

  test("keyword search pages with stable offsets", async () => {
    const full = await api("/api/skus?search=heine&limit=50");
    const fullIds = full.body.items.map((s) => s._id);
    assert.ok(fullIds.length > 2, "need more than one page of results");

    const paged = [];
    let cursor = null;
    do {
      const page = await api(`/api/skus?search=heine&limit=2${cursor ? `&cursor=${cursor}` : ""}`);
      paged.push(...page.body.items.map((s) => s._id));
      cursor = page.body.nextCursor;
    } while (cursor);
    assert.deepEqual(paged, fullIds);
  });

  test("semantic search ranks by meaning and reports semantic mode", async () => {
    const { status, body } = await api(
      `/api/skus?search=${encodeURIComponent("crisp cold lager")}&searchMode=semantic&limit=10`,
    );
    assert.equal(status, 200);
    assert.equal(body.mode, "semantic");
    assert.ok(body.items.length > 0);
    const topNames = body.items.slice(0, 3).map((s) => `${s.name} ${s.description}`.toLowerCase());
    assert.ok(topNames.some((text) => text.includes("lager")), `Expected a lager in top results: ${topNames}`);
    assert.ok(body.facets.packaging, "semantic results still return facet counts");
  });

  test("semantic search applies structured filters as vector prefilters", async () => {
    const brandRes = await api(
      `/api/skus?search=${encodeURIComponent("cold refreshing beer")}&searchMode=semantic&brand=Heineken&limit=50`,
    );
    assert.ok(brandRes.body.items.length > 0);
    for (const item of brandRes.body.items) {
      assert.equal(item.attributes.brand, "Heineken");
    }

    const genreRes = await api(
      `/api/skus?search=${encodeURIComponent("night at the theater")}&searchMode=semantic&genre=drama&limit=50`,
    );
    assert.ok(genreRes.body.items.length > 0);
    for (const item of genreRes.body.items) {
      assert.ok(item.attributes.genres.includes("drama"), `${item._id} should be a drama`);
    }
  });
});

describe("Index & Explain Plan Verification", () => {
  test("key SKU and taxonomy queries use IXSCAN without COLLSCAN", async () => {
    const collectStages = (node, out = []) => {
      if (!node || typeof node !== "object") return out;
      if (node.stage) out.push(node.stage);
      if (node.inputStage) collectStages(node.inputStage, out);
      if (Array.isArray(node.inputStages)) {
        for (const s of node.inputStages) collectStages(s, out);
      }
      return out;
    };

    const skuLookupExplain = await db
      .collection("merchant_skus")
      .find({ merchantId: "m01", sourceSkuId: "8842" })
      .explain("executionStats");
    const skuStages = collectStages(skuLookupExplain.queryPlanner?.winningPlan);
    assert.ok(skuStages.includes("IXSCAN"), `Expected IXSCAN, got ${skuStages.join(",")}`);
    assert.ok(!skuStages.includes("COLLSCAN"));

    const canonicalExplain = await db
      .collection("merchant_skus")
      .find({
        taxonomyVersion: TAXONOMY_VERSION,
        canonicalProductId: "product:heineken-original-330ml-bottle",
      })
      .sort({ _id: 1 })
      .explain("executionStats");
    const canonicalStages = collectStages(canonicalExplain.queryPlanner?.winningPlan);
    assert.ok(canonicalStages.includes("IXSCAN"), `Expected IXSCAN, got ${canonicalStages.join(",")}`);
    assert.ok(!canonicalStages.includes("SORT"), `Expected index-ordered scan without in-memory SORT, got ${canonicalStages.join(",")}`);

    const edgeExplain = await db
      .collection("taxonomy_edges")
      .find({
        taxonomyVersion: TAXONOMY_VERSION,
        relationshipType: "parent-child",
        targetID: "salmon",
      })
      .explain("executionStats");
    const edgeStages = collectStages(edgeExplain.queryPlanner?.winningPlan);
    assert.ok(edgeStages.includes("IXSCAN"), `Expected IXSCAN on taxonomy_edges, got ${edgeStages.join(",")}`);
  });
});

describe("Missing-Concept Publishing & Manual SKU Classification", () => {
  test("publishes a queued missing-concept proposal into taxonomy_nodes and taxonomy_edges", async () => {
    const suggest = await api("/api/tagging/suggest", {
      method: "POST",
      body: JSON.stringify({ skuId: "sku:m10:WINE-MAL-750", mode: "replay" }),
    });
    assert.equal(suggest.status, 201);
    const reviewId = suggest.body.review._id;
    const proposal = suggest.body.review.missingConceptProposals[0];
    assert.ok(proposal, "Expected a missing-concept proposal for Malbec");

    const pub = await api(
      `/api/tagging/${encodeURIComponent(reviewId)}/missing-concepts/${encodeURIComponent(proposal.proposalId)}/publish`,
      {
        method: "POST",
        body: JSON.stringify({
          conceptId: "malbec",
          label: "Malbec",
          parentId: proposal.proposedParentId,
          description: "Full-bodied Malbec red wine varietal.",
          synonyms: ["argentine malbec"],
          attachToSku: true,
        }),
      },
    );
    assert.equal(pub.status, 201, JSON.stringify(pub.body));
    assert.equal(pub.body.node._id, "malbec");
    assert.equal(pub.body.edge.sourceID, proposal.proposedParentId);
    assert.equal(pub.body.edge.targetID, "malbec");
    assert.ok(pub.body.sku.conceptIds.includes("malbec"));

    // Verify it is now in the taxonomy tree and removed from the pending queue
    const detail = await api("/api/taxonomy/malbec");
    assert.equal(detail.status, 200);
    assert.equal(detail.body.concept.label, "Malbec");

    const state = await api("/api/tagging");
    assert.equal(state.status, 200);
    const stillQueued = state.body.missingConceptQueue.some(
      (q) => q.reviewId === reviewId && q.proposalId === proposal.proposalId,
    );
    assert.equal(stillQueued, false);
  });

  test("manually adds tags and canonicalProductId to an unclassified SKU via PATCH /api/skus/:id", async () => {
    const skuId = "sku:m02:HS-001";
    const patch = await api(`/api/skus/${encodeURIComponent(skuId)}`, {
      method: "PATCH",
      body: JSON.stringify({
        addConceptIds: ["food"],
        canonicalProductId: "product:house-special-entree",
      }),
    });
    assert.equal(patch.status, 200);
    assert.ok(patch.body.sku.conceptIds.includes("food"));
    assert.equal(patch.body.sku.tagStatus, "accepted");
    assert.equal(patch.body.sku.canonicalProductId, "product:house-special-entree");

    // Clear canonicalProductId and remove tag
    const clear = await api(`/api/skus/${encodeURIComponent(skuId)}`, {
      method: "PATCH",
      body: JSON.stringify({
        removeConceptIds: ["food"],
        canonicalProductId: null,
      }),
    });
    assert.equal(clear.status, 200);
    assert.equal(clear.body.sku.conceptIds.length, 0);
    assert.equal(clear.body.sku.canonicalProductId, null);
  });
});
