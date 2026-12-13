# Bridl360 CRM — web app

The CRM front end. Its look follows the Bridl360 website (bridl.vercel.app): navy `#103492`, Plus Jakarta Sans headings with Inter text, pill-shaped buttons, a light sidebar and the website's logo. The demo's sample projects are the website's ten projects. It runs in two modes:

- **Live** (the default): connected to the real backend in `../bridl360-crm-api`. Sign-in, leads, calls, notes, follow-ups, properties, team and lead channels all come from the API.
- **Offline demo** (`?demo`): the original clickable demo, with sample data kept in the browser. It still has the appointments calendar, reports and call recording, which move to live mode once their backend is built.

## Run it live

Start the backend first (see `../bridl360-crm-api/README.md`): Docker, then `npm run dev` and `npm run dev:worker`. Then run:

```bash
node dev-server.mjs
```

Open http://localhost:5180 and sign in with the account you made with `npm run create-admin` (in `bridl360-crm-api`).

`dev-server.mjs` serves this folder and forwards `/v1` to the API at `API_URL` (default `http://127.0.0.1:4000`). Because the app and the API share one address, the refresh cookie can stay `SameSite=Strict` and no CORS is needed. Production uses the same layout: nginx serves these files and proxies `/v1`.

What live mode covers:
- **Sign-in.** The access token is kept in memory only. The session resumes from the httpOnly refresh cookie.
- **Passwords.** "Forgot password?" emails a one-time reset link. Invitation and reset links open a "choose your password" screen that signs the person in. Settings has a change-password form.
- **Dashboard.** Live counts and the pipeline, the newest leads from every channel, and calls due today.
- **All Leads.** Status chips, search by phone, email or name, filters, sorting, and cursor paging. Tested against 1,000,000 leads.
- **Lead page.**
  - Log a call outcome with notes and the next follow-up.
  - Change status, mark a deal won or lost, reopen, reassign, edit or delete.
  - Full history: every channel the person came from, calls, notes and changes.
- **Simulate website enquiry.** Sends a real form submission through the intake. It is stored, queued, processed by the worker and assigned round-robin. Reusing a phone number merges it into the existing lead.
- **Sales Team.** Admins add members (each gets an invitation link), edit name, phone, role and "receives leads", send password-reset links, and deactivate or reactivate accounts.
- **Call recordings.** Tap **Call** in the CRM; when you come back after hanging up, a pop-up asks how the call went and for the phone's recording (mp4, m4a, amr, mp3 and more, from Downloads or the phone's Recordings folder). You can also attach a recording in the call form or on any call in the Calls tab. Play it at 1×, 1.5× or 2×, download it, and read the transcript; clicking a line jumps the audio there.
- **Properties.** Admins and managers add and edit projects (name, area, type, configuration, starting price in Cr or L, area, possession, status). A new or changed project shows at once in every property drop-down, the lead filters and lead pages; other people's screens pick it up within a minute. Sold-out projects are marked in the drop-downs.
- **Follow-ups**.
- **Lead Channels** (admin only). Recent incoming messages and their results, retrying failed ones, and creating API keys for portals and other apps.

## Offline demo

Double-click `index.html`, or open `http://localhost:5180/?demo` while the dev server runs. It needs no backend.

## Suggested demo script for the client (about 5 minutes)
1. **Dashboard:** summary cards, pipeline funnel, today's visits, calls due.
2. **All Leads → Simulate website enquiry → Fill with a sample → Book Site Visit.** The lead lands at the top of the inbox marked NEW, is assigned round-robin, and appears in the bell icon. Submitting the same phone number again adds to the existing lead instead of creating a duplicate.
3. **Open Rahul Sharma → Call Rahul.** The call screen shows a red REC dot and the consent announcement. Allow the microphone when the browser asks: the demo records your side as the call recording. Click **End call & log outcome**. The recording appears under Call Status, ready to play.
4. Choose **Picked Up → Book Appointment.** The recording is saved with that call in **Call History**, with a transcript, 1×/1.5×/2× speed and download. The visit appears under Coming up, on the Calendar and on the dashboard.
5. **Mark Deal Closed → Won.** The celebration screen appears and the dashboard figures update.
6. Try **Not Picked** on another lead: the quick callback times appear, then **Set Reminder** adds it to Follow-ups.
7. **Settings → Calling and recording → Phone dialer (Path 2).** Calls now open the phone's dialer and are not recorded automatically. After the call, **Attach call recording** uploads the phone's own recording (any audio file up to 30 MB).
8. **Reports:** best time to call, conversion by property type, close rate by salesperson, and hot leads ranked by score.
9. **Settings → View the CRM as** a sales executive: they see only their own leads.

**Settings → Reset demo data** restores the sample. If the sample data is left untouched, it is rebuilt every day so "Today" stays correct.

## What's simulated
- Calls (no real telephony). Call recording works in two ways:
  - **Cloud telephony (Path 1):** the demo records your microphone during the call, standing in for the provider's recording. If the microphone is blocked, a sample recording is attached instead.
  - **Phone dialer (Path 2):** you upload the phone's recording after the call.
  - Sample calls in the data play as browser text-to-speech with a generated transcript. Real transcripts would come from a speech-to-text service.
  - Recordings stay in this browser (IndexedDB) and are cleared by **Reset demo data**.
- Reminders (shown inside the app only, no email or WhatsApp)
- Login
- Lead score and insights (rule-based, computed from the sample data; this stands in for the stage-2 ML model)

## Files
- `index.html`: the page shell
- `css/app.css`: all styles
- `js/util.js`: date and currency formatting, icons
- `js/data.js`: properties, team and the sample-data generator
- `js/store.js`: saved state, lead score, and every data change
- `js/pages.js`: the screens
- `js/modals.js`: the dialogs
- `js/recording.js`: call recording, playback, upload and transcripts
- `js/app.js`: routing, search, notifications and event handling
