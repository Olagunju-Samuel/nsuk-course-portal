import crypto from "node:crypto";
import Busboy from "busboy";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { execute, query } from "./db";
import { clearSession, createSession, ensureCsrf, getSession, hashPassword, issueCsrf, passwordValid, verifyPassword, type SessionUser } from "./auth";
import { deletePdf, putPdf, signedPdfUrl } from "./storage";

function json(res: VercelResponse, status: number, body: unknown) {
  res.status(status).setHeader("Content-Type", "application/json").send(body);
}

function error(res: VercelResponse, status: number, message: string) {
  json(res, status, { error: message });
}

function routeFrom(req: VercelRequest) {
  const rewrittenPath = req.query?.__route;
  if (typeof rewrittenPath === "string" && rewrittenPath.startsWith("/")) {
    return `/api${rewrittenPath}`.replace(/\/+$/, "");
  }
  const clean = (req.url || "/").split("?")[0].replace(/\/+/g, "/");
  return clean.endsWith("/") ? clean.slice(0, -1) : clean;
}

function body(req: VercelRequest): Record<string, any> {
  return req.body && typeof req.body === "object" ? req.body : {};
}

function uuid() { return crypto.randomUUID(); }

function iso(value: any) { return value ? new Date(value).toISOString() : null; }

