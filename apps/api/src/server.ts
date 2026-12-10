
import { app } from "./app.js";
import { env } from "./config/env.js";
import { dbPool } from "./db/pool.js";
import { generator } from "./services/generation.js";

async function readPublicIp(url: string): Promise<string> {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(5000),
    });

    if (!response.ok) {
      return `HTTP_${response.status}`;
    }

    return (await response.text()).trim();
  } catch (error) {
    return error instanceof Error
      ? `unavailable (${error.name})`
      : "unavailable";
  }
}

async function logOutboundIps() {
  const [ipv4, ipv6] = await Promise.all([
    readPublicIp("https://api4.ipify.org"),
    readPublicIp("https://api6.ipify.org"),
  ]);

  console.info(
    JSON.stringify({
      event: "outbound_ip_check",
      ipv4,
      ipv6,
    }),
  );
}

async function start() {
  // Verify MariaDB connection before starting the API.
  const rows = await dbPool.query(
    "SELECT VERSION() AS version, DATABASE() AS database_name",
  );

  console.info(
    JSON.stringify({
      event: "mariadb_connected",
      version: rows[0].version,
      database: rows[0].database_name,
    }),
  );

  await logOutboundIps();

  const server = app.listen(env.PORT, () => {
    console.info(
      JSON.stringify({
        event: "server_started",
        port: env.PORT,
      }),
    );
  });

  // Close HTTP server and database pool gracefully.
  const shutdown = () => {
    server.close(async (error) => {
      try {
        await dbPool.end();
      } catch (dbError) {
        console.error("Database shutdown failed:", dbError);
        process.exitCode = 1;
      }

      if (error) {
        console.error("HTTP server shutdown failed:", error);
        process.exitCode = 1;
      }
    });
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

start().catch(async (error) => {
  console.error(
    JSON.stringify({
      event: "startup_failed",
      error: error instanceof Error ? error.message : "Unknown error",
    }),
  );

  try {
    await dbPool.end();
  } catch {
    // Ignore cleanup errors during startup failure.
  }

  process.exitCode = 1;
});

