/**
 * Microsoft Graph permission catalog for Connect-Me.
 *
 * `grantedByDefault` is the base read set requested for new accounts: own mail
 * and calendar. Additional scopes, including all Teams, OneDrive, and OneNote
 * permissions, are Pro-only and opt-in.
 */

export type PermissionSurface = "identity" | "mail" | "calendar" | "files" | "teams" | "onenote";
export type PermissionAccess = "base" | "read" | "write";

export interface GraphPermission {
  scope: string;
  label: string;
  description: string;
  surface: PermissionSurface;
  access: PermissionAccess;
  grantedByDefault: boolean;
  tier: "free" | "pro";
}

export interface PermissionSurfaceMeta {
  key: PermissionSurface;
  label: string;
  blurb: string;
}

export const PERMISSION_SURFACES: PermissionSurfaceMeta[] = [
  { key: "identity", label: "Sign-in", blurb: "Who you are, and keeping the connection alive." },
  { key: "mail", label: "Mail", blurb: "Your mailbox, plus shared mailboxes on Pro." },
  { key: "calendar", label: "Calendar", blurb: "Your calendars, plus shared calendars on Pro." },
  { key: "files", label: "OneDrive", blurb: "OneDrive access is included with Pro." },
  {
    key: "teams",
    label: "Teams",
    blurb:
      "Teams access is included with Pro for supported work or school accounts. Reads are on by default; creating chats and sending messages are opt-in.",
  },
  { key: "onenote", label: "OneNote", blurb: "OneNote access is included with Pro." },
];

