import { systemClock } from "@nando/kernel";
import { createDatabase, loadEnv, parseApiConfig, seedOwner } from "@nando/platform";

import { seedDemo } from "@api/demo-seed";
import { seedInitialSpace } from "@api/seed";

/**
 * Seed della demo M3: `pnpm db:seed:demo` in locale, oppure
 * `node /app/api/seed-demo.mjs` dentro il container api dello staging.
 * Con `NODE_ENV=production` chiede `DEMO_SEED=allow`, perché staging e
 * produzione usano la stessa immagine e i task della demo non devono finire
 * nei dati veri per sbaglio.
 */
async function main() {
  loadEnv();
  const config = parseApiConfig();

  if (config.NODE_ENV === "production" && process.env.DEMO_SEED !== "allow") {
    throw new Error("Seed della demo rifiutato: con NODE_ENV=production serve DEMO_SEED=allow.");
  }

  const { db, close } = createDatabase(config.DATABASE_URL);

  try {
    await seedOwner(db, config.OWNER_USER_ID);
    await seedInitialSpace(db);

    const result = await seedDemo({ db, clock: systemClock, timeZone: config.OWNER_TIME_ZONE });

    if (result.status === "skipped") {
      console.log("[nando] demo M3 già presente: nessun task creato");
      return;
    }

    console.log(
      `[nando] demo M3 creata in ${config.OWNER_TIME_ZONE}: ` +
        `«${result.daily.title}», «${result.weekly.title}», «${result.reminder.title}»`,
    );
  } finally {
    await close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
