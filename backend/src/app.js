import express from "express";
import cors from "cors";
import fs from "node:fs";
import path from "node:path";
import { getConfig, REPO_ROOT } from "./config.js";
import skusRouter from "./routes/skus.js";
import taxonomyRouter from "./routes/taxonomy.js";
import taggingRouter from "./routes/tagging.js";
import { dbTimingMiddleware } from "./db/client.js";

export function createApp() {
  const app = express();
  app.use(cors({ origin: ["http://127.0.0.1:5175", "http://localhost:5175"] }));
  app.use(express.json({ limit: "256kb" }));

  app.get("/api/health", (req, res) => {
    const cfg = getConfig();
    res.json({
      ok: true,
      taxonomyVersion: cfg.taxonomyVersion,
      liveLlmConfigured: cfg.llm.configured,
    });
  });

  app.use("/api", dbTimingMiddleware);
  app.use("/api/skus", skusRouter);
  app.use("/api/taxonomy", taxonomyRouter);
  app.use("/api/tagging", taggingRouter);

  const distDir = path.join(REPO_ROOT, "frontend", "dist");
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get(/^(?!\/api).*/, (req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.use((err, req, res, _next) => {
    const status = err.status || 500;
    const message = err.message || "Internal server error";
    if (status >= 500) {
      console.error("[api error]", status, message);
    }
    res.status(status).json({
      error: message,
      validationErrors: err.validationErrors || undefined,
    });
  });

  return app;
}
