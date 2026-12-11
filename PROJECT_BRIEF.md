# Project: Connect-Me

## Identity
**What:** A remote MCP server for Microsoft 365. It lets users read, search, and summarize their Outlook email, calendar, OneDrive, and Teams data through natural-language conversation in ANY MCP-compatible client (Claude, ChatGPT, Cursor, VS Code, Windsurf, Zed, custom agents), not tied to one vendor. Includes account management, connector settings, and tiered billing.
**Type:** SaaS (remote MCP server / productivity tool with subscription billing)
**Theme/Brand:** Connect-Me, a Microsoft 365 integration with a clean, utilitarian look (Microsoft blue #0078D4 accents, shadcn-style components, light/dark theme support). Tagline: "Microsoft 365 MCP server for any AI client."

## Target Audience
Knowledge workers and professionals who use Microsoft 365 for personal and work email and calendars and want to use their AI client of choice to summarize inboxes, prep for meetings, and find files without switching apps. Likely users who manage multiple Microsoft accounts (personal and work) and want controlled, permission-scoped AI access to their data. Client-agnostic by design, so users are not locked into a single AI vendor.

## Key Goals
- Let users connect multiple Microsoft accounts and manage them from one place
- Surface inbox, calendar, and OneDrive data in a clean UI and make it easy to copy into any AI client
- Give users control over what their AI client can access (focused-inbox filtering, approved senders, allowed OneDrive folders)
- Stay client-agnostic: one MCP endpoint that works across every MCP-compatible client
- Offer free, paid, and admin subscription tiers with checkout and billing management

## Design Direction
- **Style:** Modern, minimal, utilitarian productivity tool
- **Colors:** Microsoft blue (#0078D4) accents on a neutral background, with light and dark modes
- **Tone:** Professional and straightforward

## Architecture Decisions
- Billing is handled through OverSkill Payments (not Stripe directly); the app does not currently use Stripe
- Entities for accounts, settings, and subscriptions
- Microsoft sign-in must open in a top-level browser window, not inside a preview frame
- Connect-Me uses delegated Microsoft permissions: it acts only for the signed-in user, within what that user and tenant admin have approved
- Microsoft OAuth uses the common authority (`/common`) for work/school and personal accounts; the Entra app registration must allow any organization + personal Microsoft accounts
- MCP access uses OAuth against `https://connect-my-m365.overskill.app/mcp`; no separate personal bearer credential is issued
- `VITE_OAUTH_CLIENT_ID` signs users into Connect-Me and is not the Microsoft client
- Permissions shown for personal accounts are marked "Unavailable for Personal Accounts" where they do not apply, so users do not assume a Pro purchase unlocks them
- Users can connect up to five Microsoft accounts per login, including shared mailboxes; on Pro work accounts, shared mailbox and shared calendar read access is requested as part of the standard connection

## Recent Work
*Last updated: 2026-11-17 20:57 UTC*
- Multi-account support: up to five connected Microsoft accounts per login, including shared mailboxes
- Preview v1.10.8: Personal-account permissions now marked "Unavailable for Personal Accounts" in the UI; ready to review in preview, production not yet updated
- Preview v1.10.7: Microsoft account type detection and per-account permission display reviewed; ready to review in preview, production not yet updated
- Preview v1.9.2: Copy Address on Connector Settings fix ready to review; production not yet updated
- Preview v1.8.4: Billing page shows all subscription options; Manage subscription no longer sends users to whop.com
- Preview v1.8.3: Inbox "Copy for AI" clipboard error addressed; ready to review in preview
- Fixed "g is not defined" error when adding a work account: Base64URL encoding regex corrected in the Microsoft authorization flow
- MCP connector switched to OAuth on the configured endpoint; the personal bearer token UI, API route, and related storage were removed
- Billing moved to OverSkill Payments; earnings balance and payout setup to be verified in the Payments tab
- Security priorities for paid release: encrypt the stored credentials vault and resolve demo-data vs. real Graph data
- Work-account tenants need an admin to approve the app's permissions before users can connect; connect flow must open in a top-level window
- Preview v1.4.0 through v1.6.0: missing Microsoft permissions restored (v1.2.0), secure secret storage added (v1.3.0), MCP endpoint generation requested; production not yet updated
- Credit usage and Stripe merchant setup concerns raised; no code fix confirmed yet

---
*This brief helps maintain context across conversations. The user can edit this in Settings.*
