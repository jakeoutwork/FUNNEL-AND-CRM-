# Outwork Social CRM

The Paid Video Lead Engine funnel, now backed by its own CRM. Zapier is gone.
The database is the source of truth; only a confirmed Calendly webhook event
ever marks a call as booked.

```
Visitor → index.html → apply.html → POST /api/apply → Supabase (leads)
                                          ├→ email jake@outworksocial.co.uk
                                          └→ qualified? → thank-you.html (Calendly)
                                                          non-qual → DWY Calendly
Calendly booking → webhook /api/webhooks/calendly → booking stored →
lead → CALL BOOKED → 📅 email → dashboard updates
```

## Project structure

```
public/                    ← the funnel, byte-identical design
  index.html                 unchanged
  apply.html                 CHANGED: posts to /api/apply instead of Zapier;
                             success now = confirmed database save
  thank-you.html             unchanged (Calendly prefill + sessionStorage intact)
  favicon.ico
  assets/                    ⚠️ COPY YOUR EXISTING assets/ FOLDER IN HERE
                             (fonts, logos, videos, case-studies — they were in
                             the old Netlify upload and are not in this repo)
supabase/
  migrations/0001_schema.sql   tables, enums, triggers, first-user-is-admin
  migrations/0002_rls.sql      row level security
  seed-demo.sql                OPTIONAL demo data, clearly tagged, never for prod
src/
  middleware.ts              session refresh + /crm auth redirect
  lib/
    shared.ts                validation schemas, stage/label constants, server-side qualification
    leads.ts                 dedupe-by-email upsert + submission history
    email.ts                 Resend notifications + email_log
    auth.ts                  requireUser / activity helper
    supabase/                admin (service role) · server (RLS) · browser clients
  app/
    api/apply                public form endpoint (replaces the Zapier hook)
    api/webhooks/calendly    signed webhook: invitee.created / invitee.canceled
    api/leads …              authenticated CRM API (list, patch, stage, notes, tasks)
    api/import               CSV import (admin only)
    crm/                     login, dashboard, leads, lead profile, pipeline,
                             tasks, calendar, reports, settings, import
```

## Database

**leads** — one clean row per person (email unique, case-insensitive). Identity,
latest qualification, all CRM fields (stage, owner, priority, estimated_value,
follow-ups, won/lost timestamps, lost_reason), first-touch attribution, and a
nullable `company_name` ready for when the quiz asks for it.
**lead_submissions** — every application verbatim, with that touch's full UTM set.
**calendly_bookings** — one row per real booking, unique on invitee URI
(webhook retries are idempotent), never deleted on cancellation.
**activities / notes / tasks / email_log / profiles** — as named.

Qualification (unchanged, now enforced server-side): £20k+/month = qualified
(`20k-50k`, `50k-100k`, `100k-250k`, `250k+`); below = done-with-you route. The
browser's own `qualified/route/offer/lead_score` values are re-derived on the
server and never trusted.

## Setup — do these in order

### 1 · Supabase (~10 min)

1. Create a project at supabase.com (e.g. **OUTWORK CRM**).
2. SQL Editor → paste and run `supabase/migrations/0001_schema.sql`, then
   `0002_rls.sql`. (Or `supabase db push` with the CLI.)
3. Authentication → Providers → Email: **disable "Allow new users to sign up"**
   (staff accounts only). Then Authentication → Users → **Add user** → create
   your own login (email + password, auto-confirm). **The first user created
   becomes the admin automatically.**
4. Settings → API → copy three values into the env vars below.

> **About the API keys — this bit matters.** Your previous Supabase attempt for
> the lead CRM died on "JWT API key validation" errors. Supabase now shows two
> key generations side by side: the **legacy `anon` / `service_role` JWTs**
> (long `eyJ…` strings) and the **new `sb_publishable_…` / `sb_secret_…` keys**.
> The classic failure is mixing generations (e.g. a new-format publishable key
> where a legacy anon JWT is expected, or vice versa). This project works with
> **either format — but use the same generation for both**:
> `NEXT_PUBLIC_SUPABASE_ANON_KEY` = anon **or** publishable key, and
> `SUPABASE_SERVICE_ROLE_KEY` = service_role **or** secret key. If you ever see
> "Invalid API key" again, re-copy both from the same tab of Settings → API.

### 2 · Email — Resend (~10 min)

Provider chosen: **Resend** (simplest reliable transactional option; one key,
one REST call, no SDK).

1. resend.com → sign up → **Domains → Add domain** → `outworksocial.co.uk` →
   add the DKIM/SPF DNS records it shows you → wait for **Verified**.
2. API Keys → create key (`Sending access` is enough) → that's `EMAIL_API_KEY`.
3. `EMAIL_FROM` = `Outwork CRM <crm@outworksocial.co.uk>` (any address on the
   verified domain). Recipient is `CRM_ADMIN_EMAIL=jake@outworksocial.co.uk`.
4. Test after deploy: submit the form → an email lands at jake@; Settings →
   Email notifications in the CRM shows `sent`. Before the domain verifies you
   can temporarily use `EMAIL_FROM=onboarding@resend.dev` to test.

If email ever fails, the lead is still saved — the failure is logged in
`email_log` and on the lead's activity timeline, and the applicant sees nothing.

### 3 · Deploy to Vercel (~10 min)

1. Push this folder to a Git repo → vercel.com → **Add New Project** → import.
   Framework auto-detects as Next.js; no build settings to change.
2. Project → Settings → Environment Variables → add everything from
   `.env.example`:

