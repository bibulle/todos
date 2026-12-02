// Serveur MongoDB pour les tests.
// - MONGO_TEST_URL défini (CI, ou ton propre Mongo) : on l'utilise, une base jetable par suite, supprimée à la fin ;
// - sinon : mongodb-memory-server lance un mongod temporaire (binaire téléchargé une fois et mis en cache,
//   ou celui indiqué par MONGOMS_SYSTEM_BINARY).
import { MongoClient } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';

export interface TestMongo {
  url: string;
  newDbName(): string;
  stop(): Promise<void>;
}

export async function startTestMongo(): Promise<TestMongo> {
  const created: string[] = [];
  const newDbName = () => {
    const n = `todos_test_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
    created.push(n);
    return n;
  };

  const external = process.env.MONGO_TEST_URL;
  if (external) {
    return {
      url: external,
      newDbName,
      async stop() {
        const c = await MongoClient.connect(external);
        for (const n of created) await c.db(n).dropDatabase();
        await c.close();
      },
    };
  }

  const server = await MongoMemoryServer.create();
  return {
    url: server.getUri(),
    newDbName,
    async stop() {
      await server.stop();
    },
  };
}
