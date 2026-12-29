import { useState } from "react";
import { BookOpen, GraduationCap, Moon, ShieldCheck, Sun } from "lucide-react";
import logoUrl from "../../logo.png";
import type { DataBundle } from "../types";
import { Button, Field, Input, Select } from "./ui";

export default function StudentAuth({
    data,
    onLogin,
    onRegister,
    onAdmin,
    darkMode,
    onToggleTheme,
}: {
    data: DataBundle;
    onLogin: (email: string, password: string) => Promise<void>;
    onRegister: (details: {
        fullName: string;
        email: string;
        password: string;
        facultyId?: string;
        departmentId?: string;
        academicLevel?: string;
    }) => Promise<void>;
    onAdmin: () => void;
    darkMode: boolean;
    onToggleTheme: () => void;
}) {
    const [mode, setMode] = useState<"login" | "register">("login");
    const [form, setForm] = useState({
        fullName: "",
        email: "",
        password: "",
        confirmPassword: "",
        facultyId: "",
        departmentId: "",
        academicLevel: "",
    });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const filteredDepartments = data.departments.filter(
        (department) => department.facultyId === form.facultyId,
    );

    async function submit(event: React.FormEvent) {
        event.preventDefault();
        setError("");
        if (mode === "register" && form.password !== form.confirmPassword) {
            setError("The passwords do not match.");
            return;
        }
        setBusy(true);
        try {
            if (mode === "register") {
                await onRegister({
                    fullName: form.fullName.trim(),
                    email: form.email.trim(),
                    password: form.password,
                    facultyId: form.facultyId || undefined,
                    departmentId: form.departmentId || undefined,
                    academicLevel: form.academicLevel || undefined,
                });
            } else {
                await onLogin(form.email.trim(), form.password);
            }
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : "Could not sign in. Please try again.");
        } finally {
            setBusy(false);
        }
    }

    return (
        <div className="relative flex min-h-screen bg-[#f3f6f8]" data-app-theme>
            <button
                type="button"
                onClick={onToggleTheme}
                className="absolute right-5 top-5 z-10 inline-flex min-h-10 items-center gap-2 rounded-lg border border-[#dce2e8] bg-white px-3 text-sm font-semibold text-[#405267] hover:bg-[#f2f4f7]"
                aria-label={`Switch to ${darkMode ? "light" : "dark"} mode`}
                title={`Switch to ${darkMode ? "light" : "dark"} mode`}
            >
                {darkMode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
                <span className="hidden sm:inline">{darkMode ? "Light mode" : "Dark mode"}</span>
            </button>

            <section className="hidden w-[44%] flex-col justify-between bg-[#08243f] p-12 text-white lg:flex">
                <div className="flex items-center gap-3">
                    <img
                        src={logoUrl}
                        alt="Nasarawa State University logo"
                        className="h-12 w-12 rounded-xl border border-white/10 bg-white object-contain p-2"
                    />
                    <div>
                        <p className="font-serif text-xl font-bold">NSUK Edu-Archive</p>
                        <p className="text-xs uppercase tracking-[0.16em] text-[#9eb1c2]">Student access</p>
                    </div>
                </div>
                <div className="max-w-lg">
                    <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-[#e1c278]">
                        <BookOpen className="h-3.5 w-3.5" /> Your academic library
                    </div>
                    <h1 className="font-serif text-5xl font-bold leading-tight">
                        Sign in to explore your course materials.
                    </h1>
                    <p className="mt-6 leading-7 text-[#c1ced9]">
                        Access the NSUK academic archive after signing in with your student account.
                    </p>
                </div>
                <div className="flex items-center gap-2 text-xs text-[#9eb1c2]">
                    <ShieldCheck className="h-4 w-4" /> Student accounts are authenticated securely.
                </div>
            </section>

            <main className="flex flex-1 items-center justify-center px-5 py-20 lg:px-10">
                <div className="w-full max-w-md rounded-2xl border border-[#e0e5ea] bg-white p-7 shadow-xl sm:p-9">
                    <div className="mb-8 flex items-center gap-3 lg:hidden">
                        <img
                            src={logoUrl}
                            alt="Nasarawa State University logo"
                            className="h-11 w-11 rounded-xl border border-[#dfe6ee] bg-white object-contain p-1"
                        />
                        <div>
                            <p className="font-serif font-bold text-[#0b2948]">NSUK Edu-Archive</p>
                            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#7a8796]">
                                Student access
                            </p>
                        </div>
                    </div>
                    <div className="mb-6 flex h-12 w-12 items-center justify-center rounded-xl bg-[#f5ead0] text-[#936c18]">
                        <GraduationCap className="h-6 w-6" />
                    </div>
                    <h2 className="font-serif text-3xl font-bold text-[#0b2948]">
                        {mode === "login" ? "Student sign in" : "Create student account"}
                    </h2>
                    <p className="mt-3 text-sm leading-6 text-[#6b7888]">
                        {mode === "login"
                            ? "Sign in to continue to the academic library."
                            : "Create an account to access the NSUK academic library."}
                    </p>
                    <form className="mt-7 space-y-5" onSubmit={submit}>
                        {mode === "register" && (
                            <Field label="Full name">
                                <Input
                                    required
                                    autoComplete="name"
                                    value={form.fullName}
                                    onChange={(event) => setForm({ ...form, fullName: event.target.value })}
                                />
                            </Field>
                        )}
                        <Field label="Email">
                            <Input
                                required
                                type="email"
                                autoComplete="username"
                                value={form.email}
                                onChange={(event) => setForm({ ...form, email: event.target.value })}
                            />
                        </Field>
                        <Field label="Password">
                            <Input
                                required
                                type="password"
                                minLength={mode === "register" ? 8 : undefined}
                                autoComplete={mode === "register" ? "new-password" : "current-password"}
                                value={form.password}
                                onChange={(event) => setForm({ ...form, password: event.target.value })}
                            />
                        </Field>
                        {mode === "register" && (
                            <>
                                <Field label="Confirm password">
                                    <Input
                                        required
                                        type="password"
                                        minLength={8}
                                        autoComplete="new-password"
                                        value={form.confirmPassword}
                                        onChange={(event) =>
                                            setForm({ ...form, confirmPassword: event.target.value })
                                        }
                                    />
                                </Field>
                                <Field label="Faculty">
                                    <Select
                                        required
                                        value={form.facultyId}
                                        onChange={(event) =>
                                            setForm({ ...form, facultyId: event.target.value, departmentId: "" })
                                        }
                                    >
                                        <option value="">Select your faculty</option>
                                        {data.faculties.map((faculty) => (
                                            <option key={faculty.id} value={faculty.id}>{faculty.name}</option>
                                        ))}
                                    </Select>
                                </Field>
                                <Field label="Department">
                                    <Select
                                        required
                                        disabled={!form.facultyId}
                                        value={form.departmentId}
                                        onChange={(event) => setForm({ ...form, departmentId: event.target.value })}
                                    >
                                        <option value="">Select your department</option>
                                        {filteredDepartments.map((department) => (
                                            <option key={department.id} value={department.id}>{department.name}</option>
                                        ))}
                                    </Select>
                                </Field>
                                <Field label="Academic level (optional)">
                                    <Select
                                        value={form.academicLevel}
                                        onChange={(event) => setForm({ ...form, academicLevel: event.target.value })}
                                    >
                                        <option value="">Choose later</option>
                                        {data.settings.levels.map((level) => <option key={level}>{level}</option>)}
                                    </Select>
                                </Field>
                                {data.faculties.length === 0 && (
                                    <p className="-mt-3 text-xs leading-5 text-amber-700" role="status">
                                        No faculties are available yet. An administrator must add faculties and departments before students can register.
                                    </p>
                                )}
                                <p className="-mt-3 text-xs leading-5 text-[#7a8796]">
                                    Your faculty and department determine which course PDFs you can view.
                                </p>
                            </>
                        )}
                        {error && (
                            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700" role="alert">
                                {error}
                            </p>
                        )}
                        <Button className="w-full" loading={busy} type="submit">
                            {mode === "login" ? "Sign in to the library" : "Create account and sign in"}
                        </Button>
                    </form>
                    <div className="mt-7 border-t border-[#e7ebef] pt-5">
                        <p className="text-sm text-[#647386]">
                            {mode === "login" ? "New to the archive?" : "Already have an account?"}{" "}
                            <button
                                type="button"
                                onClick={() => {
                                    setError("");
                                    setMode(mode === "login" ? "register" : "login");
                                }}
                                className="font-semibold text-[#936c18] hover:underline"
                            >
                                {mode === "login" ? "Create an account" : "Sign in"}
                            </button>
                        </p>
                        <button
                            type="button"
                            onClick={onAdmin}
                            className="mt-4 text-sm font-semibold text-[#936c18] hover:underline"
                        >
                            Administrator access
                        </button>
                    </div>
                </div>
            </main>
        </div>
    );
}