export const GRAPH_PERMISSIONS: GraphPermission[] = [
  {
    scope: "User.Read",
    label: "Read your profile",
    description: "Your name and email, used to label the connected account.",
    surface: "identity",
    access: "base",
    grantedByDefault: true,
    tier: "free",
  },
  {
    scope: "openid",
    label: "Sign you in",
    description: "Standard OpenID Connect sign-in scope.",
    surface: "identity",
    access: "base",
    grantedByDefault: true,
    tier: "free",
  },
  {
    scope: "profile",
    label: "Read basic profile",
    description: "Display name for the Microsoft sign-in token.",
    surface: "identity",
    access: "base",
    grantedByDefault: true,
    tier: "free",
  },
  {
    scope: "offline_access",
    label: "Stay connected",
    description: "Lets Connect-Me refresh the Microsoft connection without asking you to sign in again.",
    surface: "identity",
    access: "base",
    grantedByDefault: true,
    tier: "free",
  },
  {
    scope: "Mail.Read",
    label: "Read your mail",
    description: "Read messages in your own mailbox. Included with free access.",
    surface: "mail",
    access: "read",
    grantedByDefault: true,
    tier: "free",
  },
  {
    scope: "Mail.Read.Shared",
    label: "Read shared mailboxes",
    description: "Read shared mailboxes Microsoft has already granted you access to. Pro required; work or school accounts only.",
    surface: "mail",
    access: "read",
    grantedByDefault: false,
    tier: "pro",
  },
  {
    scope: "Mail.Send",
    label: "Send mail as you",
    description: "Send messages as your own account. Pro required and off until you enable it.",
    surface: "mail",
    access: "write",
    grantedByDefault: false,
    tier: "pro",
  },
  {
    scope: "Mail.Send.Shared",
    label: "Send from shared mailboxes",
    description: "Send from a shared mailbox you can already use. Pro required; work or school accounts only.",
    surface: "mail",
    access: "write",
    grantedByDefault: false,
    tier: "pro",
  },
  {
    scope: "Mail.ReadWrite",
    label: "Change your mail",
    description: "Move, edit, or delete messages in your own mailbox. Pro required and off until you enable it.",
    surface: "mail",
    access: "write",
    grantedByDefault: false,
    tier: "pro",
  },
  {
    scope: "Mail.ReadWrite.Shared",
    label: "Change shared mail",
    description: "Change messages in shared mailboxes you can access. Pro required; work or school accounts only.",
    surface: "mail",
    access: "write",
    grantedByDefault: false,
    tier: "pro",
  },
  {
    scope: "Calendars.Read",
    label: "Read your calendars",
    description: "Read events on your own calendars. Included with free access.",
    surface: "calendar",
    access: "read",
    grantedByDefault: true,
    tier: "free",
  },
  {
    scope: "Calendars.Read.Shared",
    label: "Read shared calendars",
    description: "Read shared calendars Microsoft has already granted you access to. Pro required; availability depends on Microsoft account support and your granted access.",
    surface: "calendar",
    access: "read",
    grantedByDefault: false,
    tier: "pro",
  },
  {
    scope: "Calendars.ReadWrite",
    label: "Change your calendars",
    description: "Create, move, or cancel events on your own calendars. Pro required and off until you enable it.",
    surface: "calendar",
    access: "write",
    grantedByDefault: false,
    tier: "pro",
  },
  {
    scope: "Calendars.ReadWrite.Shared",
    label: "Change shared calendars",
    description: "Create, move, or cancel events on shared calendars you can already use. Pro required; availability depends on Microsoft account support and your granted access.",
    surface: "calendar",
    access: "write",
    grantedByDefault: false,
    tier: "pro",
  },
  {
    scope: "Files.Read",
    label: "Read your OneDrive files",
    description: "Read files in your own OneDrive. Pro required.",
    surface: "files",
    access: "read",
    grantedByDefault: false,
    tier: "pro",
  },
  {
    scope: "Files.Read.All",
    label: "Read shared files",
    description: "Read files shared with you across OneDrive. Pro required and off until you enable it.",
    surface: "files",
    access: "read",
    grantedByDefault: false,
    tier: "pro",
  },
  {
    scope: "Files.ReadWrite",
    label: "Change your OneDrive files",
    description: "Create, edit, or delete files in your own OneDrive. Pro required and off until you enable it.",
    surface: "files",
    access: "write",
    grantedByDefault: false,
    tier: "pro",
  },
  {
    scope: "Chat.Read",
    label: "Read your Teams chats",
    description: "Read one-to-one and group chats you are already part of. Pro required; work or school accounts only.",
    surface: "teams",
    access: "read",
    grantedByDefault: false,
    tier: "pro",
  },
  {
    scope: "Team.ReadBasic.All",
    label: "Read team names",
    description: "Read the names and descriptions of teams you belong to. Pro required; work or school accounts only.",
    surface: "teams",
    access: "read",
    grantedByDefault: false,
    tier: "pro",
  },
  {
    scope: "Channel.ReadBasic.All",
    label: "Read channel names",
    description: "Read names and descriptions of channels in your teams. Pro required; work or school accounts only.",
    surface: "teams",
    access: "read",
    grantedByDefault: false,
    tier: "pro",
  },
  {
    scope: "ChannelMessage.Read.All",
    label: "Read Teams channel messages",
    description: "Read channel posts and replies. Pro required; work or school accounts only and Microsoft 365 administrator consent may be required.",
    surface: "teams",
    access: "read",
    grantedByDefault: false,
    tier: "pro",
  },
  {
    scope: "Chat.Create",
    label: "Create Teams chats",
    description: "Start a one-to-one or group chat with people in your organization. Pro required and off until you enable it; work or school accounts only.",
    surface: "teams",
    access: "write",
    grantedByDefault: false,
    tier: "pro",
  },
  {
    scope: "Chat.ReadWrite",
    label: "Write your Teams chats",
    description: "Read chats and post messages as you in one-to-one and group chats. Pro required and off until you enable it; work or school accounts only.",
    surface: "teams",
    access: "write",
    grantedByDefault: false,
    tier: "pro",
  },
  {
    scope: "ChannelMessage.Send",
    label: "Post Teams channel messages",
    description: "Post messages in channels of teams you have joined. Pro required and off until you enable it; work or school accounts only and Microsoft 365 administrator consent may be required.",
    surface: "teams",
    access: "write",
    grantedByDefault: false,
    tier: "pro",
  },
  {
    scope: "Notes.Read",
    label: "Read your OneNote notebooks",
    description: "Read pages in your OneNote notebooks. Pro required.",
    surface: "onenote",
    access: "read",
    grantedByDefault: false,
    tier: "pro",
  },
  {
    scope: "Notes.ReadWrite",
    label: "Change your OneNote notebooks",
    description: "Create, edit, or delete OneNote pages. Pro required and off until you enable it.",
    surface: "onenote",
    access: "write",
    grantedByDefault: false,
    tier: "pro",
  },
];