```
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=        ← server-only, never NEXT_PUBLIC_
EMAIL_API_KEY=                    ← server-only
EMAIL_FROM=Outwork CRM <crm@outworksocial.co.uk>
CRM_ADMIN_EMAIL=jake@outworksocial.co.uk
CALENDLY_ACCESS_TOKEN=            ← step 4
CALENDLY_WEBHOOK_SIGNING_KEY=     ← step 4
NEXT_PUBLIC_APP_URL=https://<your-deployment-domain>
```

3. Deploy. `/` is the landing page, `/apply.html` the quiz, `/crm` the CRM.
4. Point your domain at the Vercel project when ready.

### 4 · Calendly webhook (~10 min, needs a paid Calendly plan for webhooks)

1. Calendly → Integrations → **API & Webhooks** → generate a **Personal Access
   Token** → `CALENDLY_ACCESS_TOKEN` in Vercel.
2. Create the webhook subscription (Calendly's UI or one API call):

```bash
# get your user + organization URIs
curl -H "Authorization: Bearer $CALENDLY_ACCESS_TOKEN" https://api.calendly.com/users/me

# subscribe — use the organization URI from the response above
curl -X POST https://api.calendly.com/webhook_subscriptions \
  -H "Authorization: Bearer $CALENDLY_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://<your-domain>/api/webhooks/calendly",
    "events": ["invitee.created", "invitee.canceled"],
    "organization": "<organization URI>",
    "scope": "organization",
    "signing_key": "<generate one: openssl rand -hex 32>"
  }'
```

3. Put that same signing key into `CALENDLY_WEBHOOK_SIGNING_KEY` in Vercel and
   redeploy. **Until it's set, the endpoint rejects everything (503)** — it
   never processes unverifiable events.
4. **Test a booking:** book a slot on `outworksocial/leads` yourself → within
   seconds the lead shows a booking, moves to **Call Booked**, and the 📅 email
   arrives. **Test a cancellation:** cancel it from the confirmation email →
   status flips to cancelled (history kept), lead steps back to Contacted, ❌
   email arrives.

Both event types stay exactly as they are — qualified leads book
`outworksocial/leads` from the thank-you page, non-qualified book
`outworksocial/30-videos-strategy-fit-assessment-clone` — prefill, UTMs,
sessionStorage handoff and no-PII-in-URLs all preserved.

### 5 · Optional

- **Demo data** (dev only): run `supabase/seed-demo.sql`. Remove with
  `delete from public.leads where source = 'DEMO DATA';`
- **Historical leads:** CRM → Leads → Import CSV (upload → map columns →
  preview → import; duplicates by email are skipped, odd columns ignored).
- **More staff:** Supabase → Authentication → Add user, then set their role in
  CRM → Settings. Sales users see leads assigned to them (plus unassigned);
  admins see everything — enforced by RLS in Postgres, not by the frontend.

## Security model

- The browser only ever holds the anon/publishable key, which has **zero
  policies** on CRM tables — it cannot read or write a single lead row.
- The funnel writes through `/api/apply` only (server-side, service role,
  validated with zod, qualification re-derived, best-effort rate limiting).
- The Calendly webhook requires a valid HMAC-SHA256 signature
  (timing-safe compare, 5-minute replay window).
- CRM pages/API require a Supabase session; RLS is the real boundary, the
  middleware redirect is just UX.
- No PII in any URL. Lead links use opaque UUIDs. sessionStorage handoff to
  the thank-you page is unchanged.

## What was verified before hand-off

Ran locally against the production build (`next build` → `next start`):

- `next build` compiles clean, all 10 API routes + 10 CRM pages, middleware registered.
- `/` serves the untouched landing page via rewrite; `/apply.html` serves; the
  quiz, design, fonts and copy are unmodified apart from the submission target.
- Zero references to Zapier remain anywhere (`grep -i zapier` across the funnel: none).
- `/api/apply`: valid payload in the exact shape `buildPayload()` sends parses
  and lowercases the email; garbage → 422 with field errors; **database
  unreachable → honest 500**, which the updated funnel turns into its existing
  "That didn't send" retry screen instead of redirecting.
- A client claiming `qualified=yes` on £0–£20k is overridden server-side
  (rederived: non-qualified, done-with-you, score 1). All five revenue bands
  derive correctly.
- Calendly signature verification: valid signature accepted; tampered body,
  wrong key, 10-minute-old replay, and missing header all rejected.
- `/crm` and `/crm/leads` redirect (307) to `/crm/login` when signed out;
  `/api/leads` returns 401 unauthenticated.

**Not tested here, because they need your live credentials:** a real Supabase
write, a real Resend delivery, and a real Calendly webhook round-trip. The
end-to-end sequence to run once deployed (≈10 minutes):

1. **Qualified:** submit the quiz at £20k+ → lead in CRM, qualified, 🔥 email at
   jake@ → thank-you page → book → lead hits Call Booked with date/time +
   meeting link stored, 📅 email, activity timeline and dashboard update.
2. **Non-qualified:** submit under £20k → stored, non-qualified, done-with-you
   route, DWY Calendly link prefilled → booking still tracked by the webhook.
3. **Duplicate:** resubmit the same email → no second lead; new submission row;
   activity "Application resubmitted"; first-touch attribution intact.
4. **Cancellation:** cancel a booking → record kept, status cancelled, ❌ email.

## Still on your list from before

- `THANKYOU_VIMEO_ID` in `thank-you.html` is still blank (pre-existing).
- Copy the `assets/` folder into `public/assets/` before deploying — it wasn't
  part of this hand-off.
