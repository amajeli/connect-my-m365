export interface AllowedDriveFolder {
  account_id: string;
  drive_id: string;
  folder_id: string;
  name: string;
}

/**
 * Read only the new account-bound Drive/folder-ID format. Old comma-separated
 * paths intentionally become an empty allowlist, so the server denies access
 * until the user chooses folders again.
 */
export function parseAllowedDriveFolders(value?: string | null): AllowedDriveFolder[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    return parsed.flatMap((entry): AllowedDriveFolder[] => {
      if (!entry || typeof entry !== "object") return [];
      const folder = entry as Partial<AllowedDriveFolder>;
      if (!folder.account_id || !folder.drive_id || !folder.folder_id) return [];
      const key = `${folder.account_id}:${folder.drive_id}:${folder.folder_id}`;
      if (seen.has(key)) return [];
      seen.add(key);
      return [{
        account_id: String(folder.account_id),
        drive_id: String(folder.drive_id),
        folder_id: String(folder.folder_id),
        name: String(folder.name || "OneDrive folder"),
      }];
    });
  } catch {
    return [];
  }
}