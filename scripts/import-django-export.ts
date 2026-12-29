import fs from "node:fs/promises";
import path from "node:path";
import mysql from "mysql2/promise";

const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
};

const pool = await mysql.createPool({
  host: required("MYSQL_HOST"), port: Number(process.env.MYSQL_PORT || 3306), database: required("MYSQL_DATABASE"),
  user: required("MYSQL_USER"), password: required("MYSQL_PASSWORD"),
  ssl: process.env.MYSQL_SSL === "true" || process.env.MYSQL_SSL === "required" ? { rejectUnauthorized: true } : undefined,
  connectionLimit: 5,
});

const file = path.resolve(process.cwd(), "database/django-export.json");
const data = JSON.parse(await fs.readFile(file, "utf8"));

async function insert(table: string, sql: string, rows: any[][]) {
  if (!rows.length) return;
  const connection = await pool.getConnection();
  await connection.beginTransaction();
  try {
    for (const values of rows) await connection.execute(sql, values);
    await connection.commit();
  } catch (error) { await connection.rollback(); throw error; } finally { connection.release(); }
}

try {
  await insert("users", "INSERT INTO users (id,email,password_hash,is_staff,is_superuser,is_active,created_at,updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE password_hash=VALUES(password_hash), is_staff=VALUES(is_staff), is_superuser=VALUES(is_superuser), is_active=VALUES(is_active)",
    (data.auth_user || []).map((r: any) => [r.id, r.email, r.password, r.is_staff ? 1 : 0, r.is_superuser ? 1 : 0, r.is_active ? 1 : 0, r.date_joined, r.last_login]));
  await insert("faculties", "INSERT INTO faculties (id,name,description,status,created_at,updated_at) VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE name=VALUES(name), description=VALUES(description), status=VALUES(status)",
    (data.archive_faculty || []).map((r: any) => [r.id, r.name, r.description || "", r.status || "active", r.created_at, r.updated_at]));
  await insert("departments", "INSERT INTO departments (id,faculty_id,name,abbreviation,description,status,created_at,updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE faculty_id=VALUES(faculty_id), name=VALUES(name), abbreviation=VALUES(abbreviation), description=VALUES(description), status=VALUES(status)",
    (data.archive_department || []).map((r: any) => [r.id, r.faculty_id, r.name, r.abbreviation || "", r.description || "", r.status || "active", r.created_at, r.updated_at]));
  await insert("student_profiles", "INSERT INTO student_profiles (id,user_id,full_name,role,status,email_verified,faculty_id,department_id,academic_level,created_at,updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE full_name=VALUES(full_name), role=VALUES(role), status=VALUES(status), email_verified=VALUES(email_verified), faculty_id=VALUES(faculty_id), department_id=VALUES(department_id), academic_level=VALUES(academic_level)",
    (data.archive_studentprofile || []).map((r: any) => [r.id, r.user_id, r.full_name, r.role || "student", r.status || "active", r.email_verified ? 1 : 0, r.faculty_id, r.department_id, r.academic_level || "", r.created_at, r.updated_at]));
  await insert("academic_sessions", "INSERT INTO academic_sessions (id,name,status,created_at,updated_at) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE name=VALUES(name), status=VALUES(status)",
    (data.archive_academicsession || []).map((r: any) => [r.id, r.name, r.status || "active", r.created_at, r.updated_at]));
  await insert("courses", "INSERT INTO courses (id,code,title,faculty_id,department_id,description,status,created_at,updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE code=VALUES(code), title=VALUES(title), faculty_id=VALUES(faculty_id), department_id=VALUES(department_id), description=VALUES(description), status=VALUES(status)",
    (data.archive_course || []).map((r: any) => [r.id, r.code, r.title, r.faculty_id, r.department_id, r.description || "", r.status || "active", r.created_at, r.updated_at]));
  await insert("course_offerings", "INSERT INTO course_offerings (id,course_id,academic_session_id,level,semester,credit_units,publication_status,created_at,updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE course_id=VALUES(course_id), academic_session_id=VALUES(academic_session_id), level=VALUES(level), semester=VALUES(semester), credit_units=VALUES(credit_units), publication_status=VALUES(publication_status)",
    (data.archive_courseoffering || []).map((r: any) => [r.id, r.course_id, r.academic_session_id, r.level || "", r.semester || "", r.credit_units, r.publication_status || "draft", r.created_at, r.updated_at]));
  await insert("academic_resources", "INSERT INTO academic_resources (id,offering_id,title,category,description,publication_year,file_name,file_size,storage_key,publication_status,verification_status,uploaded_by_id,created_at,updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE offering_id=VALUES(offering_id), title=VALUES(title), category=VALUES(category), description=VALUES(description), publication_year=VALUES(publication_year), file_name=VALUES(file_name), file_size=VALUES(file_size), storage_key=VALUES(storage_key), publication_status=VALUES(publication_status), verification_status=VALUES(verification_status)",
    (data.archive_academicresource || []).map((r: any) => [r.id, r.offering_id, r.title, r.category, r.description || "", r.publication_year, r.file_name, r.file_size || 0, r.file || "", r.publication_status || "draft", r.verification_status || "unverified", r.uploaded_by_id, r.created_at, r.updated_at]));
  await insert("subscription_plans", "INSERT INTO subscription_plans (id,name,category,description,price,currency,duration_days,scope,faculty_id,department_id,is_published,created_at,updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE name=VALUES(name), category=VALUES(category), description=VALUES(description), price=VALUES(price), currency=VALUES(currency), duration_days=VALUES(duration_days), scope=VALUES(scope)",
    (data.archive_subscriptionplan || []).map((r: any) => [r.id, r.name, r.category, r.description || "", r.price, r.currency || "NGN", r.duration_days, r.scope, r.faculty_id, r.department_id, r.is_published ? 1 : 0, r.created_at, r.updated_at]));
  await insert("subscriptions", "INSERT INTO subscriptions (id,owner_id,plan_id,status,scope_snapshot,faculty_snapshot_id,department_snapshot_id,price_snapshot,currency_snapshot,started_at,expires_at,payment_reference,created_at,updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE status=VALUES(status), started_at=VALUES(started_at), expires_at=VALUES(expires_at)",
    (data.archive_subscription || []).map((r: any) => [r.id, r.owner_id, r.plan_id, r.status || "pending", r.scope_snapshot, r.faculty_snapshot_id, r.department_snapshot_id, r.price_snapshot, r.currency_snapshot, r.started_at, r.expires_at, r.payment_reference, r.created_at, r.updated_at]));
  await insert("payment_transactions", "INSERT INTO payment_transactions (id,owner_id,subscription_id,provider,reference,amount,currency,status,provider_payload,created_at,updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE status=VALUES(status), provider_payload=VALUES(provider_payload)",
    (data.archive_paymenttransaction || []).map((r: any) => [r.id, r.owner_id, r.subscription_id, r.provider || "paystack", r.reference, r.amount, r.currency, r.status || "pending", JSON.stringify(r.provider_payload || {}), r.created_at, r.updated_at]));
  await insert("payment_webhook_events", "INSERT INTO payment_webhook_events (id,provider,event_id,reference,payload,processed,created_at,updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE processed=VALUES(processed)",
    (data.archive_paymentwebhookevent || []).map((r: any) => [r.id, r.provider, r.event_id, r.reference || "", JSON.stringify(r.payload || {}), r.processed ? 1 : 0, r.created_at, r.updated_at]));
  await insert("platform_settings", "INSERT INTO platform_settings (id,singleton,site_name,contact_email,contact_phone,address,privacy_text,copyright_text,levels,semesters,max_file_size_mb,created_at,updated_at) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE site_name=VALUES(site_name), contact_email=VALUES(contact_email), contact_phone=VALUES(contact_phone), address=VALUES(address), privacy_text=VALUES(privacy_text), copyright_text=VALUES(copyright_text), levels=VALUES(levels), semesters=VALUES(semesters), max_file_size_mb=VALUES(max_file_size_mb)",
    (data.archive_platformsettings || []).map((r: any) => [r.id, r.site_name || "NSUK Edu-Archive", r.contact_email || "", r.contact_phone || "", r.address || "", r.privacy_text || "", r.copyright_text || "", JSON.stringify(r.levels || []), JSON.stringify(r.semesters || []), r.max_file_size_mb || 25, r.created_at, r.updated_at]));
  await insert("audit_logs", "INSERT INTO audit_logs (id,actor_id,action,entity_type,entity_id,details,ip_address,created_at,updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE details=VALUES(details)",
    (data.archive_auditlog || []).map((r: any) => [r.id, r.actor_id, r.action, r.entity_type, r.entity_id || "", JSON.stringify(r.details || {}), r.ip_address, r.created_at, r.updated_at]));
  await insert("resource_approvals", "INSERT INTO resource_approvals (id,resource_id,administrator_id,action,reason,created_at,updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE action=VALUES(action), reason=VALUES(reason)",
    (data.archive_resourceapproval || []).map((r: any) => [r.id, r.resource_id, r.administrator_id, r.action, r.reason || "", r.created_at, r.updated_at]));
  console.log("Imported Django export with idempotent upserts.");
} finally { await pool.end(); }
