import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import StudentSite from "./components/StudentSite";
import StudentAuth from "./components/StudentAuth";
import { api } from "./lib/api";
import logoUrl from "../logo.png";
import { emptyBundle, type DataBundle } from "./types";

const AdminPanel = lazy(() => import("./components/AdminPanel"));

type AuthUser = { email: string; isStaff: boolean };

export default function App() {
  const [admin, setAdmin] = useState(window.location.hash === "#admin");
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem("nsuk-theme") === "dark");
  const [data, setData] = useState<DataBundle>(emptyBundle);
  const [loading, setLoading] = useState(true);
  const [publicError, setPublicError] = useState("");
  const [studentSession, setStudentSession] = useState<AuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);

  const loadPublicData = useCallback(async () => {
    setLoading(true);
    setPublicError("");
    try {
      const bundle = (await api.publicData()) as Partial<DataBundle> | null;
      if (!bundle || !Array.isArray(bundle.departments)) {
        throw new Error("The academic data API returned an invalid response.");
      }
      setData(bundle as DataBundle);
    } catch (error) {
      console.error("Could not load public academic data:", error);
      setPublicError(error instanceof Error ? error.message : "Could not load academic records.");
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshStudentSession = useCallback(async () => {
    setAuthLoading(true);
    try {
      setStudentSession((await api.me()) as AuthUser);
    } catch {
      setStudentSession(null);
    } finally {
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = darkMode ? "dark" : "light";
    localStorage.setItem("nsuk-theme", darkMode ? "dark" : "light");
  }, [darkMode]);

  useEffect(() => {
    let favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!favicon) {
      favicon = document.createElement("link");
      favicon.rel = "icon";
      document.head.appendChild(favicon);
    }
    favicon.type = "image/png";
    favicon.href = logoUrl;
  }, []);

  useEffect(() => {
    loadPublicData();
    refreshStudentSession();
    const hashChange = () => setAdmin(window.location.hash === "#admin");
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") loadPublicData();
    };
    window.addEventListener("hashchange", hashChange);
    window.addEventListener("focus", refreshWhenVisible);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    const refreshTimer = window.setInterval(refreshWhenVisible, 30_000);
    return () => {
      window.removeEventListener("hashchange", hashChange);
      window.removeEventListener("focus", refreshWhenVisible);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      window.clearInterval(refreshTimer);
    };
  }, [loadPublicData, refreshStudentSession]);

  function showAdmin() {
    window.location.hash = "admin";
    setAdmin(true);
    window.scrollTo(0, 0);
  }

  function showStudent() {
    history.replaceState(null, "", window.location.pathname);
    setAdmin(false);
    loadPublicData();
    refreshStudentSession();
    window.scrollTo(0, 0);
  }

  async function studentLogin(email: string, password: string) {
    await api.login(email, password);
    const user = (await api.me()) as AuthUser;
    if (user.isStaff) {
      throw new Error("This is an administrator account. Use Administrator access to sign in.");
    }
    setData(emptyBundle);
    setPublicError("");
    await loadPublicData();
    setStudentSession(user);
  }

  async function studentRegister(details: {
    fullName: string;
    email: string;
    password: string;
    facultyId?: string;
    departmentId?: string;
    academicLevel?: string;
  }) {
    await api.register(details);
    await studentLogin(details.email, details.password);
  }

  async function studentLogout() {
    await api.logout();
    setData(emptyBundle);
    setStudentSession(null);
  }

  if (admin) {
    return (
      <Suspense
        fallback={
          <div className="flex min-h-screen items-center justify-center bg-[#f4f6f8] text-sm font-semibold text-[#0b2948]">
            Loading secure administration…
          </div>
        }
      >
        <AdminPanel
          onExit={showStudent}
          onDataChange={loadPublicData}
          darkMode={darkMode}
          onToggleTheme={() => setDarkMode((current) => !current)}
        />
      </Suspense>
    );
  }

  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f4f6f8] text-sm font-semibold text-[#0b2948]">
        Checking student sign-in…
      </div>
    );
  }

  if (!studentSession) {
    return (
      <StudentAuth
        data={data}
        onLogin={studentLogin}
        onRegister={studentRegister}
        onAdmin={showAdmin}
        darkMode={darkMode}
        onToggleTheme={() => setDarkMode((current) => !current)}
      />
    );
  }

  return (
    <StudentSite
      data={data}
      loading={loading}
      error={publicError}
      onAdmin={showAdmin}
      studentEmail={studentSession.email}
      onLogout={studentLogout}
      darkMode={darkMode}
      onToggleTheme={() => setDarkMode((current) => !current)}
    />
  );
}
