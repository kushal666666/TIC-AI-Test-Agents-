# Abhivruddhi AI: website (Netlify)

## What's new in v2
- **Languages:** Telugu script, English and Tenglish. Switch in the header; your choice is remembered (first visit follows the browser: Telugu browsers start in Telugu, others in English). The agents also reply in the chosen language, and the chat has a "Reply in" override. Add or fix wording in `site/i18n.js`.
- **Minimal design:** calm neutral colours, one ink colour, serif headings (Newsreader, Noto Serif Telugu) with Inter and Noto Sans Telugu for text, self-hosted fonts in `site/fonts`, flat surfaces and subtle fades only.
- **Light / Dark / Auto theme** button in the header (Auto follows the device).
- **Bulk add from Excel/CSV** in Admin: upload .xlsx or .csv, pick the sheet and the email column (auto-detected), preview, then add. It de-duplicates, skips invalid emails, and sends in batches of 5 with a progress bar. Old .xls files are not supported (Save As .xlsx).

## v1 features: logins, admin dashboard, saved keys

## What it does
- **Admin** (you) logs in at the site with the admin email + `ADMIN_PASSWORD`, opens the **Admin** tab and adds attendee emails (one or many).
- For each new email the server makes a **random temporary password**, emails it from your Gmail, and the attendee must **set their own password on first login**.
- Attendees add their **Groq API key once**. It is saved **encrypted (AES-256-GCM)** in their account together with their **Business Profile**, so they are remembered on every device they log in from.
- Admin can reset a password (new temp password) or remove a user (their profile and key are deleted too). Removal works immediately.
- Chat messages are NOT stored on the server (only in that browser).

## Files
- `site/` - website (`index.html`, `style.css`, `app.js`, `i18n.js`, `theme.js`, `xlsx.js` (Excel reader, no external library), `agents.js`)
- `netlify/functions/api.mjs` + `lib/core.mjs` - backend (login, admin, storage, email)
- `agents/*.md` -> `node build-agents.cjs` regenerates `site/agents.js`
- `tests/core.test.mjs` - backend tests (`npm test`)
- `dev-server.mjs` - local test server with fake in-memory storage and a fake mailer: `node dev-server.mjs` (admin@test.local / dev-admin-pass)
- `netlify.toml`, `package.json`

## Deploy on Netlify (free)
1. Push this project to your GitHub repo (the `TIC-AI-Test-Agents-` repo).
2. Netlify -> **Add new site -> Import an existing project -> GitHub** -> pick the repo. Build settings come from `netlify.toml` (publish `site`, functions `netlify/functions`). Deploy.
3. Site configuration -> **Environment variables** -> add these (never commit them):

| Name | Value |
|---|---|
| `GMAIL_USER` | opkushal906@gmail.com |
| `GMAIL_APP_PASSWORD` | the 16-letter Gmail app password (a NEW one, see below) |
| `ADMIN_EMAIL` | the email you will use to log in as admin (e.g. opkushal906@gmail.com) |
| `ADMIN_PASSWORD` | a strong password only you know |
| `APP_SECRET` | a random 40+ character string (command below). Never change it later or saved keys become unreadable |
| `SITE_URL` | your Netlify URL, e.g. https://your-site.netlify.app |

Generate `APP_SECRET` in PowerShell:
```powershell
[Convert]::ToBase64String((1..48 | ForEach-Object { Get-Random -Maximum 256 }) -as [byte[]])
```
4. **Trigger deploy** again after saving variables (Deploys -> Trigger deploy).
5. Open the site, log in as admin, add your own second email as a test user and go through the first-login flow.

## Security notes (read once)
- Create a **new Gmail app password** and delete the one pasted into the chat earlier (Google Account -> Security -> App passwords). Same for the GitHub token.
- Gmail free accounts allow roughly 500 emails a day, enough for webinars. If an email fails, the admin dashboard shows the temporary password so you can send it on WhatsApp.
- Saved Groq keys are encrypted at rest, but the server can decrypt them (it needs to hand them to the user's browser). Anyone with access to your Netlify env vars and Blobs data could too. Tell attendees honestly, and tell them to create a Groq key just for this.
- Logins lock for 15 minutes after 8 wrong attempts per email+IP.
- The `Secure` session cookie needs https (Netlify provides it). Sessions last 7 days.
- GitHub Pages cannot run the backend, so once Netlify works you can turn Pages off in the repo settings.

## Tested vs not tested
- Tested: all backend logic and the Excel/CSV reader (8 automated tests), the Excel upload flow in a browser, light/dark and Telugu rendering, and the full login flow locally (admin login, adding a user, temporary password, forced change, key + profile saved and restored after logout/login, user blocked from admin API).
- NOT tested: real Netlify Blobs storage, real Gmail sending, real Groq chats. Do a full run on the deployed site before the webinar.
