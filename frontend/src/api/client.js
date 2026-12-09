async function request(url, options = {}) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed with HTTP ${res.status}`);
    err.status = res.status;
    err.payload = data;
    throw err;
  }
  return data;
}

export const api = {
  getCatalogMeta: () => request("/api/skus/meta"),
  querySkus: (params = {}) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== "") {
        qs.set(k, String(v));
      }
    }
    return request(`/api/skus?${qs.toString()}`);
  },
  getSku: (id) => request(`/api/skus/${encodeURIComponent(id)}`),
  updateSkuClassification: (id, { addConceptIds, removeConceptIds, canonicalProductId } = {}) =>
    request(`/api/skus/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ addConceptIds, removeConceptIds, canonicalProductId }),
    }),
  getTaxonomyTree: () => request("/api/taxonomy/tree"),
  getConceptDetail: (id) => request(`/api/taxonomy/${encodeURIComponent(id)}`),
  expandConcept: (id, { direction = "descendants", hops = 6, includeLateral = true } = {}) =>
    request(
      `/api/taxonomy/${encodeURIComponent(id)}/expand?direction=${encodeURIComponent(
        direction,
      )}&hops=${hops}&includeLateral=${includeLateral}`,
    ),
  getTaggingState: () => request("/api/tagging"),
  getLiveModels: () => request("/api/tagging/models"),
  suggestTags: ({ skuId, mode = "replay", branchConceptId = null, model = null }) =>
    request("/api/tagging/suggest", {
      method: "POST",
      body: JSON.stringify({ skuId, mode, branchConceptId, model }),
    }),
  submitDecision: (reviewId, { decisions, removeConceptIds = [] }) =>
    request(`/api/tagging/${encodeURIComponent(reviewId)}/decision`, {
      method: "POST",
      body: JSON.stringify({ decisions, removeConceptIds }),
    }),
  publishMissingConcept: (
    reviewId,
    proposalId,
    { conceptId, label, parentId, description, synonyms, attachToSku = true } = {},
  ) =>
    request(
      `/api/tagging/${encodeURIComponent(reviewId)}/missing-concepts/${encodeURIComponent(proposalId)}/publish`,
      {
        method: "POST",
        body: JSON.stringify({ conceptId, label, parentId, description, synonyms, attachToSku }),
      },
    ),
};
