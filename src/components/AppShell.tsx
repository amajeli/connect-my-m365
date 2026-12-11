import { useEffect, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import {
  Calendar,
  CreditCard,
  KeyRound,
  LayoutGrid,
  LogOut,
  Mail,
  Plus,
  Settings,
  SlidersHorizontal,
  ChevronLeft,
  Menu,
  Lock,
  Users,
} from "lucide-react";
import { useAuth, overskill } from "@/lib/auth";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ThemeToggle } from "@/components/ThemeToggle";
import { MicrosoftDisclaimer } from "@/components/MicrosoftDisclaimer";
import { initialsFrom, hueFor } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface ConnectorAccount {
  id: string;
  email: string;
  display_name: string;
  account_type: string;
  status?: string;
}

const navItems = [
  { title: "Inbox", url: "/inbox", icon: Mail },
  { title: "Calendar", url: "/calendar", icon: Calendar },
  { title: "Accounts", url: "/accounts", icon: Settings },
  { title: "Shared access", url: "/shared", icon: Users },
  { title: "Permissions", url: "/permissions", icon: KeyRound },
  { title: "Vault", url: "/vault", icon: Lock },
  { title: "Connector Settings", url: "/connector-settings", icon: SlidersHorizontal },
  { title: "Billing", url: "/billing", icon: CreditCard },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [accounts, setAccounts] = useState<ConnectorAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    overskill.entities.connector_account
      .list("-created_at")
      .then((rows) => {
        if (!cancelled) setAccounts(rows as ConnectorAccount[]);
      })
      .catch((error) => {
        console.error("Failed to load connected accounts:", error);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user, location.pathname]);

  const handleLogout = async () => {
    await logout();
    navigate("/logged-out");
  };

  return (
    <div className="min-h-screen bg-background">
      <div className="flex">
        {/* Sidebar */}
        <aside
          className={cn(
            "sticky top-0 hidden h-screen shrink-0 flex-col border-r border-sidebar-border bg-sidebar-background text-sidebar-foreground transition-[width] duration-200 md:flex",
            collapsed ? "w-[68px]" : "w-64"
          )}
        >
          <div className="flex items-center gap-2 px-4 py-4">
            <span
              data-app-icon
              className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-primary text-primary-foreground"
            >
              <LayoutGrid className="h-4 w-4" />
            </span>
            {!collapsed && (
              <div className="min-w-0">
                <h2 className="truncate font-display text-[13px] font-semibold leading-tight">
                  Connect-Me
                </h2>
                <p className="truncate text-[11px] text-muted-foreground">MCP server</p>
              </div>
            )}
          </div>

          <div className="mx-3 h-px bg-sidebar-border" />

          <nav className="flex-1 space-y-0.5 overflow-y-auto p-2">
            {!collapsed && (
              <p className="px-2 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">
                Navigation
              </p>
            )}
            {navItems.map((item) => (
              <NavLink
                key={item.title}
                to={item.url}
                title={collapsed ? item.title : undefined}
                className={({ isActive }) =>
                  cn(
                    "flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] font-medium transition-colors",
                    isActive
                      ? "bg-sidebar-accent text-sidebar-accent-foreground"
                      : "text-sidebar-foreground/80 hover:bg-muted hover:text-sidebar-foreground"
                  )
                }
              >
                <item.icon className="h-4 w-4 shrink-0" />
                {!collapsed && <span className="truncate">{item.title}</span>}
              </NavLink>
            ))}

            <div className="my-2 h-px bg-sidebar-border" />

            {!collapsed && (
              <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">
                Connected accounts
              </p>
            )}

            {loading ? (
              <div className="space-y-1.5 px-1 py-1">
                <Skeleton className="h-8 w-full rounded-md" />
                <Skeleton className="h-8 w-full rounded-md" />
              </div>
            ) : accounts.length === 0 ? (
              !collapsed && (
                <p className="px-2 py-1 text-[11px] leading-relaxed text-muted-foreground">
                  No accounts yet.
                </p>
              )
            ) : (
              accounts.map((account) => (
                <div
                  key={account.id}
                  title={account.email}
                  className="flex items-center gap-2 rounded-md px-2.5 py-1.5"
                >
                  <Avatar className="h-6 w-6 shrink-0">
                    <AvatarFallback
                      className="text-[10px] font-semibold text-white"
                      style={{ backgroundColor: `hsl(${hueFor(account.email)} 45% 48%)` }}
                    >
                      {initialsFrom(account.display_name)}
                    </AvatarFallback>
                  </Avatar>
                  {!collapsed && (
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12px] font-medium leading-tight">
                        {account.display_name}
                      </p>
                      <p className="truncate text-[10px] text-muted-foreground">{account.email}</p>
                    </div>
                  )}
                </div>
              ))
            )}

            <Button
              asChild
              variant="ghost"
              size="sm"
              className="mt-1 w-full justify-start gap-2 px-2.5 text-[12px] text-muted-foreground"
            >
              <Link to="/accounts">
                <Plus className="h-3.5 w-3.5" />
                {!collapsed && "Add account"}
              </Link>
            </Button>
          </nav>

          <div className="mx-3 h-px bg-sidebar-border" />

          <div className="p-2">
            <button
              onClick={() => setCollapsed((value) => !value)}
              className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-[12px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {collapsed ? (
                <Menu className="h-4 w-4" />
              ) : (
                <>
                  <ChevronLeft className="h-4 w-4" />
                  <span>Collapse</span>
                </>
              )}
            </button>
          </div>
        </aside>

        {/* Main column */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-border bg-background/90 px-4 py-2.5 backdrop-blur md:px-6">
            <div className="flex items-center gap-2 md:hidden">
              <span
                data-app-icon
                className="grid h-7 w-7 place-items-center rounded-md bg-primary text-primary-foreground"
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </span>
              <span className="font-display text-[13px] font-semibold">Connect-Me</span>
            </div>

            <div className="hidden items-center gap-2 md:flex">
              <Badge variant="secondary" className="rounded-sm font-normal">
                MCP connector
              </Badge>
              <span className="text-[12px] text-muted-foreground">
                {accounts.length > 0
                  ? `${accounts.length} account${accounts.length === 1 ? "" : "s"} connected`
                  : "No accounts connected"}
              </span>
            </div>

            <div className="flex items-center gap-1">
              <ThemeToggle />
              {user && (
                <div className="flex items-center gap-2 pl-1">
                  <Avatar className="h-7 w-7">
                    <AvatarFallback className="bg-muted text-[10px] font-semibold text-foreground">
                      {initialsFrom(user.name || user.email)}
                    </AvatarFallback>
                  </Avatar>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 text-muted-foreground"
                    onClick={handleLogout}
                    aria-label="Log out"
                    title="Log out"
                  >
                    <LogOut className="h-4 w-4" />
                  </Button>
                </div>
              )}
            </div>
          </header>

          <main className="min-w-0 flex-1">{children}</main>

          {/* Legal notice — trademark attribution, carried by every page */}
          <footer className="border-t border-border px-4 py-4 md:px-6">
            <MicrosoftDisclaimer className="mx-auto max-w-2xl text-center" />
          </footer>

          {/* Mobile nav */}
          <nav className="sticky bottom-0 z-40 flex border-t border-border bg-background md:hidden">
            {navItems.map((item) => (
              <NavLink
                key={item.title}
                to={item.url}
                className={({ isActive }) =>
                  cn(
                    "flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px] font-medium transition-colors",
                    isActive ? "text-primary" : "text-muted-foreground"
                  )
                }
              >
                <item.icon className="h-4 w-4" />
                {item.title.split(" ")[0]}
              </NavLink>
            ))}
          </nav>
        </div>
      </div>
    </div>
  );
}

export default AppShell;