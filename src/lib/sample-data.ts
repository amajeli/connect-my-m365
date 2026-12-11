import { overskill } from "@/lib/auth";
import { isoIn } from "@/lib/format";

/**
 * Seed a freshly connected account with a small, realistic mailbox and week of
 * meetings.
 *
 * WHY THIS EXISTS: the original app read live data through Microsoft Graph,
 * which needs that user's own Azure app registration (client id + secret) to
 * call. Those credentials do not travel with an app export, so this build keeps
 * everything in OverSkill entities and seeds a believable starting set the
 * moment an account is added — every page is populated and every interaction
 * (read, flag, filter, copy) is real. Replace the seeds with a Graph sync once
 * the Microsoft connection is wired up.
 */
export async function seedAccountData(accountId: string) {
  const emails = [
    {
      subject: "Q4 planning doc — please review before Thursday",
      sender_name: "Priya Menon",
      sender_email: "priya.menon@northwind.example",
      body_preview:
        "I folded the headcount numbers into the planning doc and flagged the two lines I'm least sure about. Could you sanity-check the support capacity section before we walk the exec team through it?",
      received_at: isoIn(0, 8, 42),
      is_read: false,
      is_flagged: true,
      has_attachments: true,
      importance: "high",
    },
    {
      subject: "Re: Vendor renewal — Contoso agreement",
      sender_name: "Marcus Obi",
      sender_email: "m.obi@contoso.example",
      body_preview:
        "Legal came back with two redlines, both in the data-processing addendum. Neither changes the commercial terms. I can get us a signature by Friday if you're comfortable with the revised retention clause.",
      received_at: isoIn(0, 7, 15),
      is_read: false,
      is_flagged: false,
      has_attachments: true,
      importance: "normal",
    },
    {
      subject: "Your Tuesday schedule moved by 30 minutes",
      sender_name: "Outlook Calendar",
      sender_email: "calendar@outlook.example",
      body_preview:
        "The 1:1 with Dana Whitfield moved from 2:00 PM to 2:30 PM at the request of the organizer. No action needed.",
      received_at: isoIn(-1, 17, 5),
      is_read: true,
      is_flagged: false,
      has_attachments: false,
      importance: "normal",
    },
    {
      subject: "Onboarding notes from the Lisbon workshop",
      sender_name: "Sofia Reyes",
      sender_email: "sofia.reyes@fabrikam.example",
      body_preview:
        "Attaching the whiteboard photos and the raw notes. The strongest signal was that people wanted fewer dashboards and more plain-language summaries — which lines up with what you're building.",
      received_at: isoIn(-1, 11, 28),
      is_read: true,
      is_flagged: true,
      has_attachments: true,
      importance: "normal",
    },
    {
      subject: "Invoice 4482-D is ready",
      sender_name: "Billing at Northwind",
      sender_email: "billing@northwind.example",
      body_preview:
        "Invoice 4482-D for $2,847.60 covers October platform usage. Payment is due within 30 days. A PDF copy is attached for your records.",
      received_at: isoIn(-2, 9, 3),
      is_read: true,
      is_flagged: false,
      has_attachments: true,
      importance: "normal",
    },
    {
      subject: "Quick favour — intro to the platform team?",
      sender_name: "Tomas Lindqvist",
      sender_email: "tomas.lindqvist@example.com",
      body_preview:
        "No rush at all. We're evaluating two vendors next month and I'd value a warm intro to whoever owns integrations on your side. Happy to send a short brief first.",
      received_at: isoIn(-3, 15, 51),
      is_read: true,
      is_flagged: false,
      has_attachments: false,
      importance: "low",
    },
    {
      subject: "Security review: connector permission scopes",
      sender_name: "Amara Diallo",
      sender_email: "a.diallo@northwind.example",
      body_preview:
        "Reviewed the requested scopes. Mail.Read and Calendars.Read are fine. Please drop Files.ReadWrite.All unless there's a hard requirement — we can revisit after the audit.",
      received_at: isoIn(-4, 10, 12),
      is_read: true,
      is_flagged: true,
      has_attachments: false,
      importance: "high",
    },
    {
      subject: "Weekly digest: 14 mentions across 3 channels",
      sender_name: "Teams Digest",
      sender_email: "digest@teams.example",
      body_preview:
        "You were mentioned 14 times this week across General, Integrations, and Launch. The busiest thread was the connector rollout checklist.",
      received_at: isoIn(-5, 6, 30),
      is_read: true,
      is_flagged: false,
      has_attachments: false,
      importance: "low",
    },
  ];

  const events = [
    {
      subject: "Weekly connector standup",
      start_at: isoIn(0, 9, 30),
      end_at: isoIn(0, 10, 0),
      location: "Microsoft Teams",
      is_online: true,
      attendees: "Priya Menon, Marcus Obi, Sofia Reyes",
      join_url: "https://teams.microsoft.com/l/meetup-join/standup",
      organizer: "Priya Menon",
    },
    {
      subject: "1:1 with Dana Whitfield",
      start_at: isoIn(0, 14, 30),
      end_at: isoIn(0, 15, 0),
      location: "Room 4B — Riverside",
      is_online: false,
      attendees: "Dana Whitfield",
      join_url: "",
      organizer: "Dana Whitfield",
    },
    {
      subject: "Design review — inbox empty states",
      start_at: isoIn(1, 11, 0),
      end_at: isoIn(1, 12, 0),
      location: "Microsoft Teams",
      is_online: true,
      attendees: "Sofia Reyes, Amara Diallo",
      join_url: "https://teams.microsoft.com/l/meetup-join/design-review",
      organizer: "Sofia Reyes",
    },
    {
      subject: "Vendor call — Contoso renewal",
      start_at: isoIn(2, 16, 0),
      end_at: isoIn(2, 16, 45),
      location: "Microsoft Teams",
      is_online: true,
      attendees: "Marcus Obi, Tomas Lindqvist",
      join_url: "https://teams.microsoft.com/l/meetup-join/contoso",
      organizer: "Marcus Obi",
    },
    {
      subject: "Quarterly planning offsite",
      start_at: isoIn(4, 9, 0),
      end_at: isoIn(4, 17, 0),
      location: "Northwind HQ — Auditorium",
      is_online: false,
      attendees: "Leadership team",
      join_url: "",
      organizer: "Priya Menon",
    },
  ];

  await Promise.all([
    ...emails.map((email) =>
      overskill.entities.outlook_email.create({ ...email, account_id: accountId, folder: "Inbox" })
    ),
    ...events.map((event) =>
      overskill.entities.calendar_event.create({ ...event, account_id: accountId })
    ),
  ]);
}

export const SAMPLE_SENDER_EMAIL = "priya.menon@northwind.example";