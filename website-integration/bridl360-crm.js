/**
 * Bridl360 website -> CRM connector.
 *
 * Copy this file into the website project (for example src/lib/bridl360-crm.js) and set
 * two environment variables in Vercel (Project -> Settings -> Environment Variables):
 *
 *   VITE_CRM_URL       https://<your CRM API address>        (no trailing slash)
 *   VITE_CRM_SITE_KEY  the WEBSITE_FORM_KEY value from the CRM API's .env
 *
 * The site key only identifies the website; it is not a password. The CRM limits each
 * visitor to 10 forms a minute and ignores bots that fill the hidden "company_website" field.
 *
 * Every function returns { ok: true } or { ok: false, error }. Show your normal
 * "thank you" either way if you like, but log failures so they can be looked at.
 */

const CRM_URL = (import.meta.env.VITE_CRM_URL || '').replace(/\/$/, '');
const SITE_KEY = import.meta.env.VITE_CRM_SITE_KEY || '';

/** Budget buttons on the Contact page, by their id. */
export const BUDGET_IDS = ['under-1.3', '1.3-3', '3-6', '6-plus'];

function utmFromUrl() {
  const p = new URLSearchParams(window.location.search);
  const utm = {};
  for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'fbclid']) {
    const v = p.get(k);
    if (v) utm[k] = v.slice(0, 200);
  }
  // Keep the first campaign the visitor came from for the rest of the visit.
  if (Object.keys(utm).length) sessionStorage.setItem('b360_utm', JSON.stringify(utm));
  try {
    return JSON.parse(sessionStorage.getItem('b360_utm') || 'null') || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Sends one lead to the CRM. Retries twice on a network error; the submissionId
 * makes sure a retry or a double click is stored once.
 */
export async function sendLeadToCRM(fields) {
  if (!CRM_URL || !SITE_KEY) return { ok: false, error: 'CRM is not configured (VITE_CRM_URL / VITE_CRM_SITE_KEY).' };
  const body = {
    submissionId: crypto.randomUUID(),
    page: window.location.pathname,
    utm: utmFromUrl(),
    ...fields,
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${CRM_URL}/v1/ingest/website`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Site-Key': SITE_KEY },
        body: JSON.stringify(body),
        keepalive: true,
      });
      if (res.ok) return { ok: true };
      // 4xx means the data is wrong: retrying won't help.
      if (res.status < 500 && res.status !== 429) {
        const j = await res.json().catch(() => ({}));
        return { ok: false, error: j.message || `CRM said ${res.status}` };
      }
    } catch (e) {
      if (attempt === 2) return { ok: false, error: String(e) };
    }
    await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
  }
  return { ok: false, error: 'CRM did not answer' };
}

/**
 * Contact page: "Request a 1-on-1 Consultation" (step 2 submit).
 * location: the dropdown value or the typed "Other" location.
 * budgetId: one of BUDGET_IDS. bhk: "2 BHK" | "3 BHK" | "4 BHK" | "5+ BHK".
 * propertyType: "Apartments" | "Villas" | "Commercial Spaces".
 */
export function sendConsultation({ name, email, countryCode, mobile, location, budgetId, bhk, propertyType, consent }) {
  return sendLeadToCRM({
    formType: 'consultation',
    name,
    email,
    countryCode,
    phone: mobile,
    location,
    budgetRange: budgetId || undefined,
    bhk,
    propertyType,
    consent: consent === true,
  });
}

/**
 * Project page: "Get Floor Plans & Direct Builder Price".
 * project: the project object the page shows (id, name, locality).
 * This form needs a consent checkbox added before it can send (see README).
 */
export function sendProjectEnquiry({ name, email, phone, project, consent }) {
  return sendLeadToCRM({
    formType: 'project_enquiry',
    name,
    email,
    phone,
    projectId: project.id,
    projectName: project.name,
    location: project.locality,
    consent: consent === true,
  });
}

/**
 * Chat assistant: "Request Callback".
 * lastQuestion: what the visitor typed into the chat, if anything (e.g. "3 bhk in kokapet under 3 cr").
 * This form needs a consent line or checkbox added before it can send (see README).
 */
export function sendChatCallback({ name, phone, lastQuestion, consent }) {
  return sendLeadToCRM({
    formType: 'callback',
    name,
    phone,
    message: lastQuestion ? `Asked the chat assistant: ${lastQuestion}` : undefined,
    consent: consent === true,
  });
}
