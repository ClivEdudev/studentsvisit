# Student visits

A private web app for institute staff. Staff open it on their phone, and it lists the students who live near where they're standing, nearest first, so they can plan home visits.

## How sign-in keeps strangers out

**Passkeys, not passwords.** Each person signs in with the fingerprint, face or screen lock on their own phone or laptop. There is no password to guess, steal, reuse or phish, and a passkey only works on this site's real address.

- **Admin-only accounts:** There's no sign-up page. An admin creates each account, which produces a **one-time setup link**. The person opens it on their phone and confirms with their fingerprint or face, and that's their passkey.
- **One use per link:** A setup link stops working once it's used. Making a new one cancels the old one.
- **More devices:** **Add device** makes a new link for a second phone or a laptop. **Reset** removes all of a person's passkeys and signs them out everywhere, for example after a lost phone. **Disable** blocks them at once.
- **Sessions:** You're signed out after 30 minutes idle and always after 12 hours.
- **Rate limits:** Repeated failed attempts from one connection are slowed down.

**Student data is encrypted before it's stored.** Records live in a Cloudflare D1 database, encrypted with AES-256-GCM using your own key (`SV_DATA_KEY`).

**Also:**
- Cookies are `__Host-`, HttpOnly, Secure and SameSite, and the app blocks cross-site requests.
- A strict Content-Security-Policy stops the page loading anything from another site.
- No Google, Yandex or analytics. The site is marked `noindex` so search engines don't list it.
- The activity log records sign-ins, failed attempts, searches, records opened, visits, imports, exports and account changes. A staff member's position is never stored.

## Deploying to Cloudflare Pages (free, unlimited deploys)

1. **Create the database:** In the Cloudflare dashboard, go to **Storage & Databases → D1 → Create** and name it `studentvisits`.
2. **Create the site:** Go to **Workers & Pages → Create → Pages → Connect to Git** and choose this repository.
   - Framework preset: **None**. Build command: leave empty. Build output directory: `public`.
   - Choose a hard-to-guess project name, since it becomes the address `<name>.pages.dev`.
3. **Connect the database:** Go to the project's **Settings → Bindings → Add → D1 database**. Variable name: `DB`. Database: `studentvisits`.
4. **Add the secrets:** Under **Settings → Variables and Secrets**, add `SV_DATA_KEY`, `SV_SESSION_SECRET` and `SV_SETUP_KEY`, each as type **Secret**. `npm run secrets` makes fresh values.
5. **Redeploy:** Go to **Deployments → ⋯ → Retry deployment**, so the bindings and secrets take effect.
6. **Create the first admin:** On your phone, open `https://<name>.pages.dev/setup/<SV_SETUP_KEY>` and press **Create passkey**.
7. **Delete `SV_SETUP_KEY`** and redeploy.
8. **Add staff:** Go to Admin → Staff accounts → Create, then send the setup link privately.

Every push to `main` redeploys automatically. Cloudflare's free plan allows plenty of builds a month and doesn't pause sites.

**Keep these safe:**
- **Cloudflare and GitHub accounts:** Turn on two-factor sign-in for both. Whoever controls the Cloudflare account controls the site and its data.
- **The data key:** Never change `SV_DATA_KEY` once real data exists, because the data can't be read without it. Keep a copy offline.
- **The session secret:** Changing `SV_SESSION_SECRET` signs everyone out.
- **Your admin passkey:** Add a second admin device with **Add device**, so a lost phone doesn't lock you out.

**Locked out, or renamed the site?** A passkey only works on the exact address where it was created, so renaming the site (or moving to a custom domain) makes every passkey stop working. To recover:
1. Add `SV_SETUP_KEY` again (as a Secret), with any new random value of 24+ characters, and redeploy.
2. Open `https://<site>/setup/<that value>` to give the first admin a new passkey. Old passkeys are removed and old sessions are signed out.
3. Delete `SV_SETUP_KEY` again and redeploy.
4. Then use **Reset** on each staff account and send them new setup links.

## Adding the Andijan street map

Run this once, on any computer:

```bash
# get the pmtiles tool: https://github.com/protomaps/go-pmtiles/releases
pmtiles extract https://build.protomaps.com/20261201.pmtiles map.pmtiles --bbox=71.80,40.40,73.20,41.10
```

Use a recent date from https://maps.protomaps.com/builds. The GitHub job in `.github/workflows/map.yml` does this for you: Actions → Update map → Run workflow. The file must stay under 25 MiB, Cloudflare's per-file limit; the job lowers the detail automatically if needed. Until then, the app shows a dotted background with exact positions.

## Telegram registration bot

Students can register themselves through a Telegram bot, which asks its questions in Uzbek:
1. **Consent:** the bot explains the purpose and asks the student to agree.
2. **Details:** full name, student ID, faculty, group, phone and home address.
3. **Home location:** sent as the phone's GPS position, or as a point picked on the map inside Telegram.
4. **Confirmation:** the student checks a summary and confirms.

