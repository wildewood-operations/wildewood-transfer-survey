# "Where Does Your Student Fit?" transfer survey

Wildewood Secondary School's transfer survey. A parent answers one short page about this year's classes (with self-reported or estimated first term/quarter grades) and immediately sees a **first look** at their student's classes at Wildewood next year. The team gets an email and a row in a Google Sheet, and confirms placement with the family.

**Cost: free.** The page is hosted on **GitHub Pages**. Submissions go to a **Google Apps Script** that runs as your Google account. No billing account, no servers, no passwords stored anywhere.

- **No transcript uploads in the survey.** Families include the transcript with their application. Applicants entering grades 11 or 12 can list course names by prior high-school year; only current-year classes ask for grades. Past years are optional and appear in the staff summary.
- **Where submissions live:** a private Google Sheet you own. Whoever you share it with can see them, so share it with the Head of School and COO only.
- **Emails:** sent from the Google account that runs the script, with `info@wildewoodschool.org` as cc on the staff notification and as cc and reply-to on the family confirmation. Apps Script's MailApp can send but cannot read mail.
- **Privacy:** nothing personal in any URL, no cookies, no analytics. The page may only contact itself and the school's Apps Script (enforced by a Content-Security-Policy).

## Layout
| Path | What it is |
|---|---|
| `docs/` | **The website** (GitHub Pages publishes this folder). Generated; don't edit by hand. |
| `docs/survey/` | The survey. Fonts and logo are embedded so it works offline. |
| `docs/index.html` | Placeholder home page. Replace with Ring by Ring. |
| `apps-script/Code.gs` | **The one file you paste into Apps Script.** Generated. |
| `src/survey.js` | Survey screens and logic (the source). |
| `src/shared/placement.js` | The first-look rules. Runs in Apps Script and in the tests. |
| `src/shared/validate.js`, `src/shared/reply.js` | Server-side checks; the "hear back by" date. |
| `src/apps-script/Code.js` | Saving to the Sheet, emails, spam protection, settings. |
| `site.config.json` | The Apps Script web-app address the survey posts to. |
| `data/schools.json` | Researched local high school directory (19 of 21 entries still `needs_review`). |
| `data/middle-schools.json` | What current 8th graders see instead: the 12 middle schools feeding our listed public high schools (Blue Hills has none), plus the 8 private schools, which all enroll grade 8. Official names and sources kept for the team. |

## Build, preview, test (needs only Node.js)
```bash
npm test        # rebuild, then 33 placement + 6 reply-date + 19 backend checks
npm run dev     # local preview at http://localhost:8080/survey/  (add ?kiosk=1 for kiosk mode)
```
The local preview runs the real `apps-script/Code.gs` in a sandbox and prints emails instead of sending them.

For the prior-coursework release, update the existing Apps Script deployment before publishing the new GitHub Pages form. The existing backend does not store the new names-only prior-coursework field. The new backend still accepts submissions from the previous form.

## Go live (about 20 minutes, all clicks)
**1. Make the Sheet and the script**
1. Create a new Google Sheet in the school's Drive, named e.g. "Transfer survey submissions". Share it only with the Head of School and COO.
2. In the Sheet: **Extensions > Apps Script**. Delete what's there, paste all of `apps-script/Code.gs`, and save.
3. Pick `setup` in the function menu and click **Run**. Approve Google Sheets access and permission to send email as the deploying account. Google requires the broader Sheets scope to open a spreadsheet by ID from a web app; the code opens only the ID saved by setup. Use a school-managed account with access limited to the files it needs. A "Submissions" tab appears.
4. Pick `sendTestEmail` and **Run**. Check your inbox (and spam) for "[TEST] We received your information", with info@ on cc.

**2. Publish the script as a web app**
1. **Deploy > New deployment > Web app.** Execute as: **Me**. Who has access: **Anyone**.
2. Copy the web app URL (ends in `/exec`). Put it in `site.config.json` as `apiUrl`, then run `npm run build`.
   (Later code changes: **Deploy > Manage deployments > Edit > New version** keeps the same URL.)

**3. Publish the site on GitHub Pages**
1. Push this folder to a GitHub repository. Free accounts need a **public** repo for Pages. No student data or secrets are in it.
2. Repo **Settings > Pages**: Source "Deploy from a branch", branch `main`, folder **/docs**.
3. The survey is at `https://<account>.github.io/<repo>/survey/`. The Ring by Ring button should open `.../survey/?kiosk=1`.
4. Make the QR code only once this address is final. A custom address on a domain you control (e.g. `transfer.wildewoodschool.org`) survives any future move.

**4. Check it for real** (submit once as a test family using your own email address)
- The row appears in the Sheet, you get the team email, the "family" gets the confirmation (cc info@).
- Phones: iPhone, Android, iPad, portrait and landscape. Kiosk mode resets after the thank-you screen and after 2 minutes idle.

## Settings (top of `src/apps-script/Code.js`, then rebuild and re-paste)
| Setting | Now |
|---|---|
| Family email cc and reply-to | `info@wildewoodschool.org` |
| Team notification | the account that runs the script. Add a liaison later with the script property `NOTIFY_EMAILS` (Project Settings > Script properties), no code change. |
| When families hear back | "by Monday, December 14" (`REPLY_BY_DATE`). Hidden once the date passes; then `REPLY_BUSINESS_DAYS`, or "soon". |
| Spam protection | hidden honeypot field + an overall cap of 60 submissions per 10 minutes (Apps Script can't see visitors' IPs). |
| Daily email limit | Google allows about 1,500 recipients a day; each submission uses 4 by default (staff and family messages each copy info@). |

## Placement rules (`src/shared/placement.js`)
Placement is by **sequence, not grade**: the next course is the next one the student hasn't finished.
- **Math (decided):** Algebra I, then Geometry and Algebra II in either order, then Pre-Calculus, then AP Calculus AB. Every family is asked which of Algebra I, Geometry, Algebra II and Pre-Calculus are already finished. Integrated Math I, II and III count as Algebra I, Geometry and Algebra II, and are flagged for the team to confirm. Canton High School's STAG I, II and III (Algebra/Geometry/Statistics; Algebra 2/Geometry/Statistics; Algebra 2/Precalculus/Statistics) map the same way and are always flagged. *Assumption: AP Calculus AB follows Pre-Calculus.*
- **Science:** Biology, Chemistry, Physics in any order, then Environmental Science.
- **English (decided):** by grade; AP Language replaces English 11 and AP Literature replaces English 12 for students in AP English now, or Honors with A-/B+ or better.
- **Spanish:** I, II, III; none in grade 12. Other languages are flagged for a conversation.
- **History:** families say which of Modern World History, U.S. History I and U.S. History II are already done (not asked of 8th graders). Continue U.S. History first (I, then II), then world history if missing, then AP Psychology senior year.
- **Flagged "We'll confirm":** top of a sequence, a course that typically comes earlier in the sequence, a C-/D/F or non-standard grade, other languages, not taking a subject now, or no answer.

## Still open
- Retention: how long to keep rows for families who don't apply, and who deletes them (rows can be deleted by hand in the Sheet).
- Placement assumptions marked above; non-Spanish language policy.
- The 19 flagged school contacts in `data/schools.json` (not shown to families).

The earlier Firebase version is archived next to this folder in `wildewood-transfer-survey-firebase-archive` (not part of the site).
