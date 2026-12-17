import { fetchApiJson } from "./events-api";

export type AdministratorGrantableRole = "ORGANISER" | "APPROVER";

export type RoleUserSummary = {
  id: string;
  code: string;
  displayName: string;
  email: string;
  status: "UNVERIFIED" | "ACTIVE" | "LOCKED";
};

export type AdministratorRoleUserOption = RoleUserSummary & {
  emailVerified: boolean;
};

export type AdministratorRoleOrganisationOption = {
  id: string;
  code: string;
  name: string;
  type: "CLUB" | "APPROVAL_UNIT";
  status: "ACTIVE" | "DISABLED";
};

export type AdministratorRoleAssignmentItem = {
  id: string;
  userId: string;
  user: RoleUserSummary;
  role: AdministratorGrantableRole;
  scopeType: "CLUB" | "APPROVAL_UNIT";
  scopeId: string;
  scopeName: string;
  scopeStatus: "ACTIVE" | "DISABLED" | null;
};

export type AdministratorRoleAssignmentsResponse = {
  assignments: AdministratorRoleAssignmentItem[];
  users: AdministratorRoleUserOption[];
  organisations: AdministratorRoleOrganisationOption[];
};

export type EventCheckerAssignmentItem = {
  id: string;
  userId: string;
  user: Pick<RoleUserSummary, "id" | "displayName" | "status">;
  role: "CHECKER";
  scopeType: "EVENT";
  scopeId: string;
};

export type EligibleCheckerUser = {
  id: string;
  displayName: string;
};

export type EventCheckersResponse = {
  event: {
    id: string;
    title: string;
    status: string;
    club: {
      id: string;
      code: string;
      name: string;
      status: "ACTIVE" | "DISABLED";
    };
  };
  checkers: EventCheckerAssignmentItem[];
  eligibleUsers: EligibleCheckerUser[];
};

export function fetchAdministratorRoleAssignments(
  signal?: AbortSignal,
): Promise<AdministratorRoleAssignmentsResponse> {
  return fetchApiJson<AdministratorRoleAssignmentsResponse>(
    "/api/admin/role-assignments",
    { cache: "no-store", signal },
  );
}

export function grantAdministratorRoleAssignment(payload: {
  userId: string;
  role: AdministratorGrantableRole;
  scopeId: string;
}): Promise<AdministratorRoleAssignmentItem> {
  return fetchApiJson<AdministratorRoleAssignmentItem>(
    "/api/admin/role-assignments",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
}

export function revokeAdministratorRoleAssignment(
  assignmentId: string,
): Promise<{ id: string; revokedAt: string }> {
  return fetchApiJson<{ id: string; revokedAt: string }>(
    `/api/admin/role-assignments/${encodeURIComponent(assignmentId)}`,
    { method: "DELETE" },
  );
}

export function fetchEventCheckers(
  eventId: string,
  signal?: AbortSignal,
  userId?: string,
): Promise<EventCheckersResponse> {
  const query = userId ? `?userId=${encodeURIComponent(userId)}` : "";
  return fetchApiJson<EventCheckersResponse>(
    `/api/organiser/events/${encodeURIComponent(eventId)}/checkers${query}`,
    { cache: "no-store", signal },
  );
}

export function assignEventChecker(
  eventId: string,
  userId: string,
): Promise<EventCheckerAssignmentItem> {
  return fetchApiJson<EventCheckerAssignmentItem>(
    `/api/organiser/events/${encodeURIComponent(eventId)}/checkers`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId }),
    },
  );
}

export function removeEventChecker(
  eventId: string,
  assignmentId: string,
): Promise<{ id: string; revokedAt: string }> {
  return fetchApiJson<{ id: string; revokedAt: string }>(
    `/api/organiser/events/${encodeURIComponent(eventId)}/checkers/${encodeURIComponent(assignmentId)}`,
    { method: "DELETE" },
  );
}