The student then appears under Students with a "Telegram · new" tag until an admin presses **Mark checked**.
- **Changes and removal:** students can update their details with /start and remove everything with /delete.
- **One account per record:** a Telegram account can't overwrite another student's record.
- **Distance check:** locations more than 120 km from the institute are rejected.

**Setup:**
1. In Telegram, open **@BotFather**, send `/newbot` and follow the steps. Copy the token it gives you.
2. In Cloudflare, add it as a **Secret** named `TELEGRAM_BOT_TOKEN`. Optionally add `SV_INSTITUTE`, the institute's name as the bot should say it. Then retry the latest deployment.
3. In the app, go to Admin → Overview → Telegram registration bot → **Connect bot**. Share the bot link with students.

**How messages are checked:** Telegram sends each message to `/api/telegram/hook` with a secret header worked out from the token, and anything without it is ignored. The conversation's progress is stored encrypted, like everything else. Note that Telegram itself sees the messages students send to the bot.

## Daily use

- **Nearby** (phone): allow location, choose a radius, then tap a student to see the direction, distance, phone, address and visit history. Press **Mark as visited** after the visit.
  - Orange pins haven't been visited yet. Green pins have.
  - The crosshair button lets you search around any point without GPS.
- **Admin → Students:** search, add, edit or delete students. Click the map to place a home.
- **Admin → Import:** add an Excel (.xlsx) or CSV file.
  - Required columns: student number and full name. Optional: group, phone, address, lat, lon, notes.
  - Column names can be in English, Uzbek or Russian.
  - Existing student numbers are updated rather than duplicated.
  - The file is read in your browser, and only the rows are sent.
- **Admin → Export:** download every student as CSV. This is logged.

## Testing locally

```bash
npm install
npm run dev            # prints a local setup link (passkeys work on localhost)
npm run demo-csv       # makes demo-students.csv with 60 fake students to import
```

Local data goes to `.local-data/`, encrypted with a test key.

## Files

```
functions/api/[[path]].js   Cloudflare entry point for /api/*
lib/app.mjs                 the back end: passkey sign-in, students, visits, phone location, admin
lib/bot.mjs                 the Telegram registration bot
lib/                        signing, encryption (Web Crypto), storage (D1)
public/                     the app, plus _headers (security headers for Cloudflare)
scripts/                    secrets generator, demo data, local test server
.github/workflows/map.yml   downloads the Andijan street map
```

### Checking registrations (tutors)

New registrations from the bot are **hidden from the map until a tutor approves them**.

1. **Admin → Faculties and campus**: one faculty per line, fields after a colon, separated by `;`
   (e.g. `Energy: Electrical engineering; Renewable energy`). Students pick from these as buttons.
   Draw the campus areas on the map; home locations sent from inside them are refused.
2. **Admin → Staff accounts**: put each tutor's groups in "Tutor of" (e.g. `TL-21, TL-22`).
   Registrations from a group with no tutor go to the admins.
3. Tutors check registrations on the **To check** page, or in Telegram after pressing
   "Connect my Telegram" there. Approve shows the student on the map; Return sends the student
   the reason and asks them to send their details again.

### Language and staying signed in

- The site is in Uzbek by default; the **English / O'zbekcha** button switches it (remembered per device).
  Translations live in `public/static/i18n.js`. New English text needs an entry there.
- Sign-in normally ends after 30 idle minutes. Ticking **Keep me signed in on this device** (on by default
  when creating a passkey) makes that device trusted: it stays signed in for up to 30 days without use
  (90 days at most). Trusted devices are listed in the account menu (click your name) and can be removed there.
  Signing out on a device stops trusting it; an admin reset or disable signs out every device.


### Students correcting their data

Students can no longer delete their record from the bot. Instead they press **/start → "Ma'lumotni to'g'rilash"**,
pick one field and send the corrected value. It becomes a request to the group's tutor, who approves or returns
it (with a reason) — in Telegram or on the **To check** page, where correction requests appear above new registrations.
Nothing changes until the tutor approves.

### Bot panel for tutors and admins

Tutors and admins can send **/panel** to the bot to see what's waiting (new registrations and correction requests),
approve or return each one, and list their students. Managing students and groups stays on the website.

### Profile page

Click your name (top right) for your profile: interface settings (language, light/dark), your details, your visit
orders, your groups, the students you've visited over a chosen period, your full student list, and your trusted devices.

### Visit orders (dean / admins)

**Admin → Visit orders**: give a tutor a number of students to visit by a date, optionally naming specific students
from their groups. Tutors see each order and their progress on their profile page; admins see everyone's.
Progress counts the distinct students a tutor has visited since the order was created.
