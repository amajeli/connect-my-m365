import { useEffect, useState } from "react";
import { Check, Copy, KeyRound, Plus, SlidersHorizontal, X } from "lucide-react";
import { overskill, useAuth, getAuthToken } from "@/lib/auth";
import { parseAllowedDriveFolders, type AllowedDriveFolder } from "@/lib/onedrive-folders";
import { OneDriveFolderPicker } from "@/components/OneDriveFolderPicker";
import { AppShell } from "@/components/AppShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/sonner";

interface ConnectorSetting {
  id: string;
  focused_only: boolean;
  approved_senders: string;
  allowed_folders: string;
}

function splitList(value?: string | null): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function hasLegacyFolderSelection(value?: string | null): boolean {
  const raw = String(value || "").trim();
  if (!raw) return false;

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return true;
    return parsed.some((entry) => {
      if (!entry || typeof entry !== "object") return true;
      const folder = entry as Partial<AllowedDriveFolder>;
      return !String(folder.account_id || "").trim() ||
        !String(folder.drive_id || "").trim() ||
        !String(folder.folder_id || "").trim();
    });
  } catch {
    return true;
  }
}

export default function ConnectorSettingsPage() {
  const { user, loading: authLoading } = useAuth();
  const [focusedOnly, setFocusedOnly] = useState(false);
  const [senders, setSenders] = useState<string[]>([]);
  const [folders, setFolders] = useState<AllowedDriveFolder[]>([]);
  const [legacyFoldersDetected, setLegacyFoldersDetected] = useState(false);
  const [senderInput, setSenderInput] = useState("");
  const [status, setStatus] = useState<"loading" | "success" | "error">("loading");
  const [saving, setSaving] = useState(false);
  const mcpEndpoint = String(import.meta.env.VITE_MCP_ENDPOINT_URL || `${import.meta.env.VITE_APP_URL || window.location.origin}/mcp`).replace(/\/$/, "");

  useEffect(() => {
    if (authLoading || !user) return;
    let cancelled = false;

    (async () => {
      try {
        const rows = (await overskill.entities.connector_setting.list({ orderBy: "-updated_at", limit: 1 })) as ConnectorSetting[];
        if (cancelled) return;
        const existing = rows?.[0];
        if (existing) {
          setFocusedOnly(!!existing.focused_only);
          setSenders(splitList(existing.approved_senders));
          setLegacyFoldersDetected(hasLegacyFolderSelection(existing.allowed_folders));
          setFolders(parseAllowedDriveFolders(existing.allowed_folders));
        }
        setStatus("success");
      } catch (error) {
        console.error("Failed to load connector settings:", error);
        if (!cancelled) setStatus("error");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authLoading, user]);

  const copyMcpValue = async (value: string, label: string) => {
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        copied = true;
      }
    } catch {
      // Clipboard access can be unavailable or denied in embedded contexts.
    }

    if (!copied) {
      let fallback: HTMLTextAreaElement | null = null;
      try {
        fallback = document.createElement("textarea");
        fallback.value = value;
        fallback.setAttribute("readonly", "");
        fallback.style.position = "fixed";
        fallback.style.left = "-9999px";
        fallback.style.top = "0";
        fallback.style.opacity = "0";
        document.body.appendChild(fallback);
        fallback.focus();
        fallback.select();
        fallback.setSelectionRange(0, fallback.value.length);
        copied = document.execCommand("copy");
      } catch {
        copied = false;
      } finally {
        fallback?.remove();
      }
    }

    if (copied) {
      toast.success(`${label} copied`);
    } else {
      toast.error(`Couldn't copy ${label.toLowerCase()}. Select and copy the address manually.`);
    }
  };

  const addSender = () => {
    const value = senderInput.trim().toLowerCase();
    if (!value) return;
    if (senders.includes(value)) {
      setSenderInput("");
      return;
    }
    setSenders((prev) => [...prev, value]);
    setSenderInput("");
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const token = getAuthToken();
      if (!token) throw new Error("Your session expired. Sign in again to save connector settings.");
      const response = await fetch("/api/connector-settings", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          focused_only: focusedOnly,
          approved_senders: senders.join(","),
          folders,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const ref = data.ref ? ` (ref: ${data.ref})` : "";
        throw new Error(`${data.error || "Couldn't save connector settings."}${ref}`);
      }
      if (Array.isArray(data.folders)) {
        setFolders(data.folders as AllowedDriveFolder[]);
        setLegacyFoldersDetected(false);
      }
      toast.success("Connector settings saved");
    } catch (error) {
      console.error("Failed to save connector settings:", error);
      toast.error((error as { message?: string })?.message || "Couldn't save your settings.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppShell>
      <div className="mx-auto max-w-2xl px-4 py-5 md:px-6">
        <div className="mb-5">
          <h1 className="font-display text-xl font-semibold tracking-tight">Connector settings</h1>
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            Control exactly what your AI client can read from your Microsoft 365 account
          </p>
        </div>

        {status === "loading" ? (
          <div className="space-y-3">
            <Skeleton className="h-32 w-full rounded-md" />
            <Skeleton className="h-40 w-full rounded-md" />
          </div>
        ) : (
          <div className="space-y-4">
            <Card className="border-primary/25">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-[14px] font-semibold">
                  <KeyRound className="h-4 w-4" />
                  Remote MCP connection
                </CardTitle>
                <CardDescription className="text-[12px]">
                  Connect any Streamable HTTP MCP client to your Microsoft 365 data.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div>
                  <Label className="text-[12px]">Production endpoint</Label>
                  <div className="mt-1 flex min-w-0 flex-col gap-2 sm:flex-row">
                    <code className="min-w-0 flex-1 break-all rounded-md border border-border bg-muted px-3 py-2 font-mono text-[12px] text-foreground">{mcpEndpoint}</code>
                    <Button type="button" variant="outline" size="sm" className="h-10 gap-1.5" onClick={() => copyMcpValue(mcpEndpoint, "MCP address")}>
                      <Copy className="h-3.5 w-3.5" /> Copy address
                    </Button>
                  </div>
                </div>
                <p className="text-[12px] leading-relaxed text-muted-foreground">
                  Read tools cover Outlook, calendar, OneDrive, and Teams. Teams tools can also create chats and post messages, but only when you turn on the matching write permission for that account. OneDrive search only returns content inside saved folder selections.
                </p>
                <div className="rounded-md border border-border bg-muted/40 p-3 text-[12px] leading-relaxed">
                  <p className="font-medium text-foreground">Connect with OAuth</p>
                  <p className="mt-0.5 text-muted-foreground">Your MCP client discovers Connect-Me's OAuth settings automatically. Sign in with Connect-Me and approve access there; no personal credential needs to be generated or pasted.</p>
                </div>
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  Access follows your Microsoft consent. MCP authorization uses OAuth; your MCP client receives its own short-lived access token after you approve. Reconnect accounts to approve OneDrive and Teams scopes, including Teams sending; channel-message access may require your Microsoft 365 administrator's consent.
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-[14px] font-semibold">
                  <SlidersHorizontal className="h-4 w-4" />
                  Mail scope
                </CardTitle>
                <CardDescription className="text-[12px]">
                  Narrow what the connector exposes to your AI client
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-[13px] font-medium">Focused inbox only</p>
                    <p className="mt-0.5 text-[12px] leading-relaxed text-muted-foreground">
                      Exclude newsletters, notifications, and bulk mail so summaries stay signal-heavy.
                    </p>
                  </div>
                  <Switch checked={focusedOnly} onCheckedChange={setFocusedOnly} />
                </div>

                <Separator />

                <div>
                  <Label className="text-[12px]">Approved senders</Label>
                  <p className="mb-2 mt-0.5 text-[12px] text-muted-foreground">
                    If set, only mail from these addresses is readable.
                  </p>
                  <div className="flex gap-2">
                    <Input
                      value={senderInput}
                      onChange={(event) => setSenderInput(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          addSender();
                        }
                      }}
                      placeholder="someone@company.com"
                      className="h-9 text-base md:text-[13px]"
                    />
                    <Button variant="outline" size="sm" className="h-9 shrink-0 gap-1" onClick={addSender}>
                      <Plus className="h-3.5 w-3.5" />
                      Add
                    </Button>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {senders.length === 0 ? (
                      <p className="text-[12px] text-muted-foreground">
                        No restriction — all senders are readable.
                      </p>
                    ) : (
                      senders.map((sender) => (
                        <Badge key={sender} variant="secondary" className="gap-1 rounded-sm font-normal">
                          {sender}
                          <button
                            onClick={() => setSenders((prev) => prev.filter((item) => item !== sender))}
                            aria-label={`Remove ${sender}`}
                            className="text-muted-foreground hover:text-foreground"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </Badge>
                      ))
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>

            {legacyFoldersDetected && (
              <p role="status" className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12px] leading-relaxed text-foreground">
                Your saved folder names use an older format and are not active access controls. Select the folders again above, then press Save settings. OneDrive search remains blocked until the server validates and saves these folder IDs.
              </p>
            )}
            <OneDriveFolderPicker selectedFolders={folders} onChange={setFolders} />
            <p className="-mt-2 text-[12px] text-muted-foreground">
              Folder changes stay pending until you press Save settings.
            </p>

            <div className="flex justify-end gap-2">
              <Button size="sm" className="gap-1.5" onClick={handleSave} disabled={saving}>
                <Check className="h-3.5 w-3.5" />
                {saving ? "Saving…" : "Save settings"}
              </Button>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}