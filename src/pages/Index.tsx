import { Link } from "react-router-dom";
import {
  ArrowRight,
  Calendar,
  Check,
  FileText,
  Globe,
  HardDrive,
  LayoutGrid,
  LogIn,
  Mail,
  MessageSquare,
  Shield,
  Zap,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { ThemeToggle } from "@/components/ThemeToggle";
import { MicrosoftDisclaimer } from "@/components/MicrosoftDisclaimer";

const FEATURES = [
  {
    icon: Mail,
    title: "Email",
    body: "Read, search, and summarize your inbox from any MCP-compatible client.",
  },
  {
    icon: Calendar,
    title: "Calendar",
    body: "View upcoming meetings, check availability, and pull full event details.",
  },
  {
    icon: HardDrive,
    title: "OneDrive",
    body: "Browse, search, and read your OneDrive files across personal and work accounts.",
  },
  {
    icon: MessageSquare,
    title: "Teams",
    body: "Search channels and chats, and let your client start a chat or send a reply when you turn that on.",
  },
];

const STEPS = [
  {
    n: "01",
    title: "Connect your account",
    body: "Add a personal or work Microsoft account. Choose the permissions you want to grant, including read and write access where available.",
  },
  {
    n: "02",
    title: "Add the MCP server",
    body: "Copy your personal MCP endpoint from Billing and add it to any client — Claude, ChatGPT, Cursor, VS Code, or your own agent.",
  },
  {
    n: "03",
    title: "Ask in plain language",
    body: `Ask "What did Priya send me about Q4 planning?" — the client reads your data and answers.`,
  },
];

const CLIENTS = [
  "Claude",
  "ChatGPT",
  "Cursor",
  "VS Code",
  "Windsurf",
  "Zed",
  "Custom agents",
];

const PLANS = [
  {
    name: "Free",
    price: "$0",
    cadence: "forever",
    blurb: "Enough to try it on one account.",
    features: [
      "1 connected account",
      "Read email and calendar",
      "20 emails per day",
      "Copy summaries manually",
    ],
    cta: "Start free",
    highlight: false,
  },
  {
    name: "Pro",
    price: "$19",
    cadence: "per month",
    blurb: "For people who live in their inbox.",
    features: [
      "Up to 5 connected accounts",
      "Shared mailboxes and shared calendars",
      "Unlimited email and calendar reads",
      "OneDrive and Teams access",
      "Focused-inbox and sender filters",
      "Priority sync",
    ],
    cta: "Upgrade to Pro",
    highlight: true,
  },
];

export default function Index() {
  const { user } = useAuth();
  const startHref = user ? "/inbox" : "/login?prompt=create";

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <header className="sticky top-0 z-50 border-b border-border bg-background/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-4 py-3 md:px-8">
          <Link to="/" className="flex items-center gap-2">
            <span
              data-app-icon
              className="grid h-8 w-8 place-items-center rounded-md bg-primary text-primary-foreground"
            >
              <LayoutGrid className="h-4 w-4" />
            </span>
            <div className="leading-tight">
              <span className="block font-display text-[13px] font-semibold">Connect-Me</span>
              <span className="block text-[10px] text-muted-foreground">MCP server</span>
            </div>
          </Link>
          <div className="flex items-center gap-1.5">
            <ThemeToggle />
            <Button asChild size="sm" className="gap-1.5">
              <a href={startHref}>
                <LogIn className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">
                  {user ? "Open connector" : "Sign in"}
                </span>
                <span className="sm:hidden">{user ? "Open" : "Sign in"}</span>
              </a>
            </Button>
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="hero-wash relative overflow-hidden border-b border-border">
        <div className="dot-grid absolute inset-0 opacity-40" aria-hidden="true" />
        <div className="relative mx-auto max-w-4xl px-4 py-16 text-center md:px-8 md:py-24">
          <Badge variant="secondary" className="mb-5 rounded-sm px-2 py-0.5 text-[11px] font-normal">
            Remote MCP server
          </Badge>
          <h1 className="mx-auto max-w-3xl font-display text-3xl font-bold leading-[1.08] tracking-tight md:text-5xl">
            Your Microsoft 365,{" "}
            <span className="text-gradient-primary">inside any AI client</span>
          </h1>
          <p className="mx-auto mt-4 max-w-2xl text-[15px] leading-relaxed text-muted-foreground md:text-base">
            Connect-Me is a remote MCP server for your personal and work Microsoft account — email,
            calendar, OneDrive, and Teams. Add one endpoint to Claude, ChatGPT, Cursor, VS Code, or
            your own agent, then read, search, and summarize your work data in plain language. No
            tab switching, no copy-paste archaeology.
          </p>
          <div className="mt-7 flex flex-col items-center justify-center gap-2.5 sm:flex-row">
            <Button asChild size="lg" className="w-full gap-1.5 sm:w-auto">
              <a href={startHref}>
                Get started
                <ArrowRight className="h-4 w-4" />
              </a>
            </Button>
            <Button asChild size="lg" variant="outline" className="w-full sm:w-auto">
              <Link to="/#how-it-works">See how it works</Link>
            </Button>
          </div>
          <p className="mt-4 flex items-center justify-center gap-1.5 text-[12px] text-muted-foreground">
            <Shield className="h-3.5 w-3.5" />
            Your Microsoft permissions stay in your control · disconnect any account in one click
          </p>
        </div>
      </section>

      {/* Features — 4-up grid, as in the source */}
      <section className="mx-auto max-w-5xl px-4 py-12 md:px-8 md:py-16">
        <div className="mb-6 flex items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-semibold tracking-tight md:text-2xl">
              Everything you already use, now askable
            </h2>
            <p className="mt-1 text-[13px] text-muted-foreground">
              One server covers the four places your work actually lives.
            </p>
          </div>
          <Badge
            variant="outline"
            className="hidden shrink-0 rounded-sm text-[11px] font-normal sm:flex"
          >
            4 surfaces
          </Badge>
        </div>

        <div className="stagger-children grid gap-3 sm:grid-cols-2 md:grid-cols-4">
          {FEATURES.map((feature) => (
            <Card key={feature.title} className="p-5 transition-colors hover:border-primary/40">
              <feature.icon className="mb-3 h-7 w-7 text-primary" />
              <h3 className="text-[13px] font-semibold">{feature.title}</h3>
              <p className="mt-1 text-[12.5px] leading-relaxed text-muted-foreground">
                {feature.body}
              </p>
            </Card>
          ))}
        </div>
      </section>

      {/* How it works */}
      <section id="how-it-works" className="border-y border-border bg-muted/40">
        <div className="mx-auto max-w-5xl px-4 py-12 md:px-8 md:py-16">
          <h2 className="font-display text-xl font-semibold tracking-tight md:text-2xl">
            Three steps, about two minutes
          </h2>
          <div className="mt-6 grid gap-3 md:grid-cols-3">
            {STEPS.map((step) => (
              <div key={step.n} className="rounded-md border border-border bg-card p-5">
                <span className="font-display text-2xl font-bold tabular-nums text-primary/30">
                  {step.n}
                </span>
                <h3 className="mt-2 text-[13px] font-semibold">{step.title}</h3>
                <p className="mt-1 text-[12.5px] leading-relaxed text-muted-foreground">
                  {step.body}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Client compatibility — the point of an MCP server */}
      <section className="mx-auto max-w-5xl px-4 py-10 md:px-8 md:py-12">
        <div className="rounded-md border border-border bg-card p-5">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-md bg-accent text-accent-foreground">
              <Globe className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-[15px] font-semibold tracking-tight">
                Works with any MCP client
              </h2>
              <p className="mt-1 max-w-2xl text-[12.5px] leading-relaxed text-muted-foreground">
                MCP is an open standard. If your client can connect to a remote MCP server, it works
                here — no per-client plugin, no extension to install.
              </p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {CLIENTS.map((client) => (
                  <span
                    key={client}
                    className="rounded-sm border border-border bg-background px-2 py-1 text-[11.5px] text-foreground/80"
                  >
                    {client}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="mx-auto max-w-4xl px-4 pb-12 pt-2 md:px-8 md:pb-16">
        <div className="mb-6 text-center">
          <h2 className="font-display text-xl font-semibold tracking-tight md:text-2xl">
            Simple pricing
          </h2>
          <p className="mt-1 text-[13px] text-muted-foreground">
            Start free. Upgrade when you want every account connected.
          </p>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          {PLANS.map((plan) => (
            <Card
              key={plan.name}
              className={
                plan.highlight ? "relative border-primary/40 p-6 ring-1 ring-primary/20" : "p-6"
              }
            >
              {plan.highlight && (
                <Badge className="absolute -top-2.5 left-6 h-5 rounded-sm px-1.5 text-[10px] font-medium">
                  Most popular
                </Badge>
              )}
              <h3 className="text-[13px] font-semibold uppercase tracking-wide text-muted-foreground">
                {plan.name}
              </h3>
              <p className="mt-1 font-display text-3xl font-bold tabular-nums">
                {plan.price}
                <span className="ml-1 text-[12px] font-normal text-muted-foreground">
                  {plan.cadence}
                </span>
              </p>
              <p className="mt-1 text-[12.5px] text-muted-foreground">{plan.blurb}</p>

              <Separator className="my-4" />

              <ul className="space-y-1.5">
                {plan.features.map((feature) => (
                  <li key={feature} className="flex items-start gap-2 text-[12.5px]">
                    <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                    <span className="text-foreground/85">{feature}</span>
                  </li>
                ))}
              </ul>

              <Button
                asChild
                className="mt-5 w-full gap-1.5"
                variant={plan.highlight ? "default" : "outline"}
              >
                <Link to={plan.highlight ? "/billing" : startHref}>
                  {plan.cta}
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </Button>
            </Card>
          ))}
        </div>
      </section>

      {/* CTA */}
      <section className="border-t border-border bg-muted/40">
        <div className="mx-auto max-w-3xl px-4 py-14 text-center md:px-8">
          <Zap className="mx-auto mb-3 h-6 w-6 text-primary" />
          <h2 className="font-display text-2xl font-semibold tracking-tight">
            Stop tab-switching to find out what happened
          </h2>
          <p className="mx-auto mt-2 max-w-xl text-[13.5px] leading-relaxed text-muted-foreground">
            Connect one account, then ask your AI client what you missed. It reads your mail and
            calendar, then answers in plain language.
          </p>
          <Button asChild size="lg" className="mt-6 gap-1.5">
            <a href={startHref}>
              Connect your account
              <ArrowRight className="h-4 w-4" />
            </a>
          </Button>
        </div>
      </section>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-2 px-4 py-5 text-[12px] text-muted-foreground md:flex-row md:px-8">
          <div className="flex items-center gap-2">
            <FileText className="h-3.5 w-3.5" />
            <span>&copy; {new Date().getFullYear()} Connect-Me. All rights reserved.</span>
          </div>
          <div className="flex items-center gap-4">
            <Link to="/billing" className="transition-colors hover:text-foreground">
              Billing
            </Link>
            <Link to="/accounts" className="transition-colors hover:text-foreground">
              Accounts
            </Link>
            <a href="/login" className="transition-colors hover:text-foreground">
              Sign in
            </a>
          </div>
        </div>
        <div className="mx-auto max-w-6xl border-t border-border/60 px-4 py-4 md:px-8">
          <MicrosoftDisclaimer className="max-w-3xl" />
        </div>
      </footer>
    </div>
  );
}