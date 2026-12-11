/**
 * Legal notice: Microsoft's product names are Microsoft trademarks, and
 * Connect-Me is an independent product with no Microsoft affiliation.
 *
 * Rendered by AppShell (so every signed-in page carries it) and by the public
 * home page footer. One source of truth — the wording is legal copy, so it is
 * defined here once rather than repeated per page.
 */
import { cn } from "@/lib/utils";

/** Product names that are trademarks of the Microsoft group of companies. */
const MICROSOFT_MARKS = [
  "Microsoft",
  "Microsoft 365",
  "SharePoint",
  "Teams",
  "Outlook",
  "Azure",
];

export function MicrosoftDisclaimer({ className }: { className?: string }) {
  return (
    <p className={cn("text-[11px] leading-relaxed text-muted-foreground", className)}>
      {MICROSOFT_MARKS.join(", ")} are trademarks of the Microsoft group of companies.{" "}
      <span className="text-foreground/75">Connect-Me is an independent product</span> and is not
      affiliated with, endorsed by, or sponsored by Microsoft.
    </p>
  );
}

export default MicrosoftDisclaimer;