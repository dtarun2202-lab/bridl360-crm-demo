# Bridl360 CRM — clickable demo

A front-end-only demo of the CRM described in the SRS. There is no server: all data lives in the browser's local storage.

## Open it
Double-click `index.html`. It works offline and needs no install. The Plus Jakarta Sans font loads when online; offline it falls back to the system font.

To serve it on your network instead (for example to try it on a phone):

```bash
python3 -m http.server 5180
```

Then open `http://<your-computer's-IP>:5180`.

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
