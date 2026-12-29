import fs from "node:fs/promises";
import path from "node:path";
import mysql from "mysql2/promise";

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

const connection = await mysql.createConnection({
  host: required("MYSQL_HOST"),
  port: Number(process.env.MYSQL_PORT || 3306),
  database: required("MYSQL_DATABASE"),
  user: required("MYSQL_USER"),
  password: required("MYSQL_PASSWORD"),
  ssl: process.env.MYSQL_SSL === "true" || process.env.MYSQL_SSL === "required" ? { rejectUnauthorized: true } : undefined,
  multipleStatements: true,
});

try {
  const migrationDir = path.resolve(process.cwd(), "database/migrations");
  const files = (await fs.readdir(migrationDir)).filter((name) => name.endsWith(".sql")).sort();
  await connection.query("CREATE TABLE IF NOT EXISTS migration_records (id VARCHAR(191) PRIMARY KEY, applied_at DATETIME NOT NULL DEFAULT UTC_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
  for (const file of files) {
    const [rows] = await connection.execute("SELECT id FROM migration_records WHERE id = ?", [file]) as any;
    if (rows.length) continue;
    const sql = await fs.readFile(path.join(migrationDir, file), "utf8");
    await connection.beginTransaction();
    try {
      await connection.query(sql);
      await connection.execute("INSERT INTO migration_records (id) VALUES (?)", [file]);
      await connection.commit();
      console.log(`Applied ${file}`);
    } catch (error) {
      await connection.rollback();
      throw error;
    }
  }
} finally {
  await connection.end();
}