async function audit(user: SessionUser | null, action: string, entityType: string, entityId: string, details: unknown = {}) {
  try {
    await execute("INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, details, ip_address) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [uuid(), user?.id || null, action, entityType, entityId, JSON.stringify(details), null]);
  } catch (cause) {
    console.error("Audit log failed", cause instanceof Error ? cause.message : "unknown");
  }
}

async function isAdmin(req: VercelRequest) {
  const user = await getSession(req);
  return user && user.isStaff ? user : null;
}

async function settingsPayload() {
  const rows = await query<any[]>("SELECT * FROM platform_settings WHERE singleton = 1 LIMIT 1");
  if (!rows.length) {
    return { siteName: "NSUK Edu-Archive", contactEmail: "", contactPhone: "", address: "Nasarawa State University, Keffi, Nigeria", privacyText: "", copyrightText: "NSUK Edu-Archive.", levels: ["100", "200", "300", "400", "500"], semesters: ["First semester", "Second semester"], maxFileSizeMb: 25 };
  }
  const row = rows[0];
  let levels = ["100", "200", "300", "400", "500"];
  let semesters = ["First semester", "Second semester"];
  try { if (row.levels) levels = typeof row.levels === "string" ? JSON.parse(row.levels) : row.levels; } catch {}
  try { if (row.semesters) semesters = typeof row.semesters === "string" ? JSON.parse(row.semesters) : row.semesters; } catch {}
  return { siteName: row.site_name, contactEmail: row.contact_email || "", contactPhone: row.contact_phone || "", address: row.address || "", privacyText: row.privacy_text || "", copyrightText: row.copyright_text || "", levels: levels.length ? levels : ["100", "200", "300", "400", "500"], semesters: semesters.length ? semesters : ["First semester", "Second semester"], maxFileSizeMb: row.max_file_size_mb };
}

async function facultyPayload(row: any) { return { id: row.id, name: row.name, description: row.description || "", status: row.status === "archived" ? "archived" : "active", createdAt: iso(row.created_at), updatedAt: iso(row.updated_at) }; }
async function departmentPayload(row: any) { return { id: row.id, facultyId: row.faculty_id, name: row.name, abbreviation: row.abbreviation || "", description: row.description || "", status: row.status === "archived" ? "archived" : "active", createdAt: iso(row.created_at), updatedAt: iso(row.updated_at) }; }
async function sessionPayload(row: any) { return { id: row.id, name: row.name, status: row.status === "archived" ? "archived" : "active", createdAt: iso(row.created_at), updatedAt: iso(row.updated_at) }; }
async function coursePayload(row: any) { return { id: row.id, code: row.code, title: row.title, facultyId: row.faculty_id, departmentId: row.department_id, description: row.description || "", status: row.status === "archived" ? "archived" : "active", createdAt: iso(row.created_at), updatedAt: iso(row.updated_at) }; }
async function offeringPayload(row: any) { return { id: row.id, courseId: row.course_id, academicSessionId: row.academic_session_id, level: row.level, semester: row.semester, creditUnits: row.credit_units || undefined, publicationStatus: row.publication_status, createdAt: iso(row.created_at), updatedAt: iso(row.updated_at) }; }
async function resourcePayload(row: any) { return { id: row.id, offeringId: row.offering_id, title: row.title, category: row.category, description: row.description || "", publicationYear: row.publication_year || undefined, filePath: "", fileName: row.file_name, fileSize: row.file_size, fileFormat: "PDF", publicationStatus: row.publication_status, verificationStatus: row.verification_status, uploadedAt: iso(row.created_at), updatedAt: iso(row.updated_at) }; }

async function publicData(req: VercelRequest, res: VercelResponse) {
  const user = await getSession(req);
  let faculties: any[];
  let departments: any[];
  let courseRows: any[];
  if (!user) {
    faculties = await query<any[]>("SELECT * FROM faculties WHERE status = 'active' ORDER BY name");
    departments = await query<any[]>("SELECT * FROM departments WHERE status = 'active' ORDER BY name");
    courseRows = [];
  } else if (!user.isStaff) {
    if (user.status !== "active" || !user.facultyId || !user.departmentId) return error(res, 403, "An active faculty and department assignment is required to view course materials.");
    faculties = await query<any[]>("SELECT * FROM faculties WHERE id = ? AND status = 'active'", [user.facultyId]);
    departments = await query<any[]>("SELECT * FROM departments WHERE id = ? AND faculty_id = ? AND status = 'active'", [user.departmentId, user.facultyId]);
    courseRows = await query<any[]>("SELECT * FROM courses WHERE status = 'active' AND faculty_id = ? AND department_id = ? ORDER BY code", [user.facultyId, user.departmentId]);
  } else {
    faculties = await query<any[]>("SELECT * FROM faculties WHERE status = 'active' ORDER BY name");
    departments = await query<any[]>("SELECT * FROM departments WHERE status = 'active' ORDER BY name");
    courseRows = await query<any[]>("SELECT * FROM courses WHERE status = 'active' ORDER BY code");
  }
  const sessions = await query<any[]>("SELECT * FROM academic_sessions WHERE status = 'active' ORDER BY name");
  const courseIds = courseRows.map((x) => x.id);
  let offeringRows: any[] = [];
  let resourceRows: any[] = [];
  if (courseIds.length) {
    const placeholders = courseIds.map(() => "?").join(",");
    offeringRows = await query<any[]>(`SELECT * FROM course_offerings WHERE publication_status = 'published' AND course_id IN (${placeholders})`, courseIds);
    const offeringIds = offeringRows.map((x) => x.id);
    if (offeringIds.length) {
      const offeringPlaceholders = offeringIds.map(() => "?").join(",");
      resourceRows = await query<any[]>(`SELECT * FROM academic_resources WHERE publication_status = 'published' AND verification_status = 'verified' AND offering_id IN (${offeringPlaceholders}) ORDER BY created_at DESC`, offeringIds);
    }
  }
  json(res, 200, {
    faculties: await Promise.all(faculties.map(facultyPayload)),
    departments: await Promise.all(departments.map(departmentPayload)),
    sessions: await Promise.all(sessions.map(sessionPayload)),
    courses: await Promise.all(courseRows.map(coursePayload)),
    offerings: await Promise.all(offeringRows.map(offeringPayload)),
    resources: await Promise.all(resourceRows.map(resourcePayload)),
    settings: await settingsPayload(),
  });
}

async function verifyEmail(req: VercelRequest, res: VercelResponse) {
  const token = String(body(req).token || "");
  const secret = process.env.EMAIL_VERIFICATION_SECRET || process.env.AUTH_SECRET;
  if (!secret) return error(res, 503, "Email verification is not configured.");
  const parts = token.split(".");
  if (parts.length !== 2) return error(res, 400, "Invalid or expired verification link.");
  const [payload, signature] = parts;
  const expected = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  try {
    if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) throw new Error("bad signature");
  } catch { return error(res, 400, "Invalid or expired verification link."); }
  let data: { profileId: string; exp: number };
  try { data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")); } catch { return error(res, 400, "Invalid or expired verification link."); }
  if (data.exp < Date.now()) return error(res, 400, "Invalid or expired verification link.");
  const result = await execute("UPDATE student_profiles SET email_verified = 1, updated_at = UTC_TIMESTAMP() WHERE id = ?", [data.profileId]);
  if (!(result as any)[0]?.affectedRows) return error(res, 404, "Verification record not found.");
  json(res, 200, { message: "Email verified successfully." });
}

async function register(req: VercelRequest, res: VercelResponse) {
  if (!sensitiveRateLimit(req, "register")) return error(res, 429, "Too many registration attempts. Please try again later.");
  const data = body(req);
  const email = String(data.email || "").trim().toLowerCase();
  const password = String(data.password || "");
  const fullName = String(data.fullName || "").trim();
  const facultyId = data.facultyId || null;
  const departmentId = data.departmentId || null;
  const level = String(data.academicLevel || "").trim();
  if (!email || !password || !fullName || !facultyId || !departmentId) return error(res, 400, "Name, email, password, faculty, and department are required.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return error(res, 400, "Enter a valid email address.");
  if (!passwordValid(password)) return error(res, 400, "Password must be at least 8 characters and include a letter and number.");
  const existing = await query<any[]>("SELECT id FROM users WHERE LOWER(email) = ? LIMIT 1", [email]);
  if (existing.length) return error(res, 400, "An account with this email already exists.");
  const faculty = await query<any[]>("SELECT id FROM faculties WHERE id = ? AND status = 'active' LIMIT 1", [facultyId]);
  const department = await query<any[]>("SELECT id FROM departments WHERE id = ? AND faculty_id = ? AND status = 'active' LIMIT 1", [departmentId, facultyId]);
  if (!faculty.length || !department.length) return error(res, 400, "Select a valid faculty and department.");
  const connection = await (await import("./db")).getPool().getConnection();
  try {
    await connection.beginTransaction();
    const userId = uuid();
    const profileId = uuid();
    await connection.execute("INSERT INTO users (id, email, password_hash, is_staff, is_superuser, is_active) VALUES (?, ?, ?, 0, 0, 1)", [userId, email, await hashPassword(password)]);
    await connection.execute("INSERT INTO student_profiles (id, user_id, full_name, role, status, email_verified, faculty_id, department_id, academic_level) VALUES (?, ?, ?, 'student', 'active', 0, ?, ?, ?)", [profileId, userId, fullName, facultyId, departmentId, level]);
    await connection.commit();
    const secret = process.env.EMAIL_VERIFICATION_SECRET || process.env.AUTH_SECRET || "";
    const payload = Buffer.from(JSON.stringify({ profileId, exp: Date.now() + 24 * 60 * 60 * 1000 })).toString("base64url");
    const token = `${payload}.${crypto.createHmac("sha256", secret).update(payload).digest("base64url")}`;
    await audit({ id: userId, email, isStaff: false, role: "student", status: "active", facultyId, departmentId, academicLevel: level, emailVerified: false }, "student.register", "student_profile", profileId, { email });
    json(res, 200, { message: "Registration successful. Verify your email before protected access.", verificationRequired: true, verificationToken: token, user: { id: userId, email } });
  } catch (cause) {
    await connection.rollback();
    console.error("Registration failed", cause instanceof Error ? cause.message : "unknown");
    error(res, 500, "Registration could not be completed.");
  } finally { connection.release(); }
}

async function login(req: VercelRequest, res: VercelResponse) {
  if (!sensitiveRateLimit(req, "login")) return error(res, 429, "Too many login attempts. Please try again later.");
  const data = body(req);
  const email = String(data.email || "").trim().toLowerCase();
  const password = String(data.password || "");
  const users = await query<any[]>("SELECT * FROM users WHERE LOWER(email) = ? LIMIT 1", [email]);
  if (!users.length || !(await verifyPassword(password, users[0].password_hash))) return error(res, 401, "Invalid email or password.");
  const profiles = await query<any[]>("SELECT * FROM student_profiles WHERE user_id = ? LIMIT 1", [users[0].id]);
  if (profiles.length && profiles[0].status === "suspended") return error(res, 403, "This account has been suspended.");
  createSession(res, users[0].id);
  await audit({ id: users[0].id, email: users[0].email, isStaff: Boolean(users[0].is_staff || users[0].is_superuser), role: profiles[0]?.role || "student", status: profiles[0]?.status || "active", facultyId: profiles[0]?.faculty_id || null, departmentId: profiles[0]?.department_id || null, academicLevel: profiles[0]?.academic_level || "", emailVerified: Boolean(profiles[0]?.email_verified) }, "auth.login", "user", users[0].id);
  json(res, 200, { message: "Logged in successfully." });
}

async function currentUser(req: VercelRequest, res: VercelResponse) {
  const user = await getSession(req);
  if (!user) return error(res, 401, "Authentication required.");
  const active = await query<any[]>("SELECT s.*, p.name AS plan_name FROM subscriptions s LEFT JOIN subscription_plans p ON p.id = s.plan_id WHERE s.owner_id = ? AND s.status = 'active' AND s.expires_at > UTC_TIMESTAMP() ORDER BY s.expires_at DESC LIMIT 1", [user.id]);
  json(res, 200, { id: user.id, email: user.email, isStaff: user.isStaff, profile: user.role === "student" || user.role === "administrator" ? { fullName: (await query<any[]>("SELECT full_name FROM student_profiles WHERE user_id = ? LIMIT 1", [user.id]))[0]?.full_name || "", role: user.role, status: user.status, emailVerified: user.emailVerified, facultyId: user.facultyId, departmentId: user.departmentId, academicLevel: user.academicLevel } : null, subscription: active.length ? { id: active[0].id, status: active[0].status, scope: active[0].scope_snapshot, expiresAt: iso(active[0].expires_at) } : null });
}

async function plans(req: VercelRequest, res: VercelResponse) {
  const user = await getSession(req);
  if (!user) return error(res, 401, "Authentication required.");
  if (!user.isStaff && (!user.status || user.status !== "active" || !user.departmentId || !user.facultyId)) return error(res, 403, "An active faculty and department assignment is required to subscribe.");
  let plans: any[];
  if (user.isStaff) plans = await query<any[]>("SELECT * FROM subscription_plans WHERE is_published = 1 ORDER BY price");
  else {
    const departments = await query<any[]>("SELECT d.*, f.name AS faculty_name FROM departments d JOIN faculties f ON f.id = d.faculty_id WHERE d.id = ? LIMIT 1", [user.departmentId]);
    if (!departments.length) return error(res, 400, "Assigned department was not found.");
    let planRows = await query<any[]>("SELECT * FROM subscription_plans WHERE category = 'student_monthly_department' AND scope = 'department' AND department_id = ? LIMIT 1", [user.departmentId]);
    if (!planRows.length) {
      const id = uuid();
      await execute("INSERT INTO subscription_plans (id, name, category, description, price, currency, duration_days, scope, faculty_id, department_id, is_published) VALUES (?, ?, 'student_monthly_department', 'One month (30 days) of verified PDF access for your assigned department.', 1000.00, 'NGN', 30, 'department', ?, ?, 1)", [id, `${departments[0].name} Monthly Access`, departments[0].faculty_id, user.departmentId]);
      planRows = await query<any[]>("SELECT * FROM subscription_plans WHERE id = ?", [id]);
    } else if (!planRows[0].is_published) {
      await execute("UPDATE subscription_plans SET is_published = 1, updated_at = UTC_TIMESTAMP() WHERE id = ?", [planRows[0].id]);
      planRows[0].is_published = 1;
    }
    plans = planRows;
  }
  json(res, 200, { plans: plans.map((x) => ({ id: x.id, name: x.name, category: x.category, description: x.description || "", price: String(x.price), currency: x.currency, durationDays: x.duration_days, scope: x.scope, facultyId: x.faculty_id || null, departmentId: x.department_id || null })) });
}

async function subscriptionStatus(req: VercelRequest, res: VercelResponse) {
  const user = await getSession(req);
  if (!user) return error(res, 401, "Authentication required.");
  await execute("UPDATE subscriptions SET status = 'expired', updated_at = UTC_TIMESTAMP() WHERE owner_id = ? AND status = 'active' AND expires_at <= UTC_TIMESTAMP()", [user.id]);
  const subscriptions = await query<any[]>("SELECT s.*, p.name AS plan_name FROM subscriptions s JOIN subscription_plans p ON p.id = s.plan_id WHERE s.owner_id = ? ORDER BY s.created_at DESC", [user.id]);
  const active = subscriptions.find((x) => x.status === "active" && x.expires_at && new Date(x.expires_at).getTime() > Date.now());
  json(res, 200, { active: active ? { id: active.id, plan: active.plan_name, expiresAt: iso(active.expires_at) } : null, subscriptions: subscriptions.map((x) => ({ id: x.id, plan: x.plan_name, status: x.status, scope: x.scope_snapshot, startedAt: iso(x.started_at), expiresAt: iso(x.expires_at) })) });
}

async function hasSubscription(user: SessionUser, courseId: string) {
  if (user.isStaff) return true;
  const course = await query<any[]>("SELECT faculty_id, department_id FROM courses WHERE id = ? LIMIT 1", [courseId]);
  if (!course.length) return false;
  const rows = await query<any[]>("SELECT scope_snapshot, faculty_snapshot_id, department_snapshot_id FROM subscriptions WHERE owner_id = ? AND status = 'active' AND expires_at > UTC_TIMESTAMP()", [user.id]);
  return rows.some((x) => x.scope_snapshot === "institution" || (x.scope_snapshot === "faculty" && x.faculty_snapshot_id === course[0].faculty_id) || (x.scope_snapshot === "department" && x.department_snapshot_id === course[0].department_id));
}

async function signedResource(req: VercelRequest, res: VercelResponse) {
  const user = await getSession(req);
  if (!user) return error(res, 401, "Authentication required.");
  const resourceId = routeFrom(req).split("/").at(-2);
  const rows = await query<any[]>("SELECT r.*, c.faculty_id, c.department_id FROM academic_resources r JOIN course_offerings o ON o.id = r.offering_id JOIN courses c ON c.id = o.course_id WHERE r.id = ? LIMIT 1", [resourceId]);
  if (!rows.length) return error(res, 404, "Resource not found.");
  const resource = rows[0];
  if (!user.isStaff) {
    if (!user.facultyId || !user.departmentId || resource.faculty_id !== user.facultyId || resource.department_id !== user.departmentId) return error(res, 403, "This PDF is outside your assigned department.");
    if (resource.publication_status !== "published" || resource.verification_status !== "verified") return error(res, 403, "This resource is not publicly available.");
    if (!(await hasSubscription(user, await (async () => { const c = await query<any[]>("SELECT c.id FROM courses c JOIN course_offerings o ON o.course_id = c.id WHERE o.id = ? LIMIT 1", [resource.offering_id]); return c[0]?.id || ""; })()))) return error(res, 403, "Pay the N1,000 monthly subscription to view or download PDFs.");
  }
  if (!resource.storage_key) return error(res, 404, "The PDF file is unavailable.");
  try {
    const url = await signedPdfUrl(resource.storage_key, 300);
    await audit(user, "resource.download_authorized", "academic_resource", resource.id, { fileName: resource.file_name });
    json(res, 200, { url, expiresIn: 300 });
  } catch (cause) {
    console.error("Signed URL failed", cause instanceof Error ? cause.message : "unknown");
    error(res, 503, "Object storage is not configured.");
  }
}

async function adminData(req: VercelRequest, res: VercelResponse) {
  const user = await isAdmin(req);
  if (!user) return error(res, 403, "Administrator access required.");
  const [faculties, departments, sessions, courses, offerings, resources] = await Promise.all([
    query<any[]>("SELECT * FROM faculties ORDER BY name"), query<any[]>("SELECT * FROM departments ORDER BY name"), query<any[]>("SELECT * FROM academic_sessions ORDER BY name"), query<any[]>("SELECT * FROM courses ORDER BY code"), query<any[]>("SELECT * FROM course_offerings ORDER BY created_at"), query<any[]>("SELECT * FROM academic_resources ORDER BY created_at DESC"),
  ]);
  json(res, 200, { faculties: await Promise.all(faculties.map(facultyPayload)), departments: await Promise.all(departments.map(departmentPayload)), sessions: await Promise.all(sessions.map(sessionPayload)), courses: await Promise.all(courses.map(coursePayload)), offerings: await Promise.all(offerings.map(offeringPayload)), resources: await Promise.all(resources.map(resourcePayload)), settings: await settingsPayload() });
}

async function parseUpload(req: VercelRequest): Promise<{ fields: Record<string, string>; file?: { filename: string; mime: string; size: number; buffer: Buffer } }> {
  return new Promise((resolve, reject) => {
    const fields: Record<string, string> = {};
    let file: { filename: string; mime: string; size: number; buffer: Buffer } | undefined;
    const chunks: Buffer[] = [];
    const busboy = Busboy({ headers: req.headers as any, limits: { fileSize: Number(process.env.MAX_UPLOAD_SIZE_MB || 25) * 1024 * 1024, files: 1 } });
    busboy.on("field", (name, value) => { fields[name] = value; });
    busboy.on("file", (_name, stream, info) => {
      stream.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      stream.on("limit", () => reject(new Error("The uploaded file exceeds the configured size limit.")));
      stream.on("end", () => { file = { filename: info.filename, mime: info.mimeType, size: chunks.reduce((n, c) => n + c.length, 0), buffer: Buffer.concat(chunks) }; });
    });
    busboy.on("finish", () => resolve({ fields, file }));
    busboy.on("error", reject);
    if (Buffer.isBuffer(req.body)) req.pipe(busboy); else {
      req.body ? busboy.end(Buffer.isBuffer(req.body) ? req.body : Buffer.from(typeof req.body === "string" ? req.body : JSON.stringify(req.body))) : busboy.end();
    }
  });
}

async function uploadResource(req: VercelRequest, res: VercelResponse) {
  const user = await isAdmin(req);
  if (!user) return error(res, 403, "Administrator access required.");
  let parsed;
  try { parsed = await parseUpload(req); } catch (cause) { return error(res, 400, cause instanceof Error ? cause.message : "Invalid upload."); }
  const { fields, file } = parsed;
  if (!file || !fields.offeringId) return error(res, 400, "A PDF file and offering are required.");
  if (!file.filename.toLowerCase().endsWith(".pdf") || file.mime !== "application/pdf") return error(res, 400, "Only PDF files are accepted.");
  const offerings = await query<any[]>("SELECT id FROM course_offerings WHERE id = ? LIMIT 1", [fields.offeringId]);
  if (!offerings.length) return error(res, 404, "Offering not found.");
  const id = fields.resourceId || uuid();
  const existing = await query<any[]>("SELECT id, storage_key FROM academic_resources WHERE id = ? LIMIT 1", [id]);
  if (fields.resourceId && !existing.length) return error(res, 404, "Resource not found.");
  const key = `academic-resources/${id}/${crypto.randomUUID()}-${file.filename.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
  try { await putPdf(key, file.buffer); } catch (cause) { console.error("Upload failed", cause instanceof Error ? cause.message : "unknown"); return error(res, 503, "Object storage is not configured."); }
  const title = fields.title || file.filename;
  const category = fields.category || "other";
  const publicationYear = fields.publicationYear ? Number(fields.publicationYear) : null;
  const publicationStatus = fields.publicationStatus || (existing[0]?.id ? "draft" : "draft");
  const verificationStatus = fields.verificationStatus || (existing[0]?.id ? "unverified" : "unverified");
  if (existing.length) {
    await execute("UPDATE academic_resources SET offering_id=?, title=?, category=?, description=?, publication_year=?, file_name=?, file_size=?, storage_key=?, publication_status=?, verification_status=?, uploaded_by_id=?, updated_at=UTC_TIMESTAMP() WHERE id=?", [fields.offeringId, title, category, fields.description || "", publicationYear, file.filename, file.size, key, publicationStatus, verificationStatus, user.id, id]);
  } else {
    await execute("INSERT INTO academic_resources (id, offering_id, title, category, description, publication_year, file_name, file_size, storage_key, publication_status, verification_status, uploaded_by_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [id, fields.offeringId, title, category, fields.description || "", publicationYear, file.filename, file.size, key, publicationStatus, verificationStatus, user.id]);
  }
  if (existing.length && existing[0].storage_key && existing[0].storage_key !== key) {
    try { await deletePdf(existing[0].storage_key); } catch {}
  }
  const rows = await query<any[]>("SELECT * FROM academic_resources WHERE id = ?", [id]);
  await audit(user, existing.length ? "resource.update" : "resource.upload", "academic_resource", id, { fileName: file.filename });
  json(res, 200, await resourcePayload(rows[0]));
}

async function saveEntity(req: VercelRequest, res: VercelResponse) {
  const user = await isAdmin(req);
  if (!user) return error(res, 403, "Administrator access required.");
  const route = routeFrom(req);
  const entity = route.split("/").at(-1);
  const data = body(req);
  const id = data.id || uuid();
  try {
    if (entity === "faculties") {
      const name = String(data.name || "").trim();
      if (!name) return error(res, 400, "Name is required.");
      if (data.id) await execute("UPDATE faculties SET name=?, description=?, status=?, updated_at=UTC_TIMESTAMP() WHERE id=?", [name, data.description || "", data.status || "active", data.id]);
      else await execute("INSERT INTO faculties (id, name, description, status) VALUES (?, ?, ?, ?)", [id, name, data.description || "", data.status || "active"]);
      const row = (await query<any[]>("SELECT * FROM faculties WHERE id=?", [id]))[0]; return json(res, 200, await facultyPayload(row));
    }
    if (entity === "departments") {
      if (data.id) await execute("UPDATE departments SET faculty_id=?, name=?, abbreviation=?, description=?, status=?, updated_at=UTC_TIMESTAMP() WHERE id=?", [data.facultyId, String(data.name || "").trim(), data.abbreviation || "", data.description || data.programmeInfo || "", data.status || "active", data.id]);
      else await execute("INSERT INTO departments (id, faculty_id, name, abbreviation, description, status) VALUES (?, ?, ?, ?, ?, ?)", [id, data.facultyId, String(data.name || "").trim(), data.abbreviation || "", data.description || data.programmeInfo || "", data.status || "active"]);
      const row = (await query<any[]>("SELECT * FROM departments WHERE id=?", [id]))[0]; return json(res, 200, await departmentPayload(row));
    }
    if (entity === "sessions") {
      if (data.id) await execute("UPDATE academic_sessions SET name=?, status=?, updated_at=UTC_TIMESTAMP() WHERE id=?", [String(data.name || "").trim(), data.status || "active", data.id]);
      else await execute("INSERT INTO academic_sessions (id, name, status) VALUES (?, ?, ?)", [id, String(data.name || "").trim(), data.status || "active"]);
      const row = (await query<any[]>("SELECT * FROM academic_sessions WHERE id=?", [id]))[0]; return json(res, 200, await sessionPayload(row));
    }
    if (entity === "courses") {
      if (data.id) await execute("UPDATE courses SET code=?, title=?, faculty_id=?, department_id=?, description=?, status=?, updated_at=UTC_TIMESTAMP() WHERE id=?", [String(data.code || "").trim(), String(data.title || "").trim(), data.facultyId, data.departmentId, data.description || "", data.status || "active", data.id]);
      else await execute("INSERT INTO courses (id, code, title, faculty_id, department_id, description, status) VALUES (?, ?, ?, ?, ?, ?, ?)", [id, String(data.code || "").trim(), String(data.title || "").trim(), data.facultyId, data.departmentId, data.description || "", data.status || "active"]);
      const row = (await query<any[]>("SELECT * FROM courses WHERE id=?", [id]))[0]; return json(res, 200, await coursePayload(row));
    }
    if (entity === "resources") {
      const existing = await query<any[]>("SELECT * FROM academic_resources WHERE id=? LIMIT 1", [data.id]);
      if (!existing.length) return error(res, 404, "Resource not found.");
      await execute("UPDATE academic_resources SET title=?, category=?, description=?, publication_year=?, publication_status=?, verification_status=?, updated_at=UTC_TIMESTAMP() WHERE id=?", [data.title ?? existing[0].title, data.category ?? existing[0].category, data.description ?? existing[0].description, data.publicationYear || existing[0].publication_year, data.publicationStatus ?? existing[0].publication_status, data.verificationStatus ?? existing[0].verification_status, data.id]);
      const row = (await query<any[]>("SELECT * FROM academic_resources WHERE id=?", [data.id]))[0]; await audit(user, "resource.update", "academic_resource", data.id); return json(res, 200, await resourcePayload(row));
    }
    if (entity === "settings") {
      await execute("INSERT INTO platform_settings (id, singleton, site_name, contact_email, contact_phone, address, privacy_text, copyright_text, levels, semesters, max_file_size_mb) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE site_name=VALUES(site_name), contact_email=VALUES(contact_email), contact_phone=VALUES(contact_phone), address=VALUES(address), privacy_text=VALUES(privacy_text), copyright_text=VALUES(copyright_text), levels=VALUES(levels), semesters=VALUES(semesters), max_file_size_mb=VALUES(max_file_size_mb), updated_at=UTC_TIMESTAMP()", [uuid(), data.siteName || "NSUK Edu-Archive", data.contactEmail || "", data.contactPhone || "", data.address || "", data.privacyText || "", data.copyrightText || "", JSON.stringify(data.levels || ["100", "200", "300", "400", "500"]), JSON.stringify(data.semesters || ["First semester", "Second semester"]), Number(data.maxFileSizeMb || 25)]);
      await audit(user, "settings.update", "platform_settings", "1"); return json(res, 200, await settingsPayload());
    }
    return error(res, 400, "Unknown entity.");
  } catch (cause) { console.error("Save failed", cause instanceof Error ? cause.message : "unknown"); return error(res, 400, "The record could not be saved."); }
}

async function removeEntity(req: VercelRequest, res: VercelResponse) {
  const user = await isAdmin(req);
  if (!user) return error(res, 403, "Administrator access required.");
  const parts = routeFrom(req).split("/");
  const entity = parts.at(-2);
  const id = parts.at(-1);
  const tables: Record<string, string> = { faculties: "faculties", departments: "departments", sessions: "academic_sessions", courses: "courses", resources: "academic_resources" };
  const table = entity ? tables[entity] : undefined;
  if (!table) return error(res, 400, "Unknown entity.");
  const idColumn = table === "academic_sessions" ? "id" : "id";
  const exists = await query<any[]>(`SELECT id FROM ${table} WHERE ${idColumn}=? LIMIT 1`, [id]);
  if (!exists.length) return error(res, 404, "Record not found.");
  const archive = body(req).action === "archive" || req.method === "POST";
  if (archive) {
    if (table === "academic_resources") await execute("UPDATE academic_resources SET publication_status='archived', updated_at=UTC_TIMESTAMP() WHERE id=?", [id]);
    else await execute(`UPDATE ${table} SET status='archived', updated_at=UTC_TIMESTAMP() WHERE id=?`, [id]);
  } else if (table === "academic_resources") {
    const row = (await query<any[]>("SELECT storage_key FROM academic_resources WHERE id=?", [id]))[0];
    await execute("DELETE FROM academic_resources WHERE id=?", [id]);
    if (row?.storage_key) try { await deletePdf(row.storage_key); } catch {}
  } else await execute(`DELETE FROM ${table} WHERE id=?`, [id]);
  await audit(user, `${entity}.remove`, entity || table, id || "");
  json(res, 200, { message: "Removed successfully." });
}

async function courseOffering(req: VercelRequest, res: VercelResponse) {
  const user = await isAdmin(req);
  if (!user) return error(res, 403, "Administrator access required.");
  const data = body(req);
  const courseData = data.course; const offeringData = data.offering;
  if (!courseData || !offeringData) return error(res, 400, "Course and offering data are required.");
  const courseId = courseData.id || uuid();
  const offeringId = offeringData.id || uuid();
  const connection = await (await import("./db")).getPool().getConnection();
  try {
    await connection.beginTransaction();
    if (courseData.id) await connection.execute("UPDATE courses SET code=?, title=?, faculty_id=?, department_id=?, description=?, status=?, updated_at=UTC_TIMESTAMP() WHERE id=?", [String(courseData.code || "").trim(), String(courseData.title || "").trim(), courseData.facultyId, courseData.departmentId, courseData.description || "", courseData.status || "active", courseId]);
    else await connection.execute("INSERT INTO courses (id, code, title, faculty_id, department_id, description, status) VALUES (?, ?, ?, ?, ?, ?, ?)", [courseId, String(courseData.code || "").trim(), String(courseData.title || "").trim(), courseData.facultyId, courseData.departmentId, courseData.description || "", courseData.status || "active"]);
    if (offeringData.id) await connection.execute("UPDATE course_offerings SET course_id=?, academic_session_id=?, level=?, semester=?, credit_units=?, publication_status=?, updated_at=UTC_TIMESTAMP() WHERE id=?", [courseId, offeringData.academicSessionId, offeringData.level || "", offeringData.semester || "", offeringData.creditUnits || null, offeringData.publicationStatus || "draft", offeringId]);
    else await connection.execute("INSERT INTO course_offerings (id, course_id, academic_session_id, level, semester, credit_units, publication_status) VALUES (?, ?, ?, ?, ?, ?, ?)", [offeringId, courseId, offeringData.academicSessionId, offeringData.level || "", offeringData.semester || "", offeringData.creditUnits || null, offeringData.publicationStatus || "draft"]);
    await connection.commit();
  } catch (cause) { await connection.rollback(); console.error("Course offering failed", cause instanceof Error ? cause.message : "unknown"); connection.release(); return error(res, 400, "The course offering could not be saved."); }
  connection.release();
  const course = (await query<any[]>("SELECT * FROM courses WHERE id=?", [courseId]))[0];
  const offering = (await query<any[]>("SELECT * FROM course_offerings WHERE id=?", [offeringId]))[0];
  await audit(user, "course_offering.save", "course_offering", offeringId);
  json(res, 200, { course: await coursePayload(course), offering: await offeringPayload(offering) });
}

async function importCourses(req: VercelRequest, res: VercelResponse) {
  const user = await isAdmin(req);
  if (!user) return error(res, 403, "Administrator access required.");
  const rows = body(req).rows;
  if (!Array.isArray(rows)) return error(res, 400, "Rows are required.");
  const results: any[] = [];
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index] || {};
    try {
      const facultyName = String(row.faculty || "").trim();
      let faculty = (await query<any[]>("SELECT * FROM faculties WHERE name=? LIMIT 1", [facultyName]))[0];
      if (!faculty) { const id = uuid(); await execute("INSERT INTO faculties (id, name, status) VALUES (?, ?, 'active')", [id, facultyName]); faculty = (await query<any[]>("SELECT * FROM faculties WHERE id=?", [id]))[0]; }
      let department = (await query<any[]>("SELECT * FROM departments WHERE faculty_id=? AND name=? LIMIT 1", [faculty.id, String(row.department || "").trim()]))[0];
      if (!department) { const id = uuid(); await execute("INSERT INTO departments (id, faculty_id, name, status) VALUES (?, ?, ?, 'active')", [id, faculty.id, String(row.department || "").trim()]); department = (await query<any[]>("SELECT * FROM departments WHERE id=?", [id]))[0]; }
      let session = (await query<any[]>("SELECT * FROM academic_sessions WHERE name=? LIMIT 1", [String(row.academic_session || "").trim()]))[0];
      if (!session) { const id = uuid(); await execute("INSERT INTO academic_sessions (id, name, status) VALUES (?, ?, 'active')", [id, String(row.academic_session || "").trim()]); session = (await query<any[]>("SELECT * FROM academic_sessions WHERE id=?", [id]))[0]; }
      let course = (await query<any[]>("SELECT * FROM courses WHERE department_id=? AND code=? LIMIT 1", [department.id, String(row.course_code || "").trim()]))[0];
      if (!course) { const id = uuid(); await execute("INSERT INTO courses (id, code, title, faculty_id, department_id, description, status) VALUES (?, ?, ?, ?, ?, ?, 'active')", [id, String(row.course_code || "").trim(), row.course_title || "", faculty.id, department.id, row.description || ""]); course = (await query<any[]>("SELECT * FROM courses WHERE id=?", [id]))[0]; }
      else await execute("UPDATE courses SET title=?, faculty_id=?, description=?, status=?, updated_at=UTC_TIMESTAMP() WHERE id=?", [row.course_title || course.title, faculty.id, row.description || "", row.course_status === "archived" ? "archived" : "active", course.id]);
      let offering = (await query<any[]>("SELECT * FROM course_offerings WHERE course_id=? AND academic_session_id=? AND level=? AND semester=? LIMIT 1", [course.id, session.id, row.level || "", row.semester || ""]))[0];
      if (!offering) { const id = uuid(); await execute("INSERT INTO course_offerings (id, course_id, academic_session_id, level, semester, credit_units, publication_status) VALUES (?, ?, ?, ?, ?, ?, ?)", [id, course.id, session.id, row.level || "", row.semester || "", row.credit_units ? Number(row.credit_units) : null, row.publication_status || "draft"]); }
      else await execute("UPDATE course_offerings SET credit_units=?, publication_status=?, updated_at=UTC_TIMESTAMP() WHERE id=?", [row.credit_units ? Number(row.credit_units) : null, row.publication_status || offering.publication_status, offering.id]);
      results.push({ row: index + 2, success: true });
    } catch (cause) { results.push({ row: index + 2, success: false, error: cause instanceof Error ? cause.message : "Could not import row." }); }
  }
  await audit(user, "courses.import", "course", "");
  json(res, 200, { results });
}

async function checkout(req: VercelRequest, res: VercelResponse) {
  const user = await getSession(req);
  if (!user) return error(res, 401, "Authentication required.");
  const planId = routeFrom(req).split("/").at(-1);
  const plans = await query<any[]>("SELECT * FROM subscription_plans WHERE id=? AND is_published=1 LIMIT 1", [planId]);
  if (!plans.length) return error(res, 404, "Subscription plan is not available.");
  const plan = plans[0];
  if (!user.isStaff && (user.status !== "active" || !user.departmentId || !user.facultyId || plan.category !== "student_monthly_department")) return error(res, 403, "An active student department assignment is required.");
  if (plan.scope === "faculty" && (!plan.faculty_id || plan.faculty_id !== user.facultyId)) return error(res, 400, "This plan is not valid for your faculty.");
  if (plan.scope === "department" && (!plan.department_id || plan.department_id !== user.departmentId)) return error(res, 400, "This plan is not valid for your department.");
  if (!user.isStaff && (Number(plan.price) !== 1000 || plan.currency !== "NGN" || Number(plan.duration_days) !== 30)) return error(res, 503, "The student monthly plan is misconfigured. Contact the administrator.");
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) return error(res, 503, "Payment provider is not configured. Subscription purchases are disabled.");
  const reference = `NSUK-${crypto.randomUUID().replace(/-/g, "").toUpperCase()}`;
  const connection = await (await import("./db")).getPool().getConnection();
  try {
    await connection.beginTransaction();
    const subscriptionId = uuid();
    await connection.execute("INSERT INTO subscriptions (id, owner_id, plan_id, status, scope_snapshot, faculty_snapshot_id, department_snapshot_id, price_snapshot, currency_snapshot, payment_reference) VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)", [subscriptionId, user.id, plan.id, plan.scope, plan.faculty_id, plan.department_id, plan.price, plan.currency, reference]);
    await connection.execute("INSERT INTO payment_transactions (id, owner_id, subscription_id, provider, reference, amount, currency, status) VALUES (?, ?, ?, 'paystack', ?, ?, ?, 'pending')", [uuid(), user.id, subscriptionId, reference, plan.price, plan.currency]);
    await connection.commit();
  } catch (cause) { await connection.rollback(); connection.release(); console.error("Checkout record failed", cause instanceof Error ? cause.message : "unknown"); return error(res, 500, "Could not start subscription."); }
  connection.release();
  const origin = String(req.headers.origin || "").replace(/\/$/, "");
  const requested = String(body(req).callbackUrl || "");
  const callback = requested && origin && requested.startsWith(`${origin}/`) ? requested : process.env.PAYSTACK_CALLBACK_URL || "";
  const payload = { email: user.email, amount: String(Math.round(Number(plan.price) * 100)), currency: plan.currency, reference, callback_url: callback };
  const response = await fetch("https://api.paystack.co/transaction/initialize", { method: "POST", headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" }, body: JSON.stringify(payload), signal: AbortSignal.timeout(20000) }).catch(() => null);
  if (!response?.ok) return error(res, 502, "Could not initialize payment with the provider.");
  const payment = await response.json() as any;
  await audit(user, "payment.checkout_initialized", "subscription", reference, { reference, amount: String(plan.price) });
  json(res, 200, { authorizationUrl: payment.data.authorization_url, reference });
}

async function verifyPayment(req: VercelRequest, res: VercelResponse) {
  const user = await getSession(req);
  if (!user) return error(res, 404, "Payment not found.");
  const reference = String(body(req).reference || "");
  const payments = await query<any[]>("SELECT p.*, s.plan_id FROM payment_transactions p JOIN subscriptions s ON s.id=p.subscription_id WHERE p.reference=? AND p.owner_id=? LIMIT 1", [reference, user.id]);
  if (!payments.length) return error(res, 404, "Payment not found.");
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) return error(res, 503, "Payment provider is not configured.");
  const response = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, { headers: { Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(20000) }).catch(() => null);
  if (!response?.ok) return error(res, 502, "Could not verify payment.");
  const result = await response.json() as any;
  const data = result.data || {};
  if (data.status === "success" && Number(data.amount) === Math.round(Number(payments[0].amount) * 100) && data.currency === payments[0].currency) {
    const plans = await query<any[]>("SELECT duration_days FROM subscription_plans WHERE id=(SELECT plan_id FROM subscriptions WHERE id=?)", [payments[0].subscription_id]);
    const started = new Date();
    const expires = new Date(started.getTime() + Number(plans[0].duration_days) * 24 * 60 * 60 * 1000);
    await execute("UPDATE subscriptions SET status='active', started_at=?, expires_at=?, updated_at=UTC_TIMESTAMP() WHERE id=?", [started, expires, payments[0].subscription_id]);
    await execute("UPDATE payment_transactions SET status='successful', provider_payload=?, updated_at=UTC_TIMESTAMP() WHERE id=?", [JSON.stringify(data), payments[0].id]);
    json(res, 200, { status: "active", expiresAt: expires.toISOString() });
  } else return error(res, 402, "Payment verification failed.");
}

async function paystackWebhook(req: VercelRequest, res: VercelResponse) {
  const secret = process.env.PAYSTACK_SECRET_KEY || "";
  const signature = String(req.headers["x-paystack-signature"] || "");
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || {}));
  const expected = crypto.createHmac("sha512", secret).update(raw).digest("hex");
  if (!secret || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return error(res, 401, "Invalid signature.");
  const payload = body(req); const event = String(payload.event || "unknown"); const data = payload.data || {};
  const reference = String(data.reference || "");
  const eventId = `${event}:${reference}:${data.id || ""}`;
  const existing = await query<any[]>("SELECT * FROM payment_webhook_events WHERE provider='paystack' AND event_id=? LIMIT 1", [eventId]);
  if (existing.length && existing[0].processed) return json(res, 200, { status: "already_processed" });
  if (!existing.length) await execute("INSERT INTO payment_webhook_events (id, provider, event_id, reference, payload) VALUES (?, 'paystack', ?, ?, ?)", [uuid(), eventId, reference, JSON.stringify(payload)]);
  const payments = await query<any[]>("SELECT p.*, s.plan_id FROM payment_transactions p JOIN subscriptions s ON s.id=p.subscription_id WHERE p.reference=? LIMIT 1", [reference]);
  if (!payments.length) { await execute("UPDATE payment_webhook_events SET processed=1 WHERE provider='paystack' AND event_id=?", [eventId]); return error(res, 404, "Unknown payment reference."); }
  const payment = payments[0];
  if (event === "charge.success") {
    const verify = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, { headers: { Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(20000) }).catch(() => null);
    if (!verify?.ok) return error(res, 502, "Could not verify transaction.");
    const verified = await verify.json() as any;
    const details = verified.data || {};
    const amountOk = Number(details.amount) === Math.round(Number(payment.amount) * 100);
    if (details.status === "success" && details.currency === payment.currency && amountOk) {
      const plan = (await query<any[]>("SELECT duration_days FROM subscription_plans WHERE id=?", [payment.plan_id]))[0];
      const started = new Date();
      await execute("UPDATE subscriptions SET status='active', started_at=?, expires_at=?, updated_at=UTC_TIMESTAMP() WHERE id=?", [started, new Date(started.getTime() + Number(plan.duration_days) * 24 * 60 * 60 * 1000), payment.subscription_id]);
      await execute("UPDATE payment_transactions SET status='successful', provider_payload=?, updated_at=UTC_TIMESTAMP() WHERE id=?", [JSON.stringify(details), payment.id]);
    }
  } else if (event === "charge.failed" || event === "payment.failed") {
    await execute("UPDATE payment_transactions SET status='failed', updated_at=UTC_TIMESTAMP() WHERE id=?", [payment.id]); await execute("UPDATE subscriptions SET status='failed', updated_at=UTC_TIMESTAMP() WHERE id=?", [payment.subscription_id]);
  } else if (event === "refund.processed") {
    await execute("UPDATE payment_transactions SET status='refunded', updated_at=UTC_TIMESTAMP() WHERE id=?", [payment.id]); await execute("UPDATE subscriptions SET status='revoked', updated_at=UTC_TIMESTAMP() WHERE id=?", [payment.subscription_id]);
  }
  await execute("UPDATE payment_webhook_events SET processed=1, updated_at=UTC_TIMESTAMP() WHERE provider='paystack' AND event_id=?", [eventId]);
  json(res, 200, { status: "processed" });
}

const sensitiveAttempts = new Map<string, { count: number; resetAt: number }>();

function sensitiveRateLimit(req: VercelRequest, action: string) {
  const key = `${action}:${req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown"}`;
  const now = Date.now();
  const entry = sensitiveAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    sensitiveAttempts.set(key, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return true;
  }
  if (entry.count >= 5) return false;
  entry.count += 1;
  return true;
}

export async function handleRequest(req: VercelRequest, res: VercelResponse) {
  const origin = String(req.headers.origin || "");
  const allowed = (process.env.FRONTEND_ORIGINS || "").split(",").map((x) => x.trim()).filter(Boolean);
  if (allowed.length && origin && !allowed.includes(origin)) return error(res, 403, "Origin not allowed.");
  res.setHeader("Vary", "Cookie, Origin");
  if (req.method === "OPTIONS") { res.status(204).end(); return; }
  const route = routeFrom(req);
  try {
    if (route === "/api/health") return json(res, 200, { status: "ok" });
    if (route === "/api/csrf") { const token = issueCsrf(res); return json(res, 200, { csrfToken: token }); }
    if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method || "") && !ensureCsrf(req)) return error(res, 403, "Invalid CSRF token.");
    if (route === "/api/public/data" && req.method === "GET") return publicData(req, res);
    if (route === "/api/auth/register" && req.method === "POST") {
      if (!sensitiveRateLimit(req, "register")) return error(res, 429, "Too many registration attempts. Please try again later.");
      return register(req, res);
    }
    if (route === "/api/auth/login" && req.method === "POST") {
      if (!sensitiveRateLimit(req, "login")) return error(res, 429, "Too many login attempts. Please try again later.");
      return login(req, res);
    }
    if (route === "/api/auth/logout" && req.method === "POST") { const user = await getSession(req); if (user) await audit(user, "auth.logout", "user", user.id); clearSession(res); return json(res, 200, { message: "Logged out." }); }
    if (route === "/api/auth/me" && req.method === "GET") return currentUser(req, res);
    if (route === "/api/auth/verify-email" && req.method === "POST") return verifyEmail(req, res);
    if (route === "/api/plans" && req.method === "GET") return plans(req, res);
    if (route === "/api/subscriptions" && req.method === "GET") return subscriptionStatus(req, res);
    if (route.startsWith("/api/subscriptions/checkout/") && req.method === "POST") return checkout(req, res);
    if (route === "/api/payments/verify" && req.method === "POST") return verifyPayment(req, res);
    if (route === "/api/payments/paystack/webhook" && req.method === "POST") return paystackWebhook(req, res);
    if (route === "/api/admin/data" && req.method === "GET") return adminData(req, res);
    if (route.startsWith("/api/admin/save/") && req.method === "POST") return saveEntity(req, res);
    if (route.startsWith("/api/admin/remove/") && ["POST", "DELETE"].includes(req.method || "")) return removeEntity(req, res);
    if (route === "/api/admin/course-offering" && req.method === "POST") return courseOffering(req, res);
    if (route === "/api/admin/upload" && req.method === "POST") return uploadResource(req, res);
    if (route === "/api/admin/import-courses" && req.method === "POST") return importCourses(req, res);
    if (route.startsWith("/api/resources/") && route.endsWith("/signed-url") && req.method === "GET") return signedResource(req, res);
    if (route.startsWith("/api/resources/") && route.endsWith("/download") && req.method === "GET") return signedResource(req, res);
    return error(res, 404, "API route not found.");
  } catch (cause) {
    console.error("API request failed", cause instanceof Error ? cause.message : "unknown");
    if (String(cause).includes("MySQL environment variables") || String(cause).includes("ECONN") || String(cause).includes("Access denied") ) return error(res, 503, "Database is unavailable.");
    return error(res, 500, "The request could not be completed.");
  }
}
