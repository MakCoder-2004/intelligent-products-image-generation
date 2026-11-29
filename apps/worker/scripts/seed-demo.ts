import { envSchema } from "@ipig/core";
import { createDatabase, createDatabaseClient, seedDemoBrand } from "@ipig/db";
import { seedDefaultCategories } from "@ipig/db/seed/categories";

const databaseEnv = envSchema.pick({ DATABASE_URL: true });
const { DATABASE_URL } = databaseEnv.parse(process.env);
const client = createDatabaseClient(DATABASE_URL);

try {
  await client.connect();
  const db = createDatabase(client);
  await seedDefaultCategories(db);
  await seedDemoBrand(db, {
    id: "4d895e1d-fb78-457c-83b6-d50fee3c0101",
    name: "Kite & Co.",
    palette: { primary: "#2E5E4E", secondary: "#D9C4A6", neutral: "#F2EEE8", accent: "#C8643B" },
    moodWords: ["earthy", "sunlit", "tactile", "uncluttered"],
    doRules: ["Use natural materials", "Frame one product", "Use soft daylight"],
    dontRules: ["Avoid neon backdrops", "Avoid glossy plastic props"],
  });
  console.info("Seeded the demo brand and category defaults.");
} finally {
  await client.end();
}
