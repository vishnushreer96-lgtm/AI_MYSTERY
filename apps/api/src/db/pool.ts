
import mariadb from "mariadb";
import { env } from "../config/env.js";

export const dbPool = mariadb.createPool({
  host: env.DB_HOST,
  port: env.DB_PORT,
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  database: env.DB_NAME,
  connectionLimit: 10,
  acquireTimeout: 10000,
  charset: "utf8mb4",
});
