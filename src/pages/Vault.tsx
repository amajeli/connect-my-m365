import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { overskill, useAuth } from "@/lib/auth";
import { AppShell } from "@/components/AppShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/components/ui/sonner";
import { parseUTC } from "@/lib/utils";

interface SecretRow {
  id: string;
  name: string;
  secret_value: string;
  category?: string;
  notes?: string;
  created_at?: string;
}

const CATEGORIES = [
  { value: "api_key", label: "API key" },
  { value: "password", label: "Password" },
  { value: "token", label: "Token" },
  { value: "license", label: "License" },
  { value: "other", label: "Other" },
] as const;

const EMPTY_FORM = { name: "", secret_value: "", category: "other", notes: "" };

function categoryLabel(value?: string) {
  return CATEGORIES.find((c) => c.value === value)?.label ?? "Other";
}

export default function VaultPage() {
  const { user, loading: authLoading } = useAuth();
  const [secrets, setSecrets] = useState<SecretRow[]>([]);
  const [status, setStatus] = useState<"loading" | "success" | "error">("loading");
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<SecretRow | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<SecretRow | null>(null);

  const load = async () => {
    try {
      setStatus("loading");
      const rows = await overskill.entities.secret.list("-created_at");
      setSecrets((rows || []) as SecretRow[]);
      setStatus("success");
    } catch (error) {
      console.error("Failed to load secrets:", error);
      setStatus("error");
      toast.error((error as { message?: string })?.message || "Couldn't load your vault.");
    }
  };

  useEffect(() => {
    if (authLoading || !user) return;
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, user]);

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setDialogOpen(true);
  };

  const openEdit = (secret: SecretRow) => {
    setEditing(secret);
    setForm({
      name: secret.name,
      secret_value: secret.secret_value,
      category: secret.category || "other",
      notes: secret.notes || "",
    });
    setDialogOpen(true);
  };

  const handleSave = async () => {
    const name = form.name.trim();
    const value = form.secret_value.trim();
    if (!name) {
      toast.error("Give this secret a name.");
      return;
    }
    if (!value) {
      toast.error("Enter the secret value.");
      return;
    }

    setSaving(true);
    try {
      if (editing) {
        await overskill.entities.secret.update(editing.id, {
          name,
          secret_value: value,
          category: form.category,
          notes: form.notes.trim(),
        });
      } else {
        await overskill.entities.secret.create({
          name,
          secret_value: value,
          category: form.category,
          notes: form.notes.trim(),
        });
      }
      await load();
      setDialogOpen(false);
      setEditing(null);
      setForm(EMPTY_FORM);
      toast.success(editing ? "Secret updated" : "Secret saved");
    } catch (error) {
      console.error("Failed to save secret:", error);
      toast.error((error as { message?: string })?.message || "Couldn't save that secret.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!pendingDelete) return;
    const target = pendingDelete;
    setPendingDelete(null);
    try {
      await overskill.entities.secret.delete(target.id);
      setSecrets((prev) => prev.filter((s) => s.id !== target.id));
      setRevealed((prev) => {
        const next = { ...prev };
        delete next[target.id];
        return next;
      });
      toast.success("Secret deleted");
    } catch (error) {
      console.error("Failed to delete secret:", error);
      toast.error("Couldn't delete that secret.");
    }
  };

  const copyValue = async (secret: SecretRow) => {
    try {
      await navigator.clipboard.writeText(secret.secret_value);
      setCopiedId(secret.id);
      toast.success("Copied to clipboard");
      window.setTimeout(() => setCopiedId((id) => (id === secret.id ? null : id)), 1500);
    } catch {
      toast.error("Couldn't copy. Reveal the value and select it manually.");
    }
  };

  const sorted = useMemo(() => secrets, [secrets]);

  return (
    <AppShell>
      <div className="mx-auto max-w-2xl px-4 py-5 md:px-6">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-xl font-semibold tracking-tight">Vault</h1>
            <p className="mt-0.5 text-[13px] text-muted-foreground">
              Keys, tokens, and passwords — private to your account
            </p>
          </div>
          <Button size="sm" className="gap-1.5" onClick={openCreate}>
            <Plus className="h-3.5 w-3.5" />
            Add secret
          </Button>
        </div>

        <div className="mb-3 flex items-start gap-2.5 rounded-md border border-border bg-muted/40 p-3">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          <p className="text-[12px] leading-relaxed text-muted-foreground">
            Your vault is private to your account — no one else can read it. Values stay masked
            until you reveal them.
          </p>
        </div>

        {status === "loading" ? (
          <div className="space-y-3">
            {Array.from({ length: 3 }).map((_, index) => (
              <Skeleton key={index} className="h-20 w-full rounded-md" />
            ))}
          </div>
        ) : status === "error" ? (
          <Card className="p-8 text-center">
            <AlertCircle className="mx-auto mb-3 h-7 w-7 text-destructive" />
            <p className="font-medium">We couldn't load your vault</p>
            <Button variant="outline" size="sm" className="mt-4" onClick={load}>
              Retry
            </Button>
          </Card>
        ) : sorted.length === 0 ? (
          <Card className="p-10 text-center">
            <KeyRound className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
            <p className="font-medium">Your vault is empty</p>
            <p className="mx-auto mt-1 max-w-sm text-[13px] text-muted-foreground">
              Store API keys, tokens, and passwords here so they're safe and easy to find.
            </p>
            <Button size="sm" className="mt-4 gap-1.5" onClick={openCreate}>
              <Plus className="h-3.5 w-3.5" />
              Add your first secret
            </Button>
          </Card>
        ) : (
          <div className="stagger-children space-y-3">
            {sorted.map((secret) => {
              const isRevealed = !!revealed[secret.id];
              return (
                <Card key={secret.id} className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="truncate text-[14px] font-medium">{secret.name}</h3>
                        <Badge
                          variant="secondary"
                          className="h-5 rounded-sm px-1.5 text-[10px] font-normal"
                        >
                          {categoryLabel(secret.category)}
                        </Badge>
                      </div>

                      <p className="mt-1.5 select-all break-all font-mono text-[12.5px] text-foreground/80">
                        {isRevealed ? secret.secret_value : "••••••••••••••••"}
                      </p>

                      {secret.notes ? (
                        <p className="mt-1.5 text-[12px] text-muted-foreground">{secret.notes}</p>
                      ) : null}

                      {secret.created_at ? (
                        <p className="mt-2 text-[10.5px] text-muted-foreground">
                          Added {parseUTC(secret.created_at).toLocaleDateString()}
                        </p>
                      ) : null}
                    </div>

                    <div className="flex shrink-0 items-center gap-0.5">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground"
                        onClick={() =>
                          setRevealed((prev) => ({ ...prev, [secret.id]: !prev[secret.id] }))
                        }
                        aria-label={isRevealed ? "Hide value" : "Reveal value"}
                        title={isRevealed ? "Hide value" : "Reveal value"}
                      >
                        {isRevealed ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground"
                        onClick={() => copyValue(secret)}
                        aria-label="Copy value"
                        title="Copy value"
                      >
                        {copiedId === secret.id ? (
                          <Check className="h-4 w-4 text-primary" />
                        ) : (
                          <Copy className="h-4 w-4" />
                        )}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground"
                        onClick={() => openEdit(secret)}
                        aria-label="Edit secret"
                        title="Edit secret"
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-destructive hover:bg-destructive/10 hover:text-destructive"
                        onClick={() => setPendingDelete(secret)}
                        aria-label="Delete secret"
                        title="Delete secret"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {/* Add / edit dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-display">
              {editing ? "Edit secret" : "Add a secret"}
            </DialogTitle>
            <DialogDescription className="text-[13px]">
              Stored privately in your account. Only you can read it.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3.5 py-1">
            <div className="space-y-1.5">
              <Label htmlFor="secret-name" className="text-[12px]">
                Name
              </Label>
              <Input
                id="secret-name"
                value={form.name}
                onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
                placeholder="OpenAI API key"
                className="h-9 text-base md:text-[13px]"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="secret-value" className="text-[12px]">
                Secret value
              </Label>
              <Input
                id="secret-value"
                type="password"
                autoComplete="off"
                value={form.secret_value}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, secret_value: event.target.value }))
                }
                placeholder="sk-..."
                className="h-9 font-mono text-base md:text-[13px]"
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-[12px]">Category</Label>
              <Select
                value={form.category}
                onValueChange={(value) => setForm((prev) => ({ ...prev, category: value }))}
              >
                <SelectTrigger className="h-9 text-[13px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CATEGORIES.map((category) => (
                    <SelectItem key={category.value} value={category.value}>
                      {category.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="secret-notes" className="text-[12px]">
                Notes <span className="text-muted-foreground">(optional)</span>
              </Label>
              <Textarea
                id="secret-notes"
                value={form.notes}
                onChange={(event) => setForm((prev) => ({ ...prev, notes: event.target.value }))}
                placeholder="Where it's used, when to rotate it…"
                rows={2}
                className="text-base md:text-[13px]"
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" onClick={handleSave} disabled={saving}>
              {saving ? "Saving…" : editing ? "Save changes" : "Save secret"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation */}
      <Dialog open={!!pendingDelete} onOpenChange={(open) => !open && setPendingDelete(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-display">Delete this secret?</DialogTitle>
            <DialogDescription className="text-[13px]">
              {pendingDelete?.name} will be permanently removed from your vault. This can't be
              undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setPendingDelete(null)}>
              Cancel
            </Button>
            <Button variant="destructive" size="sm" onClick={handleDelete}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}