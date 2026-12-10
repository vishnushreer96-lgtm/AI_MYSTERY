
import { env } from "../config/env.js";
import { dbPool } from "./pool.js";

async function checkDatabase() {
  try {
    if (!env.DB_PASSWORD) {
      throw new Error(
        "DB_PASSWORD is missing. Configure it in your backend environment file.",
      );
    }

    const rows = await dbPool.query(
      "SELECT VERSION() AS version, DATABASE() AS database_name",
    );

    console.log(
      JSON.stringify({
        event: "mariadb_connection_success",
        version: rows[0].version,
        database: rows[0].database_name,
      }),
    );
  } catch (error) {
    console.error(
      "MariaDB connection failed:",
      error instanceof Error ? error.message : "Unknown error",
    );

    process.exitCode = 1;
  } finally {
    await dbPool.end();
  }
}

checkDatabase();
