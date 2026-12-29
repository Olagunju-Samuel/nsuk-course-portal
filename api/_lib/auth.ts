import crypto from "node:crypto";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { query } from "./db";

const SESSION_COOKIE = "nsuk_session";
const CSRF_COOKIE = "nsuk_csrf";

export type SessionUser = {
  id: string;
  email: string;
  isStaff: boolean;
  role: "student" | "administrator";
  status: string;
  facultyId: string | null;
  departmentId: string | null;
  academicLevel: string;
  emailVerified: boolean;
};

function secret() {
  const value = process.env.AUTH_SECRET;
  if (!value) throw new Error("AUTH_SECRET is not configured");
  return value;
}

function cookieHeader(req: VercelRequest, name: string) {
  const raw = req.headers.cookie || "";
  for (const part of raw.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return "";
}

function sign(value: string) {
  return crypto.createHmac("sha256", secret()).update(value).digest("base64url");
}

export function setCookie(res: VercelResponse, name: string, value: string, options: { httpOnly?: boolean; maxAge?: number } = {}) {
  const secure = process.env.COOKIE_SECURE === "true" || process.env.VERCEL === "1";
  const sameSite = process.env.COOKIE_SAMESITE || "lax";
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=/`, `SameSite=${sameSite}`, `Max-Age=${options.maxAge ?? 60 * 60 * 24 * 7}`];
  if (secure) parts.push("Secure");
  if (options.httpOnly !== false) parts.push("HttpOnly");
  res.setHeader("Set-Cookie", parts.join("; "));
}

export function clearSession(res: VercelResponse) {
  const secure = process.env.COOKIE_SECURE === "true" || process.env.VERCEL === "1";
  const sameSite = process.env.COOKIE_SAMESITE || "lax";
  res.setHeader("Set-Cookie", `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=0${secure ? "; Secure" : ""}`);
}

export function createSession(res: VercelResponse, userId: string) {
  const payload = Buffer.from(JSON.stringify({ userId, exp: Date.now() + 7 * 24 * 60 * 60 * 1000 })).toString("base64url");
  setCookie(res, SESSION_COOKIE, `${payload}.${sign(payload)}`, { httpOnly: true, maxAge: 60 * 60 * 24 * 7 });
}

export async function getSession(req: VercelRequest): Promise<SessionUser | null> {
  const cookie = cookieHeader(req, SESSION_COOKIE);
  if (!cookie) return null;
  const dot = cookie.lastIndexOf(".");
  if (dot < 0) return null;
  const payload = cookie.slice(0, dot);
  const signature = cookie.slice(dot + 1);
  const expectedSignature = sign(payload);
  const suppliedBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expectedSignature);
  if (suppliedBuffer.length !== expectedBuffer.length) return null;
  if (!crypto.timingSafeEqual(suppliedBuffer, expectedBuffer)) return null;
  let data: { userId: string; exp: number };
  try {
    data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!data.userId || data.exp < Date.now()) return null;
  const rows = await query<any[]>(
    `SELECT u.id, u.email, u.is_staff, p.role, p.status, p.faculty_id, p.department_id,
            p.academic_level, p.email_verified
       FROM users u LEFT JOIN student_profiles p ON p.user_id = u.id
      WHERE u.id = ? AND u.is_active = 1 LIMIT 1`,
    [data.userId],
  );
  if (!rows.length) return null;
  const row = rows[0];
  return {
    id: row.id,
    email: row.email,
    isStaff: Boolean(row.is_staff) || row.role === "administrator",
    role: row.role || "student",
    status: row.status || "active",
    facultyId: row.faculty_id || null,
    departmentId: row.department_id || null,
    academicLevel: row.academic_level || "",
    emailVerified: Boolean(row.email_verified),
  };
}

export function ensureCsrf(req: VercelRequest) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method || "GET")) return true;
  const supplied = String(req.headers["x-csrftoken"] || "");
  const cookie = cookieHeader(req, CSRF_COOKIE);
  if (!supplied || !cookie) return false;
  const suppliedBuffer = Buffer.from(supplied);
  const cookieBuffer = Buffer.from(cookie);
  return suppliedBuffer.length === cookieBuffer.length && crypto.timingSafeEqual(suppliedBuffer, cookieBuffer);
}

export function issueCsrf(res: VercelResponse) {
  const token = crypto.randomBytes(32).toString("base64url");
  setCookie(res, CSRF_COOKIE, token, { httpOnly: false, maxAge: 60 * 60 * 24 });
  return token;
}

export async function hashPassword(password: string) {
  const bcrypt = await import("bcryptjs");
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password: string, encoded: string) {
  if (encoded.startsWith("pbkdf2_sha256$")) {
    const [, iterationsText, salt, digest] = encoded.split("$");
    const iterations = Number(iterationsText);
    if (!iterations || !salt || !digest) return false;
    const check = crypto.pbkdf2Sync(password, salt, iterations, 32, "sha256").toString("base64");
    return crypto.timingSafeEqual(Buffer.from(check), Buffer.from(digest));
  }
  const bcrypt = await import("bcryptjs");
  return bcrypt.compare(password, encoded);
}

export function passwordValid(password: string) {
  if (password.length < 8) return false;
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) return false;
  return true;
}
