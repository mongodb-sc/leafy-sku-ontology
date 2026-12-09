import fs from "node:fs";
import net from "node:net";
import { AsyncLocalStorage } from "node:async_hooks";
import { MongoClient } from "mongodb";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { getConfig, LOCAL_MONGO_DIR, LOCAL_MONGO_URI_FILE } from "../config.js";

let clientInstance = null;
let dbInstance = null;
let memoryReplSet = null;

// ---------------------------------------------------------------------------
// Per-request database time
//
// Every API request gets its own timing store (via AsyncLocalStorage). The driver's
// command monitoring events report each command's start and end; the elapsed time
// between them is the database round trip (driver checkout + network + server execution).
// Only that time is summed, so LLM calls and in-process work are excluded.
// ---------------------------------------------------------------------------
const dbTimingStorage = new AsyncLocalStorage();
const inflightCommands = new Map();
// Connection handshake commands are not query work; skip them if they occur mid-request.
const HANDSHAKE_COMMANDS = new Set(["hello", "isMaster", "ismaster", "saslStart", "saslContinue"]);

function roundMs(value) {
  return Number(value.toFixed(2));
}

function attachCommandTimingListeners(client) {
  client.on("commandStarted", (event) => {
    if (HANDSHAKE_COMMANDS.has(event.commandName)) return;
    inflightCommands.set(event.requestId, {
      store: dbTimingStorage.getStore() ?? null,
      startedAt: performance.now(),
    });
  });

  const finish = (event) => {
    const record = inflightCommands.get(event.requestId);
    if (!record) return;
    inflightCommands.delete(event.requestId);
    if (!record.store) return;
    record.store.totalMs += performance.now() - record.startedAt;
    record.store.ops += 1;
  };
  client.on("commandSucceeded", finish);
  client.on("commandFailed", finish);
}

/**
 * Express middleware: starts a timing context for the request. When a route responds
 * with a JSON body that carries an `inspector`, the summed database time is written to
 * `inspector.dbTimeMs` (and the number of commands to `inspector.dbOpCount`).
 */
export function dbTimingMiddleware(req, res, next) {
  const store = { totalMs: 0, ops: 0 };
  const originalJson = res.json.bind(res);
  res.json = (body) => {
    if (body && typeof body === "object" && body.inspector && typeof body.inspector === "object") {
      body.inspector.dbTimeMs = roundMs(store.totalMs);
      body.inspector.dbOpCount = store.ops;
    }
    return originalJson(body);
  };
  dbTimingStorage.run(store, next);
}

function isPortListening(port, host = "127.0.0.1") {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host });
    socket.setTimeout(400);
    socket.on("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.on("timeout", () => {
      socket.destroy();
      resolve(false);
    });
    socket.on("error", () => {
      resolve(false);
    });
  });
}

async function resolveConnectionUri({ allowMemoryFallback = true } = {}) {
  const cfg = getConfig();
  if (cfg.mongoUri) {
    // Verify if URI came from .local-mongo.uri and is actually reachable
    if (!process.env.MONGODB_URI && fs.existsSync(LOCAL_MONGO_URI_FILE)) {
      const m = cfg.mongoUri.match(/127\.0\.0\.1:(\d+)/);
      if (m) {
        const up = await isPortListening(Number(m[1]));
        if (up) return { uri: cfg.mongoUri, source: "local-daemon" };
      }
    } else {
      return { uri: cfg.mongoUri, source: "env" };
    }
  }

  if (!allowMemoryFallback) {
    throw new Error("No MONGODB_URI configured and no local MongoDB daemon is running.");
  }

  memoryReplSet = await MongoMemoryReplSet.create({
    replSet: {
      name: "leafydemo",
      count: 1,
      storageEngine: "wiredTiger",
    },
  });
  return { uri: memoryReplSet.getUri(), source: "embedded-memory-replset" };
}

export async function connectDb(options = {}) {
  if (dbInstance) return { db: dbInstance, client: clientInstance };
  const cfg = getConfig();
  const { uri, source } = await resolveConnectionUri(options);
  clientInstance = new MongoClient(uri, {
    // Single shared pool sized for an interactive Express demo API server talking to Atlas over TLS/X.509
    maxPoolSize: 20,
    minPoolSize: 2,
    maxIdleTimeMS: 120000,
    connectTimeoutMS: 10000,
    socketTimeoutMS: 30000,
    serverSelectionTimeoutMS: 8000,
    monitorCommands: true,
      });
  attachCommandTimingListeners(clientInstance);
  await clientInstance.connect();
  dbInstance = clientInstance.db(options.dbName || cfg.dbName);
  return { db: dbInstance, client: clientInstance, source };
}

export function getDb() {
  if (!dbInstance) {
    throw new Error("Database not initialized. Call connectDb() first.");
  }
  return dbInstance;
}

export function getClient() {
  if (!clientInstance) {
    throw new Error("MongoClient not initialized. Call connectDb() first.");
  }
  return clientInstance;
}

export async function closeDb() {
  if (clientInstance) {
    await clientInstance.close();
    clientInstance = null;
    dbInstance = null;
  }
  if (memoryReplSet) {
    await memoryReplSet.stop();
    memoryReplSet = null;
  }
}

export async function startPersistentLocalDaemon() {
  fs.mkdirSync(LOCAL_MONGO_DIR, { recursive: true });
  memoryReplSet = await MongoMemoryReplSet.create({
    replSet: {
      name: "leafydemo",
      count: 1,
      storageEngine: "wiredTiger",
    },
  });
  const uri = memoryReplSet.getUri();
  fs.writeFileSync(LOCAL_MONGO_URI_FILE, uri, "utf8");
  return { uri, memoryReplSet };
}

export function stopLocalDaemonCleanup() {
  if (fs.existsSync(LOCAL_MONGO_URI_FILE)) {
    fs.unlinkSync(LOCAL_MONGO_URI_FILE);
  }
}

export function sanitizeInspector(payload) {
  return JSON.parse(
    JSON.stringify(payload, (key, value) => {
      if (
        typeof value === "string" &&
        (/password|secret|token|apiKey|authorization|uri|cert|tlsCertificate|connectionString/i.test(
          key,
        ) ||
          /mongodb(\+srv)?:\/\//i.test(value) ||
          /tlsCertificateKeyFile/i.test(value) ||
          /\.pem(\b|$)/i.test(value))
      ) {
        return "[REDACTED]";
      }
      return value;
    }),
  );
}