export const DEFAULT_GRANTED_SCOPES: string[] = GRAPH_PERMISSIONS.filter(
  (permission) => permission.grantedByDefault
).map((permission) => permission.scope);

/** How many Microsoft accounts one Connect-Me user may link at once. */
export const MAX_CONNECTED_ACCOUNTS = 5;

/** How many shared mailboxes / shared calendars one work account may expose. */
export const MAX_SHARED_TARGETS = 5;

/**
 * Shared-mailbox and shared-calendar read scopes. Delegated shared access is
 * only granted to work/school accounts, so these are never requested from a
 * personal account even though Entra would let the request through.
 */
export const PRO_SHARED_SCOPES: string[] = ["Mail.Read.Shared", "Calendars.Read.Shared"];

/** True when Microsoft can grant delegated shared access for this account type. */
export function sharedAccessSupported(accountType?: string): boolean {
  return String(accountType || "work").toLowerCase() !== "personal";
}

/** Identity scopes every connection needs. */
const BASE_IDENTITY_SCOPES = ["openid", "profile", "offline_access", "User.Read"];

/** Read permissions that come with every plan. */
const FREE_DEFAULT_READ_SCOPES = ["Mail.Read", "Calendars.Read"];

/** Read permissions that come with Pro. */
const PRO_DEFAULT_READ_SCOPES = ["Files.Read", "Notes.Read"];

/**
 * Scopes a brand-new connection asks for.
 *
 * READ is the default: the free read set for every account, the Pro read set
 * when the plan allows it, and the shared mailbox / shared calendar reads on a
 * Pro work account so team inboxes work without a second trip through the
 * permissions page.
 *
 * WRITE is opt-in: Mail.Send, Mail.ReadWrite, Calendars.ReadWrite,
 * Files.ReadWrite, Notes.ReadWrite and the shared write scopes are NEVER
 * requested up front. Each one has to be turned on for that specific account on
 * the Permissions page, so nothing can send or change data by accident.
 *
 * An account that already saved a selection keeps exactly that selection.
 */
export function defaultScopesForAccount(
  options: { hasPro?: boolean; accountType?: string } = {}
): string[] {
  const scopes = [...BASE_IDENTITY_SCOPES, ...FREE_DEFAULT_READ_SCOPES];
  // Work/school accounts get the Pro read set; personal accounts can grant the
  // same reads, they are simply listed under the Pro plan for both types.
  if (options.hasPro) scopes.push(...PRO_DEFAULT_READ_SCOPES);
  if (options.hasPro && sharedAccessSupported(options.accountType)) {
    scopes.push(...PRO_SHARED_SCOPES);
  }
  return [...new Set(scopes)];
}

/** Sign-in scopes every connection needs in order to work at all. */
export const IDENTITY_SCOPES: string[] = BASE_IDENTITY_SCOPES;

/**
 * Microsoft returns a different spelling than it was asked with — different
 * casing, and often resource-qualified (`https://graph.microsoft.com/Mail.Read`).
 * A stored value is folded back to the catalog spelling before anything compares
 * it, otherwise an account can hold `Mail.Read` while the list shows it as off.
 */
const CANONICAL_SCOPE_BY_LOWER = new Map(
  GRAPH_PERMISSIONS.map((permission) => [permission.scope.toLowerCase(), permission.scope])
);

