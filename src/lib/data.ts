import type { DataBundle, JoinedOffering } from "../types";

export function joinOfferings(data: DataBundle): JoinedOffering[] {
  const offerings = Array.isArray(data?.offerings) ? data.offerings : [];
  const courses = Array.isArray(data?.courses) ? data.courses : [];
  const faculties = Array.isArray(data?.faculties) ? data.faculties : [];
  const departments = Array.isArray(data?.departments) ? data.departments : [];
  const sessions = Array.isArray(data?.sessions) ? data.sessions : [];
  const resources = Array.isArray(data?.resources) ? data.resources : [];

  return offerings
    .map((offering) => {
      const course = courses.find((item) => item.id === offering.courseId);
      const faculty = course
        ? faculties.find((item) => item.id === course.facultyId)
        : undefined;
      const department = course
        ? departments.find((item) => item.id === course.departmentId)
        : undefined;
      const session = sessions.find((item) => item.id === offering.academicSessionId);
      if (!course || !faculty || !department || !session) return null;
      return {
        ...offering,
        course,
        faculty,
        department,
        session,
        resources: resources.filter((item) => item.offeringId === offering.id),
      };
    })
    .filter((item): item is JoinedOffering => Boolean(item));
}

export function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-NG", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(value));
}

export function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
