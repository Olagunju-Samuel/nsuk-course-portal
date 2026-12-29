import mysql, { type Pool } from "mysql2/promise";

let pool: Pool | undefined;

export function getPool(): Pool {
  if (pool) return pool;
  const host = process.env.MYSQL_HOST;
  const database = process.env.MYSQL_DATABASE;
  const user = process.env.MYSQL_USER;
  const password = process.env.MYSQL_PASSWORD;
  if (!host || !database || !user || !password) {
    throw new Error("MySQL environment variables are not configured");
  }
  const sslValue = (process.env.MYSQL_SSL || "false").toLowerCase();
  const ssl = sslValue === "true" || sslValue === "required"
    ? { rejectUnauthorized: true }
    : undefined;
  pool = mysql.createPool({
    host,
    port: Number(process.env.MYSQL_PORT || 3306),
    database,
    user,
    password,
    ssl,
    waitForConnections: true,
    connectionLimit: Number(process.env.MYSQL_CONNECTION_LIMIT || 5),
    queueLimit: 0,
    enableKeepAlive: true,
    charset: "utf8mb4",
  });
  return pool;
}

export async function query<T = any>(sql: string, params: unknown[] = []): Promise<T extends any[] ? T : T[]> {
  const [rows] = await getPool().execute(sql, params);
  return rows as T extends any[] ? T : T[];
}

export async function execute(sql: string, params: unknown[] = []) {
  return getPool().execute(sql, params);
}
