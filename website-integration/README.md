# Connecting the Bridl360 website to the CRM

The website (https://bridl.vercel.app) has three forms that collect leads. Today none of them send their data anywhere: each one only shows a "thank you" message, so those leads are lost. This folder has what the website needs so that every form submission lands in the CRM as a lead, assigned to a salesperson.

**Nothing here changes the website yet.** It is a ready-to-use kit for whoever edits the website.

## What happens to a website lead in the CRM

1. The form sends the visitor's details to the CRM (`POST /v1/ingest/website`).
2. The CRM saves the submission first, then makes the lead within a second or two.
3. If the same phone number or email is already a lead, the CRM adds the enquiry to that lead instead of making a duplicate.
4. A new lead goes to the next salesperson in turn. They get an in-app notification, and the lead shows **Website** as its source.
5. The lead's history shows a line like *"1-on-1 consultation request: 3 BHK · Villas · ₹1.3 Cr – ₹3 Cr · Kokapet"*.
6. Project-page enquiries are linked to that project in the CRM's property list. The ten website projects are already in the CRM (`npm run seed` in `bridl360-crm-api`), and each one's code is the website's project id in capitals.

## The three forms

| Website form | Where | Function to call | Fields the CRM stores |
|---|---|---|---|
| **Request a 1-on-1 Consultation** | Contact page, step 2 "Request Consultation" | `sendConsultation()` | name, email, country code + mobile, preferred location, budget range, BHK, property type, consent |
| **Get Floor Plans & Direct Builder Price** | Each project page, "Enquire Now" | `sendProjectEnquiry()` | name, email, phone, the project (linked to the CRM property), its locality |
| **Request Callback** | Chat assistant | `sendChatCallback()` | name, phone, what the visitor asked the chat |

## Steps for the website developer

1. Copy `bridl360-crm.js` into the website, for example `src/lib/bridl360-crm.js`.
2. In Vercel, add two environment variables, then redeploy:
   - `VITE_CRM_URL`: the CRM API's public address, for example `https://api.bridl360.in`
   - `VITE_CRM_SITE_KEY`: the `WEBSITE_FORM_KEY` value from the CRM API's `.env`
3. In each form's submit handler, call the matching function before showing the thank-you message. For example, on the Contact page's step 2:

   ```js
   import { sendConsultation } from './lib/bridl360-crm';

   const result = await sendConsultation({
     name, email, countryCode, mobile, location: typedLocation || selectedLocation,
     budgetId, bhk, propertyType, consent,
   });
   if (!result.ok) console.error('CRM:', result.error);
   ```

4. **Add a consent checkbox to the project enquiry form and the chat callback form.** India's DPDP Act needs the visitor's permission before you call them, and the CRM refuses a lead without it. Use the same wording the Contact page already has: *"I authorize Bridl360 consultants to contact me via phone, WhatsApp, or email."* Leave it unticked by default.
5. Add a hidden spam trap to each form: an input named `company_website` that people can't see (`style="display:none"`, `tabindex="-1"`, `autocomplete="off"`). Pass its value as `company_website`. Bots fill it in, and the CRM quietly ignores them.
6. On the CRM API server, add the website's address to `CORS_ORIGINS` in `.env`, for example `CORS_ORIGINS=https://bridl.vercel.app,https://bridl360.in`, then restart the API.

## A website bug to fix first

Opening any page other than the home page directly gives Vercel's **404: NOT_FOUND**. That includes clicking **Contact Us**, which loads `/contact` from scratch. The site is a single-page React app and Vercel isn't told to serve `index.html` for those addresses, so **the main consultation form can't be reached at the moment**.

The fix is a file called `vercel.json` in the website project's root folder, containing:

```json
{ "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }] }
```

## What the CRM accepts (`POST /v1/ingest/website`)

Header `X-Site-Key: <WEBSITE_FORM_KEY>`, JSON body:

| Field | Required | Notes |
|---|---|---|
| `name` | yes | |
| `phone` | yes | Any format. With `countryCode` (`+91`, `+971`…) the two are joined. |
| `consent` | yes | Must be `true`. |
| `formType` | | `consultation`, `project_enquiry`, `callback`, `site_visit` or `enquiry` (default) |
| `email` | | |
| `location` | | Up to 120 characters |
| `budgetRange` | | `under-1.3`, `1.3-3`, `3-6` or `6-plus` |
| `bhk` | | e.g. `3 BHK` |
| `propertyType` | | `Apartments`, `Villas` or `Commercial Spaces` |
| `projectId`, `projectName` | | Website project id (e.g. `veranda-kokapet`) and its name |
| `message` | | Up to 2,000 characters |
| `preferredVisitAt` | | ISO date-time, for site-visit requests |
| `submissionId` | | A UUID per submission, so a retry is stored once |
| `page`, `utm` | | Page path and campaign tags, for reporting |
| `company_website` | | Spam trap: must be empty |

The CRM answers `202 { "accepted": true, "reference": 123 }`. It answers `400` for missing or invalid fields, `401` for a wrong site key and `429` after 10 forms a minute from one visitor.
