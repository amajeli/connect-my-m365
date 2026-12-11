import { useEffect, useRef, useState } from "react";
import { ArrowLeft, FolderPlus } from "lucide-react";
import { overskill, useAuth, getAuthToken } from "@/lib/auth";
import { AllowedDriveFolder } from "@/lib/onedrive-folders";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface ConnectedAccount {
  id: string;
  email: string;
  display_name: string;
}

interface DriveFolder {
  id: string;
  name: string;
  drive_id: string;
}

interface FolderPage {
  drive_id: string;
  folders: DriveFolder[];
  next_link?: string | null;
  error?: string;
  ref?: string;
}

interface OneDriveFolderPickerProps {
  selectedFolders: AllowedDriveFolder[];
  onChange: (folders: AllowedDriveFolder[]) => void;
}

async function fetchFolderPage(accountId: string, driveId?: string, folderId?: string, nextLink?: string): Promise<FolderPage> {
  const params = new URLSearchParams({ account_id: accountId });
  if (driveId) params.set("drive_id", driveId);
  if (folderId) params.set("folder_id", folderId);
  if (nextLink) params.set("next_link", nextLink);
  const token = getAuthToken();
  if (!token) throw new Error("Your session expired. Sign in again to browse OneDrive.");
  const response = await fetch(`/api/drive/folders?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await response.json().catch(() => ({}))) as FolderPage;
  if (!response.ok) {
    const ref = data.ref ? ` (ref: ${data.ref})` : "";
    throw new Error(`${data.error || "Couldn't load OneDrive folders."}${ref}`);
  }
  return data;
}

export function OneDriveFolderPicker({ selectedFolders, onChange }: OneDriveFolderPickerProps) {
  const { user, loading: authLoading } = useAuth();
  const [accounts, setAccounts] = useState<ConnectedAccount[]>([]);
  const [accountId, setAccountId] = useState("");
  const [driveId, setDriveId] = useState("");
  const [path, setPath] = useState<DriveFolder[]>([]);
  const [folders, setFolders] = useState<DriveFolder[]>([]);
  const [nextLink, setNextLink] = useState<string | null>(null);
  const [accountStatus, setAccountStatus] = useState<"loading" | "ready" | "error">("loading");
  const [folderLoading, setFolderLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  const showFolderPage = async (id: string, drive?: string, folder?: string, cursor?: string, append = false) => {
    const currentRequest = ++requestId.current;
    setFolderLoading(true);
    setError(null);
    try {
      const page = await fetchFolderPage(id, drive, folder, cursor);
      if (currentRequest !== requestId.current) return;
      setDriveId(page.drive_id);
      setFolders((previous) => append ? [...previous, ...page.folders] : page.folders);
      setNextLink(page.next_link || null);
    } catch (loadError) {
      if (currentRequest === requestId.current) setError((loadError as Error).message);
    } finally {
      if (currentRequest === requestId.current) setFolderLoading(false);
    }
  };

  useEffect(() => {
    if (authLoading || !user) {
      if (!authLoading && !user) setAccountStatus("error");
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const rows = (await overskill.entities.connector_account.list("-created_at")) as ConnectedAccount[];
        if (cancelled) return;
        setAccounts(rows || []);
        setAccountStatus("ready");
        if (rows?.[0]) {
          setAccountId(rows[0].id);
          await showFolderPage(rows[0].id);
        }
      } catch (loadError) {
        if (!cancelled) {
          setAccountStatus("error");
          setError((loadError as Error).message || "Couldn't load connected Microsoft accounts.");
        }
      }
    })();
    return () => {
      cancelled = true;
      requestId.current++;
    };
    // showFolderPage uses stable state setters and request sequencing; auth gates the entity read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, user]);

  const changeAccount = (nextId: string) => {
    setAccountId(nextId);
    setPath([]);
    setFolders([]);
    setDriveId("");
    setNextLink(null);
    void showFolderPage(nextId);
  };

  const openFolder = (folder: DriveFolder) => {
    setPath((previous) => [...previous, folder]);
    void showFolderPage(accountId, folder.drive_id, folder.id);
  };

  const goUp = () => {
    const parentPath = path.slice(0, -1);
    setPath(parentPath);
    const parent = parentPath[parentPath.length - 1];
    void showFolderPage(accountId, driveId, parent?.id);
  };

  const toggleFolder = (folder: DriveFolder) => {
    const alreadySelected = selectedFolders.some((item) => item.account_id === accountId && item.drive_id === folder.drive_id && item.folder_id === folder.id);
    if (alreadySelected) {
      onChange(selectedFolders.filter((item) => !(item.account_id === accountId && item.drive_id === folder.drive_id && item.folder_id === folder.id)));
    } else {
      onChange([...selectedFolders, { account_id: accountId, drive_id: folder.drive_id, folder_id: folder.id, name: folder.name }]);
    }
  };

  const activeAccount = accounts.find((account) => account.id === accountId);

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-[14px] font-semibold">
          <FolderPlus className="h-4 w-4" /> OneDrive folders
        </CardTitle>
        <CardDescription className="text-[12px]">
          Choose folders for each Microsoft account. MCP file search is denied for accounts with no selected folders.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {accountStatus === "loading" ? (
          <p className="text-[12px] text-muted-foreground">Loading connected accounts…</p>
        ) : accounts.length === 0 ? (
          <p className="text-[12px] text-muted-foreground">Connect a Microsoft account before selecting folders.</p>
        ) : (
          <>
            <div className="space-y-1.5">
              <label className="text-[12px] font-medium" htmlFor="folder-account">Microsoft account</label>
              <Select value={accountId} onValueChange={changeAccount}>
                <SelectTrigger id="folder-account" className="h-9 text-base md:text-[13px]">
                  <SelectValue placeholder="Choose an account" />
                </SelectTrigger>
                <SelectContent>
                  {accounts.map((account) => (
                    <SelectItem key={account.id} value={account.id}>{account.display_name} · {account.email}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="rounded-md border border-border">
              <div className="flex min-h-10 items-center gap-2 border-b border-border px-3 py-2">
                {path.length > 0 && (
                  <Button type="button" variant="ghost" size="sm" className="h-7 gap-1 px-2" onClick={goUp} disabled={folderLoading}>
                    <ArrowLeft className="h-3.5 w-3.5" /> Back
                  </Button>
                )}
                <p className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground">
                  {activeAccount?.email} / My OneDrive{path.map((folder) => ` / ${folder.name}`)}
                </p>
              </div>
              {error && <p role="alert" className="px-3 py-2 text-[12px] text-destructive">{error}</p>}
              {folderLoading && folders.length === 0 ? (
                <p className="px-3 py-4 text-[12px] text-muted-foreground">Loading folders…</p>
              ) : folders.length === 0 && !error ? (
                <p className="px-3 py-4 text-[12px] text-muted-foreground">No folders found here.</p>
              ) : (
                <div className="max-h-64 divide-y divide-border overflow-y-auto">
                  {folders.map((folder) => {
                    const selected = selectedFolders.some((item) => item.account_id === accountId && item.drive_id === folder.drive_id && item.folder_id === folder.id);
                    return (
                      <div key={`${folder.drive_id}:${folder.id}`} className="flex min-w-0 items-center gap-2 px-3 py-2">
                        <button type="button" className="min-w-0 flex-1 truncate text-left text-[13px] font-medium text-foreground hover:text-primary" onClick={() => openFolder(folder)} disabled={folderLoading}>
                          {folder.name}
                        </button>
                        <Button type="button" variant={selected ? "secondary" : "outline"} size="sm" className="h-7 shrink-0 px-2 text-[11px]" onClick={() => toggleFolder(folder)}>
                          {selected ? "Remove access" : "Allow"}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
              {nextLink && (
                <div className="border-t border-border p-2 text-center">
                  <Button type="button" variant="ghost" size="sm" onClick={() => void showFolderPage(accountId, driveId, path[path.length - 1]?.id, nextLink, true)} disabled={folderLoading}>
                    {folderLoading ? "Loading…" : "Load more folders"}
                  </Button>
                </div>
              )}
            </div>
          </>
        )}

        <div>
          <p className="mb-2 text-[12px] font-medium">Allowed folders</p>
          {selectedFolders.length === 0 ? (
            <p className="rounded-md border border-dashed border-border px-3 py-3 text-[12px] text-muted-foreground">
              No folders selected. The server will deny OneDrive file search until you allow a folder.
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {selectedFolders.map((folder) => {
                const account = accounts.find((item) => item.id === folder.account_id);
                return (
                  <Badge key={`${folder.account_id}:${folder.drive_id}:${folder.folder_id}`} variant="secondary" className="max-w-full gap-1 rounded-sm font-normal">
                    <span className="truncate">{account?.email || "Microsoft account"} · {folder.name}</span>
                    <button type="button" onClick={() => onChange(selectedFolders.filter((item) => !(item.account_id === folder.account_id && item.drive_id === folder.drive_id && item.folder_id === folder.folder_id)))} aria-label={`Remove ${folder.name}`} className="shrink-0 text-muted-foreground hover:text-foreground">×</button>
                  </Badge>
                );
              })}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}