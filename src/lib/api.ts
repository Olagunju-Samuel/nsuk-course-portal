const API_BASE = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");
let csrfToken = "";

async function readJson(response: Response) {
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    throw new Error(`API unavailable (${response.status})`);
  }
  const body = await response.json();
  if (!response.ok) {
    throw new Error(body?.error || body?.message || `Request failed (${response.status})`);
  }
  return body;
}

async function getCsrfToken() {
  if (csrfToken) return csrfToken;
  const response = await fetch(`${API_BASE}/api/csrf`, { credentials: "include" });
  const body = await readJson(response);
  csrfToken = body.csrfToken || "";
  return csrfToken;
}

async function request(path: string, options: RequestInit = {}) {
  const method = options.method || "GET";
  const headers = new Headers(options.headers);
  if (method !== "GET" && method !== "HEAD") {
    const token = await getCsrfToken();
    if (token) headers.set("X-CSRFToken", token);
  }
  if (!(options.body instanceof FormData) && options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    method,
    headers,
    credentials: "include",
  });
  return readJson(response);
}

export const api = {
  publicData: () => request("/api/public/data"),
  adminData: () => request("/api/admin/data"),
  me: () => request("/api/auth/me"),
  plans: () => request("/api/plans"),
  subscriptionStatus: () => request("/api/subscriptions"),
  checkout: (planId: string, callbackUrl: string) => request(`/api/subscriptions/checkout/${planId}`, {
    method: "POST",
    body: JSON.stringify({ callbackUrl }),
  }),
  verifyPayment: (reference: string) => request("/api/payments/verify", {
    method: "POST",
    body: JSON.stringify({ reference }),
  }),
  register: (details: {
    fullName: string;
    email: string;
    password: string;
    facultyId?: string;
    departmentId?: string;
    academicLevel?: string;
  }) => request("/api/auth/register", {
    method: "POST",
    body: JSON.stringify(details),
  }),
  async login(email: string, password: string) {
    await request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    // The server rotates the CSRF token when a session is established.
    csrfToken = "";
    return { error: null };
  },
  logout: () => request("/api/auth/logout", { method: "POST" }),
  save: (entity: string, value: unknown) => request(`/api/admin/save/${entity}`, {
    method: "POST",
    body: JSON.stringify(value),
  }),
  remove: (entity: string, id: string) => request(`/api/admin/remove/${entity}/${id}`, {
    method: "DELETE",
  }),
  archive: (entity: string, id: string) => request(`/api/admin/remove/${entity}/${id}`, {
    method: "POST",
    body: JSON.stringify({ action: "archive" }),
  }),
  saveCourseOffering: (course: unknown, offering: unknown) => request("/api/admin/course-offering", {
    method: "POST",
    body: JSON.stringify({ course, offering }),
  }),
  upload: (payload: FormData) => request("/api/admin/upload", {
    method: "POST",
    body: payload,
  }),
  importCourses: (rows: Record<string, string>[]) => request("/api/admin/import-courses", {
    method: "POST",
    body: JSON.stringify({ rows }),
  }),
  signedUrl: (resourceId: string, _forAdmin = false) => request(`/api/resources/${resourceId}/signed-url`),
};
