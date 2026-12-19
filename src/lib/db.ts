import 'server-only';
import { MongoClient, type Collection, type Db } from 'mongodb';
import type { OrderDoc } from './orders/types';
import { getLatestShopifyOrderNumber } from './shopifyAdmin';

type CounterDoc = {
  _id: string;
  seq: number;
};

const globalForMongo = globalThis as unknown as {
  __sportsDiveMongoClientPromise?: Promise<MongoClient>;
  __sportsDiveIndexesReady?: Promise<void>;
};

function getMongoUri(): string {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI || process.env.DATABASE_URL;
  if (!uri) {
    throw new Error('Missing MongoDB connection string (MONGODB_URI).');
  }
  return uri;
}

function getDbNameFromUri(uri: string): string {
  if (process.env.MONGODB_DB_NAME) return process.env.MONGODB_DB_NAME;
  try {
    const parsed = new URL(uri);
    const path = parsed.pathname.replace(/^\//, '');
    if (path) return path;
  } catch {
    // Fallback below if URI has non-standard query formatting
  }
  return 'sportsdive';
}

async function getClient(): Promise<MongoClient> {
  if (!globalForMongo.__sportsDiveMongoClientPromise) {
    const uri = getMongoUri();
    const client = new MongoClient(uri, {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 10000,
    });
    globalForMongo.__sportsDiveMongoClientPromise = client.connect().catch((err) => {
      globalForMongo.__sportsDiveMongoClientPromise = undefined;
      throw err;
    });
  }
  return globalForMongo.__sportsDiveMongoClientPromise;
}

export async function getDb(): Promise<Db> {
  const uri = getMongoUri();
  const client = await getClient();
  return client.db(getDbNameFromUri(uri));
}

export async function getOrdersCollection(): Promise<Collection<OrderDoc>> {
  const db = await getDb();
  const col = db.collection<OrderDoc>('orders');
  if (!globalForMongo.__sportsDiveIndexesReady) {
    globalForMongo.__sportsDiveIndexesReady = ensureOrderIndexes(col, db.collection<CounterDoc>('counters')).catch(
      (err) => {
        globalForMongo.__sportsDiveIndexesReady = undefined;
        throw err;
      },
    );
  }
  await globalForMongo.__sportsDiveIndexesReady;
  return col;
}

async function ensureOrderIndexes(
  orders: Collection<OrderDoc>,
  counters: Collection<CounterDoc>,
): Promise<void> {
  // Replace legacy strict unique orderNumber index with a partial unique index
  // so CANCELLED orders never block reusing (latestShopifyOrder + 1).
  try {
    const existingIndexes = await orders.indexes();
    const legacyOrderNumIdx = existingIndexes.find(
      (idx) => idx.name === 'orderNumber_1' && !idx.partialFilterExpression,
    );
    if (legacyOrderNumIdx) {
      await orders.dropIndex('orderNumber_1');
    }
  } catch {
    // Collection may not exist yet on first run
  }

  await Promise.all([
    orders.createIndex({ id: 1 }, { unique: true }),
    orders.createIndex(
      { orderNumber: 1 },
      {
        unique: true,
        partialFilterExpression: {
          status: { $in: ['PENDING', 'NO_ANSWER', 'CONFIRMING', 'CONFIRMED'] },
        },
      },
    ),
    orders.createIndex({ metaEventId: 1 }, { unique: true }),
    orders.createIndex(
      { shopifyOrderId: 1 },
      {
        unique: true,
        partialFilterExpression: { shopifyOrderId: { $type: 'string' } },
      },
    ),
    orders.createIndex({ phoneNormalized: 1, createdAt: -1 }),
    orders.createIndex({ status: 1, createdAt: -1 }),
    orders.createIndex({ createdAt: -1 }),
    orders.createIndex({ clientIp: 1, createdAt: -1 }),
    counters.updateOne(
      { _id: 'orderNumber' },
      { $setOnInsert: { seq: 1000 } },
      { upsert: true },
    ),
  ]);
}

export async function getNextOrderNumber(): Promise<number> {
  const db = await getDb();
  const orders = db.collection<OrderDoc>('orders');
  const counters = db.collection<CounterDoc>('counters');

  const latestShopifyOrder = await getLatestShopifyOrderNumber();
  if (latestShopifyOrder !== null) {
    let candidate = latestShopifyOrder + 1;
    // Only avoid colliding with active (non-cancelled) orders in MongoDB
    const conflict = await orders.findOne(
      {
        status: { $in: ['PENDING', 'NO_ANSWER', 'CONFIRMING', 'CONFIRMED'] },
        orderNumber: { $gte: candidate },
      },
      { sort: { orderNumber: -1 }, projection: { orderNumber: 1 } },
    );
    if (conflict && typeof conflict.orderNumber === 'number') {
      candidate = Math.max(candidate, conflict.orderNumber + 1);
    }
    await counters.updateOne(
      { _id: 'orderNumber' },
      { $set: { seq: candidate } },
      { upsert: true },
    );
    return candidate;
  }

  const result = await counters.findOneAndUpdate(
    { _id: 'orderNumber' },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after' },
  );
  if (!result || typeof result.seq !== 'number') {
    throw new Error('Could not generate order number.');
  }
  return result.seq;
}