export function normalizeScope(value: string): string | null {
  let scope = String(value || "").trim();
  if (!scope) return null;
  scope = scope.replace(/^https:\/\/[^/]+\//i, "").replace(/^api:\/\//i, "");
  if (!scope) return null;
  return CANONICAL_SCOPE_BY_LOWER.get(scope.toLowerCase()) ?? scope;
}

export function normalizeScopes(values: string[]): string[] {
  const seen = new Set<string>();
  for (const value of values) {
    const scope = normalizeScope(value);
    if (scope && !seen.has(scope)) seen.add(scope);
  }
  return [...seen];
}

/** True for the scopes that only establish the sign-in; they are not switchable. */
export function isIdentityScope(scope: string): boolean {
  return IDENTITY_SCOPES.includes(scope);
}

/** Keep the sign-in scopes a connection cannot function without. */
export function withIdentityScopes(scopes: string[]): string[] {
  const next = new Set<string>(IDENTITY_SCOPES);
  for (const scope of normalizeScopes(scopes)) next.add(scope);
  return [...next];
}

/** The switchable permissions inside a set, in catalog order. */
function selectableScopes(scopes: string[], accountType?: string): string[] {
  const allowed = new Set(scopesForAccountType(scopes, accountType));
  return GRAPH_PERMISSIONS.filter(
    (permission) => permission.surface !== "identity" && allowed.has(permission.scope)
  ).map((permission) => permission.scope);
}

/**
 * The permission set an account is asking Microsoft for right now.
 *
 * A saved selection wins EXACTLY as saved: turning a permission off sticks, and
 * nothing is added back on the user's behalf. An account that has never been
 * edited reports its current grants plus this plan's defaults, so every switch
 * shown as on is a permission that is genuinely granted and genuinely requested.
 */
export function resolveAccountScopes(
  selection: string | null | undefined,
  granted: string | null | undefined,
  options: { hasPro?: boolean; accountType?: string } = {}
): string[] {
  const saved = String(selection ?? "").trim();
  const grantedRaw = String(granted ?? "").trim();
  let pool: string[];
  if (saved) pool = normalizeScopes(parseScopes(saved));
  else if (grantedRaw) pool = normalizeScopes(parseScopes(grantedRaw));
  else pool = defaultScopesForAccount(options);
  return [...IDENTITY_SCOPES, ...selectableScopes(pool, options.accountType)];
}

/** Store a selection, always keeping the sign-in scopes it needs. */
export function serializeSelection(scopes: string[]): string {
  return serializeScopes(withIdentityScopes(scopes));
}

/** Every permission in the catalog that changes data instead of only reading it. */
export const WRITE_PERMISSION_SCOPES = new Set(
  GRAPH_PERMISSIONS.filter((permission) => permission.access === "write").map(
    (permission) => permission.scope
  )
);

/** True when this scope lets the AI client send or change something. */
export function isWriteScope(scope: string): boolean {
  return WRITE_PERMISSION_SCOPES.has(scope);
}

/** True when a new connection would ask for this scope without being told to. */
export function isDefaultScope(
  scope: string,
  options: { hasPro?: boolean; accountType?: string } = {}
): boolean {
  return defaultScopesForAccount(options).includes(scope);
}

/** Saved selections, or the correct defaults for an account that has none yet. */
export function parseScopesForAccount(
  value: string | null | undefined,
  options: { hasPro?: boolean; accountType?: string } = {}
): string[] {
  if (!value || !value.trim()) return defaultScopesForAccount(options);
  return parseScopes(value);
}

/**
 * Shared mailbox and shared calendar reads are what the Shared access page is
 * built on, so a Pro work account always keeps them — a reconnect must never
 * come back without them or shared access silently stops syncing.
 */
export function scopeAlwaysIncluded(
  scope: string,
  options: { hasPro?: boolean; accountType?: string } = {}
): boolean {
  return !!options.hasPro && sharedAccessSupported(options.accountType) && PRO_SHARED_SCOPES.includes(scope);
}

/** Apply the always-on scopes on top of a saved/default selection. */
export function withAlwaysIncludedScopes(
  scopes: string[],
  options: { hasPro?: boolean; accountType?: string } = {}
): string[] {
  const next = new Set(scopes);
  for (const scope of PRO_SHARED_SCOPES) {
    if (scopeAlwaysIncluded(scope, options)) next.add(scope);
  }
  return [...next];
}

export const PERSONAL_ACCOUNT_UNSUPPORTED_SCOPES = new Set([
  "Mail.Read.Shared",
  "Mail.Send.Shared",
  "Mail.ReadWrite.Shared",
  "Calendars.Read.Shared",
  "Calendars.ReadWrite.Shared",
  "Chat.Read",
  "Chat.Create",
  "Chat.ReadWrite",
  "Team.ReadBasic.All",
  "Channel.ReadBasic.All",
  "ChannelMessage.Read.All",
  "ChannelMessage.Send",
]);

/**
 * Intentionally empty. No catalog permission is blanket-unavailable: every
 * permission is listed for every account type. Personal Microsoft accounts
 * cannot grant the scopes in PERSONAL_ACCOUNT_UNSUPPORTED_SCOPES, and the UI
 * marks those "Unavailable for Personal Accounts" instead of hiding them —
 * hiding rows is what made permissions look like they had been deleted.
 */
export const UNAVAILABLE_PERMISSION_SCOPES = new Set<string>([]);

/** True when Microsoft can grant this scope for this account type. */
export function supportsAccountType(scope: string, accountType?: string): boolean {
  const isPersonal = String(accountType || "").toLowerCase() === "personal";
  return !isPersonal || !PERSONAL_ACCOUNT_UNSUPPORTED_SCOPES.has(scope);
}

/** True when the catalog offers the permission but Microsoft won't grant it here. */
export function isUnavailableForAccount(scope: string, accountType?: string): boolean {
  return !supportsAccountType(scope, accountType);
}

/**
 * EVERY configurable permission, for every account type. Availability is a
 * badge on the row and a locked switch — never a filter that removes entries.
 */
export function configurablePermissionsForAccount(_accountType?: string): GraphPermission[] {
  return GRAPH_PERMISSIONS.filter((permission) => permission.surface !== "identity");
}

/** Scopes that can actually be requested for this account type. */
export function scopesForAccountType(scopes: string[], accountType?: string): string[] {
  return scopes.filter((scope) => supportsAccountType(scope, accountType));
}

/** Scopes to actually display for an account, including the always-on shared reads. */
export function effectiveScopes(
  scopes: string[],
  options: { hasPro?: boolean; accountType?: string } = {}
): string[] {
  return scopesForAccountType(withAlwaysIncludedScopes(scopes, options), options.accountType);
}

/** Returns the saved selections, or the free defaults for a new/uninitialized account. */
export function parseScopes(value?: string | null): string[] {
  if (!value || !value.trim()) return [...DEFAULT_GRANTED_SCOPES];
  return value
    .split(/[\s,]+/)
    .map((scope) => scope.trim())
    .filter(Boolean);
}

export function serializeScopes(scopes: string[]): string {
  return scopes.join(",");
}

export function permissionsForSurface(surface: PermissionSurface): GraphPermission[] {
  return GRAPH_PERMISSIONS.filter((permission) => permission.surface === surface);
}

export interface PermissionSummary {
  /** Read permissions this account currently has. */
  read: number;
  /** Write permissions this account currently has. */
  write: number;
  /** Read permissions Microsoft can grant this account type. */
  readAvailable: number;
  /** Write permissions Microsoft can grant this account type. */
  writeAvailable: number;
}

/**
 * Counts an account's granted vs available permissions, splitting read from
 * write so both the Accounts cards and the Permissions page report the same
 * thing. Only scopes Microsoft can actually grant this account type count
 * toward the "available" totals — an unavailable row can never be granted.
 */
export function permissionSummary(
  scopes: string[],
  accountType?: string
): PermissionSummary {
  const optional = configurablePermissionsForAccount(accountType).filter((permission) =>
    supportsAccountType(permission.scope, accountType)
  );
  const readPermissions = optional.filter((permission) => permission.access === "read");
  const writePermissions = optional.filter((permission) => permission.access === "write");
  const granted = new Set(scopes);
  return {
    read: readPermissions.filter((permission) => granted.has(permission.scope)).length,
    write: writePermissions.filter((permission) => granted.has(permission.scope)).length,
    readAvailable: readPermissions.length,
    writeAvailable: writePermissions.length,
  };
}

export function accessLabel(access: PermissionAccess): string {
  if (access === "write") return "Read + write";
  if (access === "read") return "Read only";
  return "Sign-in";
}