/**
 * Entry point: connect to MongoDB, make sure indexes exist, start HTTP.
 * Run with `npm run dev` (auto-restarts on change) or `npm start`.
 */
import { createApp } from './app.ts';
import { config } from './config.ts';
import { connect } from './db/client.ts';
import { ensureSchema } from './db/setup.ts';

const { client, db } = await connect(config.mongoUri, config.dbName);
await ensureSchema(db);

const server = createApp(db).listen(config.port, () => {
  console.log(`mentor-match-api listening on http://localhost:${config.port}`);
});

/**
 * Graceful shutdown. Cloud Run (and Docker, Kubernetes...) send SIGTERM before
 * stopping a container. We stop accepting new requests, let in-flight ones
 * finish, then close the MongoDB connection pool cleanly.
 */
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    console.log(`${signal} received, shutting down`);
    server.close(async () => {
      await client.close();
      process.exit(0);
    });
  });
}
