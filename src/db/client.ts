import { MongoClient, type Db } from 'mongodb';

/**
 * Opens the connection to MongoDB.
 *
 * MONGODB CONCEPT: one MongoClient per process.
 * A MongoClient is not "a connection": it manages a *pool* of connections and
 * monitors the servers (or replica set / Atlas cluster) for you. Create it once
 * when the app starts, share it everywhere, and close it on shutdown.
 * Creating a client per request is a classic mistake that exhausts connections.
 */
export async function connect(uri: string, dbName: string): Promise<{ client: MongoClient; db: Db }> {
  const client = new MongoClient(uri, {
    appName: 'mentor-match-api', // shows up in server logs and Atlas metrics
    maxPoolSize: 10, // max concurrent connections this process may open
    serverSelectionTimeoutMS: 5_000, // fail fast if the database is unreachable
  });

  // connect() is optional (the driver connects lazily on the first operation),
  // but calling it at startup surfaces a bad URI or network problem immediately.
  await client.connect();

  // A database is created lazily on the first write; client.db() never fails.
  return { client, db: client.db(dbName) };
}
