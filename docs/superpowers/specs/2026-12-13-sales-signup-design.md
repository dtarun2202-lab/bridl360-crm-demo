# Sales sign-up with an admin's code (approved 13 Dec 2026)

**Why:** salespeople can sign themselves up, but nobody gets in without the master's or an admin's say-so, and admins don't have to type in everyone's details.

**Approaches considered**
- Admin adds each member (today's invite link). Admins do all the typing; kept as is.
- Self sign-up with an "Approve" button for admins. No code to pass on, but it isn't the flow asked for.
- **Chosen:** self sign-up, with a 6-digit code sent to the admins. The salesperson enters the code they get from an admin. The code is the approval.

**Design**
- **Request:** the sign-in page has a "New salesperson? Request access" link. The form asks for name, work email, mobile, and a password typed twice. The request is stored apart from users, so the person can't sign in yet.
- **The code:** every active admin gets it by email, with the person's name, email and mobile. It also appears in their notification bell and on a **Requests** page in the menu that only admins see, so it works before email is set up.
- **Entering the code:** the salesperson's screen says to ask an admin for the code. The right code creates a **Sales** account that receives leads, and signs them in.
- **Limits:**
  - The code lasts 24 hours.
  - After 5 wrong tries the request is dropped, and the person must request again.
  - Requesting again replaces the earlier request with a new code.
  - An email that already has an account is refused, with a pointer to sign-in or Forgot password.
- **Waiting:** signing in while the request waits says so, and offers the code screen.
- **Rejecting:** admins can reject a request from the Requests page.
- **Clean-up:** the worker deletes expired requests.

**Not included:** choosing a role (always Sales). Manager approval (admins only).

**Builder's calls**
- The code is stored as is, because admins must be able to read it in the CRM. It is short-lived, one-use and limited to 5 tries.
- The master account is an ordinary admin account. No address is written into the code.
