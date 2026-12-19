import { fetchApiJson } from "./events-api";
import type { RoleAssignment } from "../app/role-assignment";

export type OrganisationType = "CLUB" | "APPROVAL_UNIT";
export type OrganisationStatus = "ACTIVE" | "DISABLED";

export type OrganisationDeactivationBlockerCode =
  | "ACTIVE_DEPENDENT_CLUB"
  | "SUBMITTED_PROPOSAL"
  | "FUTURE_PUBLISHED_EVENT"
  | "ONGOING_PUBLISHED_EVENT"
  | "UNRELEASED_ALLOCATION"
  | "UNRESOLVED_PAYMENT_EXCEPTION";

export type OrganisationDeactivationBlocker = {
  code: OrganisationDeactivationBlockerCode;
  count: number;
  message: string;
};

export type AdministratorOrganisationRef = {
  id: string;
  code: string;
  name: string;
  status: OrganisationStatus;
};

export type AdministratorOrganisationItem = {
  id: string;
  code: string;
  name: string;
  type: OrganisationType;
  status: OrganisationStatus;
  approvalUnitId: string | null;
  approvalUnit: AdministratorOrganisationRef | null;
  deactivationBlockers: OrganisationDeactivationBlocker[];
};

export type AdministratorOrganisationsResponse = {
  organisations: AdministratorOrganisationItem[];
  activeApprovalUnits: AdministratorOrganisationRef[];
};

export type AdministratorAccountStatus = "UNVERIFIED" | "ACTIVE" | "LOCKED";

export type AdministratorAccountItem = {
  id: string;
  code: string;
  displayName: string;
  email: string;
  status: AdministratorAccountStatus;
  emailVerified: boolean;
  isAdministrator: boolean;
  roles: RoleAssignment[];
  activeSessionCount: number;
};

export type AdministratorAccountsResponse = {
  accounts: AdministratorAccountItem[];
};

export type AdministratorAuditLogEntry = {
  id: string;
  occurredAt: string;
  actorId: string;
  actor: {
    id: string;
    code: string;
    displayName: string;
  };
  action: string;
  targetType: string;
  targetId: string;
  scopeType: "CLUB" | "APPROVAL_UNIT" | "EVENT" | null;
  scopeId: string | null;
  result: string;
};

export type AdministratorAuditLogsResponse = {
  items: AdministratorAuditLogEntry[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  hasPreviousPage: boolean;
  hasNextPage: boolean;
};

export function fetchAdministratorOrganisations(
  signal?: AbortSignal,
): Promise<AdministratorOrganisationsResponse> {
  return fetchApiJson<AdministratorOrganisationsResponse>(
    "/api/admin/organisations",
    {
      cache: "no-store",
      signal,
    },
  );
}

export function createAdministratorOrganisation(payload: {
  code: string;
  name: string;
  type: OrganisationType;
  approvalUnitId?: string;
}): Promise<AdministratorOrganisationItem> {
  return fetchApiJson<AdministratorOrganisationItem>(
    "/api/admin/organisations",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
}

export function renameAdministratorOrganisation(
  organisationId: string,
  name: string,
): Promise<AdministratorOrganisationItem> {
  return fetchApiJson<AdministratorOrganisationItem>(
    `/api/admin/organisations/${encodeURIComponent(organisationId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    },
  );
}

export function deactivateAdministratorOrganisation(
  organisationId: string,
): Promise<AdministratorOrganisationItem> {
  return fetchApiJson<AdministratorOrganisationItem>(
    `/api/admin/organisations/${encodeURIComponent(organisationId)}/deactivate`,
    {
      method: "POST",
    },
  );
}

export function fetchAdministratorAccounts(
  signal?: AbortSignal,
): Promise<AdministratorAccountsResponse> {
  return fetchApiJson<AdministratorAccountsResponse>("/api/admin/accounts", {
    cache: "no-store",
    signal,
  });
}

export function lockAdministratorAccount(
  userId: string,
): Promise<AdministratorAccountItem & { revokedSessions: number }> {
  return fetchApiJson<AdministratorAccountItem & { revokedSessions: number }>(
    `/api/admin/accounts/${encodeURIComponent(userId)}/lock`,
    {
      method: "POST",
    },
  );
}

export function unlockAdministratorAccount(
  userId: string,
): Promise<AdministratorAccountItem> {
  return fetchApiJson<AdministratorAccountItem>(
    `/api/admin/accounts/${encodeURIComponent(userId)}/unlock`,
    {
      method: "POST",
    },
  );
}

export function fetchAdministratorAuditLogs(
  page: number,
  pageSize = 20,
  signal?: AbortSignal,
): Promise<AdministratorAuditLogsResponse> {
  const params = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
  });
  return fetchApiJson<AdministratorAuditLogsResponse>(
    `/api/admin/audit-logs?${params.toString()}`,
    {
      cache: "no-store",
      signal,
    },
  );
}
