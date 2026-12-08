import { createApp } from "./app.js";
import { getConfig } from "./config.js";
import { closeDb, connectDb } from "./db/client.js";
import { runSeed } from "./seed/seedRunner.js";

async function start() {
  const cfg = getConfig();
  const { db, source } = await connectDb({ allowMemoryFallback: true });
  const count = await db.collection("taxonomy_nodes").countDocuments();
  if (count === 0) {
    const summary = await runSeed(db, { reset: true });
    console.log(`[api] Auto-seeded empty database (${source}):`, summary);
  } else {
    console.log(`[api] Connected to MongoDB (${source}), ${count} taxonomy concepts present.`);
  }

  const app = createApp();
  const host = process.env.HOST || "127.0.0.1";
  const server = app.listen(cfg.port, host, () => {
    console.log(`[api] Listening on http://${host}:${cfg.port}`);
  });

  const shutdown = async () => {
    server.close(async () => {
      await closeDb().catch(() => {});
      process.exit(0);
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

start().catch((err) => {
  console.error("[api] Failed to start:", err);
  process.exit(1);
});
