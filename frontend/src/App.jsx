import React, { useCallback, useEffect, useState } from "react";
import { BookOpen, Database, GitBranch, Layers, Sparkles } from "lucide-react";
import { api } from "./api/client.js";
import { QueryInspectorDrawer, QueryInspectorProvider } from "./components/QueryInspector.jsx";
import { CatalogPage } from "./pages/CatalogPage.jsx";
import { DocumentModelPage } from "./pages/DocumentModelPage.jsx";
import { OntologyPage } from "./pages/OntologyPage.jsx";
import { TagReviewPage } from "./pages/TagReviewPage.jsx";

const DEFAULT_FILTERS = {
  merchantId: "",
  sourceSkuId: "",
  canonicalProductId: "",
  conceptId: "",
  includeDescendants: true,
  hops: 6,
  brand: "",
  packaging: "",
  theaterCircuit: "",
  genre: "",
  preparation: "",
  condition: "",
  search: "",
  searchMode: "keyword",
  limit: 25,
  cursor: "",
};

export default function App() {
  const [page, setPage] = useState("catalog");
  const [meta, setMeta] = useState(null);
  const [treeData, setTreeData] = useState(null);
  const [health, setHealth] = useState(null);
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [selectedConceptId, setSelectedConceptId] = useState("salmon");
  const [includeLateral, setIncludeLateral] = useState(true);
  const [selectedReviewSkuId, setSelectedReviewSkuId] = useState("sku:m05:MAC-01");
  const [activeWalkthrough, setActiveWalkthrough] = useState(null);

  const loadBootstrap = useCallback(async () => {
    const [m, t, h] = await Promise.all([
      api.getCatalogMeta(),
      api.getTaxonomyTree(),
      fetch("/api/health").then((r) => r.json()).catch(() => null),
    ]);
    setMeta(m);
    setTreeData(t);
    setHealth(h);
  }, []);

  useEffect(() => {
    loadBootstrap().catch(() => {});
  }, [loadBootstrap]);

  const concepts = treeData?.concepts || [];

  const runWalkthroughStep = (step) => {
    setActiveWalkthrough(step);
    if (step === 1) {
      setPage("catalog");
      setFilters({
        ...DEFAULT_FILTERS,
        merchantId: "m01",
        sourceSkuId: "8842",
      });
    } else if (step === 2) {
      setPage("catalog");
      setFilters({
        ...DEFAULT_FILTERS,
        canonicalProductId: "product:heineken-original-330ml-bottle",
      });
    } else if (step === 3) {
      setPage("catalog");
      setFilters({
        ...DEFAULT_FILTERS,
        conceptId: "alcohol",
        includeDescendants: true,
        hops: 6,
        limit: 50,
      });
    } else if (step === 4) {
      setPage("ontology");
      setSelectedConceptId("salmon");
      setIncludeLateral(true);
    } else if (step === 5) {
      setPage("tagging");
      setSelectedReviewSkuId("sku:m05:MAC-01");
    } else if (step === 6) {
      setPage("tagging");
      setSelectedReviewSkuId("sku:m10:WINE-MAL-750");
    } else if (step === "6b") {
      setPage("tagging");
      setSelectedReviewSkuId("sku:m02:HS-001");
    }
  };

  return (
    <QueryInspectorProvider>
      <div className="app-shell">
      <nav className="top-nav" aria-label="Primary navigation">
        <div className="nav-inner">
          <div
            className="nav-logo"
            role="button"
            tabIndex={0}
            onClick={() => {
              setPage("catalog");
              setActiveWalkthrough(null);
              setFilters(DEFAULT_FILTERS);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                setPage("catalog");
                setFilters(DEFAULT_FILTERS);
              }
            }}
          >
            <img src="/assets/mongodb-leaf.svg" alt="MongoDB" />
            <div>
              <div className="brand-title">
                <span>SKU Ontology</span>
              </div>
              <div className="brand-sub">MongoDB Ontology / Graph PoC</div>
            </div>
          </div>

          <div className="nav-pills" role="tablist" aria-label="Pages">
            <button
              type="button"
              role="tab"
              aria-selected={page === "catalog"}
              className={`nav-pill ${page === "catalog" ? "active" : ""}`}
              onClick={() => setPage("catalog")}
            >
              <Layers size={15} aria-hidden="true" />
              Catalog
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={page === "ontology"}
              className={`nav-pill ${page === "ontology" ? "active" : ""}`}
              onClick={() => setPage("ontology")}
            >
              <GitBranch size={15} aria-hidden="true" />
              Ontology
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={page === "tagging"}
              className={`nav-pill ${page === "tagging" ? "active" : ""}`}
              onClick={() => setPage("tagging")}
            >
              <Sparkles size={15} aria-hidden="true" />
              Tag Review
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={page === "model"}
              className={`nav-pill ${page === "model" ? "active" : ""}`}
              onClick={() => setPage("model")}
            >
              <Database size={15} aria-hidden="true" />
              Document Model
            </button>
          </div>

          <div className="header-meta">
            <span className="meta-chip accent">
              {meta ? `${meta.merchants.length} Merchants · ${meta.totalSkus} SKUs` : "Loading…"}
            </span>
            <span className="meta-chip">
              {treeData ? `${concepts.length} Concepts` : "Taxonomy"}
            </span>
            <span className="meta-chip">version: {meta?.taxonomyVersion || "demo-v1"}</span>
            <span className={`meta-chip ${health?.liveLlmConfigured ? "accent" : "amber"}`}>
              {health?.liveLlmConfigured ? "Live LLM: Ready" : "Replay Ready · Live Key Unset"}
            </span>
          </div>
        </div>
      </nav>

      <main className="main-container">
        <div className="walkthrough-bar" aria-label="6-step demo walkthrough presets">
          <span className="walkthrough-kicker">
            <BookOpen size={13} aria-hidden="true" />
            Walkthrough
          </span>
          <button
            type="button"
            className={`preset-btn ${activeWalkthrough === 1 ? "active" : ""}`}
            onClick={() => runWalkthroughStep(1)}
          >
            1 · Merchant SKU (m01:8842)
          </button>
          <button
            type="button"
            className={`preset-btn ${activeWalkthrough === 2 ? "active" : ""}`}
            onClick={() => runWalkthroughStep(2)}
          >
            2 · Canonical Heineken Bottle
          </button>
          <button
            type="button"
            className={`preset-btn ${activeWalkthrough === 3 ? "active" : ""}`}
            onClick={() => runWalkthroughStep(3)}
          >
            3 · Alcohol Expansion
          </button>
          <button
            type="button"
            className={`preset-btn ${activeWalkthrough === 4 ? "active" : ""}`}
            onClick={() => runWalkthroughStep(4)}
          >
            4 · Salmon &amp; Lateral Tuna
          </button>
          <button
            type="button"
            className={`preset-btn ${activeWalkthrough === 5 ? "active" : ""}`}
            onClick={() => runWalkthroughStep(5)}
          >
            5 · Mac &amp; Cheese Review
          </button>
          <button
            type="button"
            className={`preset-btn ${activeWalkthrough === 6 ? "active" : ""}`}
            onClick={() => runWalkthroughStep(6)}
          >
            6a · Malbec Gap
          </button>
          <button
            type="button"
            className={`preset-btn ${activeWalkthrough === "6b" ? "active" : ""}`}
            onClick={() => runWalkthroughStep("6b")}
          >
            6b · House Special Abstain
          </button>
        </div>

        {page === "catalog" ? (
          <CatalogPage
            meta={meta}
            concepts={concepts}
            filters={filters}
            onChangeFilters={setFilters}
            onOpenOntology={(conceptId) => {
              setSelectedConceptId(conceptId);
              setPage("ontology");
            }}
            onOpenTagReview={(skuId) => {
              setSelectedReviewSkuId(skuId);
              setPage("tagging");
            }}
          />
        ) : null}

        {page === "ontology" ? (
          <OntologyPage
            treeData={treeData}
            selectedConceptId={selectedConceptId}
            onSelectConcept={setSelectedConceptId}
            includeLateral={includeLateral}
            onToggleLateral={setIncludeLateral}
            onOntologyUpdated={loadBootstrap}
            onFilterCatalogByConcept={(conceptId) => {
              setFilters({
                ...DEFAULT_FILTERS,
                conceptId,
                includeDescendants: true,
                hops: 6,
                limit: 50,
              });
              setPage("catalog");
            }}
          />
        ) : null}

        {page === "tagging" ? (
          <TagReviewPage
            concepts={concepts}
            canonicalProductIds={meta?.canonicalProductIds || []}
            selectedSkuId={selectedReviewSkuId}
            onSelectSkuId={setSelectedReviewSkuId}
            onSkuUpdated={loadBootstrap}
            onOpenOntology={(conceptId) => {
              setSelectedConceptId(conceptId);
              setPage("ontology");
            }}
          />
        ) : null}

        {page === "model" ? (
          <DocumentModelPage meta={meta} treeData={treeData} />
        ) : null}
      </main>

      <footer className="app-footer">
        leafy SKU Ontology MVP · Single MongoDB Database (`merchant_skus`, `taxonomy_nodes`, `taxonomy_edges`, `tagging_reviews`) · Deterministic `$graphLookup` + Human-Reviewed Tagging
      </footer>
      <QueryInspectorDrawer />
      </div>
    </QueryInspectorProvider>
  );
}
