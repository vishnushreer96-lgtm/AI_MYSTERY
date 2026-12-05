
import mongoose from "mongoose";
import { app } from "./app.js";
import { env } from "./config/env.js";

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
  await mongoose.connect(env.MONGODB_URI, {
    serverSelectionTimeoutMS: 10000,
  });

  await logOutboundIps();

  app.listen(env.PORT, () =>
    console.info(
      JSON.stringify({
        event: "server_started",
        port: env.PORT,
      }),
    ),
  );
}

start().catch((error) => {
  console.error(
    JSON.stringify({
      event: "startup_failed",
      error: error instanceof Error ? error.name : "Error",
    }),
  );

  process.exit(1);
});
