/**
 * Configuration read from environment variables (see `.env.example`).
 * Read once at startup so the rest of the code never touches `process.env`.
 */

// Load `.env` if it exists. Variables already set in the real environment
// (e.g. by Cloud Run) take priority over the file. We do this in code rather
// than with `node --env-file-if-exists`, because combined with `--watch` that
// flag crashes on Node 24 when `.env` is missing.
try {
  process.loadEnvFile();
} catch {
  // No .env file: use the real environment and the defaults below.
}

export const config = {
  port: Number(process.env.PORT ?? 3000),
  mongoUri: process.env.MONGODB_URI ?? 'mongodb://localhost:27017',
  dbName: process.env.DB_NAME ?? 'mentor_match',
} as const;
