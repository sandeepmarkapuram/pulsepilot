# PulsePilot — User Manual

A click-by-click guide to every module. Button labels, field names, page titles and messages are quoted exactly as they appear in the app.

## How to read this manual

**Roles.** PulsePilot has three tiers. Your stored role decides your tier:

| Tier shown in the app | Stored roles | What it means |
|---|---|---|
| **Employee** | `employee`, `recruiter` | Self-service only |
| **Manager** | `manager`, `hr_manager`, `team_lead` | Employee features + approve requests |
| **Admin** (Org Admin / HR Admin) | `hr_admin`, `admin`, `org_admin`, `super_admin` | Everything, plus announcements, holidays, inviting people |

In this manual **"HR Manager"** means a `hr_manager` Manager; **"Org Admin"** means any Admin-tier role. Your tier is shown under your name at the bottom of the sidebar and on **My Profile → Role**.

**Who approves what.** A request is decided by (a) the employee's **reporting manager** if one is set, otherwise (b) **any Manager**, or (c) an **Admin** at any time. Nobody can decide their own request, except that an Admin who is the *only* active admin in the organization may.

**Sidebar.** Dashboard · Attendance · Leaves · Comp-Off · Team Calendar · Holidays · High-Fives · Employees · My Profile (+ **RecruPilot ↗** if you have access). The 🔔 bell sits at the top of the sidebar (top bar on mobile).

> **Cancelling a leave.** On **Leaves → My requests**, click **Cancel** on any of your own *Pending* or *Approved* requests and confirm. Cancellation is instant (no approval needed); an approved leave's days are returned to your balance immediately and your manager is notified. Rejected or already-cancelled requests can't be cancelled.

> **Where the approval screens appear in the app today:** the **Leaves → Pending approvals** list and the **Attendance → Regularization approvals** card are shown to **Manager-role** users; the **Comp-Off → Pending approvals** list is shown to **Managers and Admins**. The database authorizes Admins for all three request types, and Admins can approve in bulk through HR Copilot (§13.2). If you are an Admin and do not see a leave/regularization queue, that is current UI behaviour, not a permissions error.

---

## 1. Authentication & First-Time Setup

**Who can use it:** everyone.
**Prerequisites:** an account created by an Admin (see §14). You cannot self-register.

### 1.1 Sign in
1. Open your PulsePilot link. You see the **Sign in** card.
2. Type your work address in **Email**.
3. Type **Password**.
4. Click **Sign in** (it shows *Please wait…* while working).
5. You land on the **Dashboard** ("Hello, *FirstName*").

### 1.2 First sign-in with a temporary password
New accounts are created with a temporary password and flagged for a forced reset.
1. Sign in as above with the temporary password from your Admin.
2. The page **Choose a new password** appears: *"You signed in with a temporary password. Choose your own to continue."*
3. Enter **New password** (at least 8 characters) and **Confirm password**.
4. Click **Save password**. You continue into the app.
   - Errors: *"Password must be at least 8 characters."* · *"Passwords do not match."*
   - **Sign out** (link at the bottom) abandons the reset.

### 1.3 Forgot your password
1. On **Sign in**, click **Forgot password?** → the card becomes **Reset your password**.
2. Enter **Email** and click **Send reset link**.
3. You see *"If that email has an account, a reset link is on its way."* (the same message is shown whether or not the address exists).
4. Open the email link. You arrive on **Set a new password**; enter and confirm a new password, then **Save password**.
5. Click **Back to sign in** at any time to cancel.

### 1.4 Change your password later
**My Profile → Change password** → **New password**, **Confirm new password** → **Update password**. Success toast: *"Password changed successfully."*

### 1.5 Sign out
Click **Sign out** under your name (desktop sidebar) or the exit icon in the top bar (mobile).

### Session handling
- Your session is stored by the browser and refreshed automatically; you stay signed in until you sign out or the session is revoked.
- If you are signed out, any page shows **Sign in**.
- Messages you may see on **Sign in**: *"No team profile exists for this account. Ask your admin to invite you."* · *"This account has been deactivated. Contact your admin."* (you are signed out automatically) · Supabase messages such as *"Invalid login credentials"*.
- **Access restricted** — *"You don't have access to PulsePilot. Please contact your Admin."* appears if your profile's app list excludes PulsePilot. Click **Sign Out**.

### Organization time zone
Your organization has one time zone (default **Asia/Kolkata**; set by your administrator). "Today", the work date of a check-in, and the time quoted in check-in notifications all follow the **organization's** time zone, not your laptop's. So an employee travelling or a manager in another country still sees the same working day. Clock times shown in tables use your browser's zone.

**What happens next:** after sign-in the app loads your profile, organization name (top of the sidebar) and time zone.

**Common errors / rules**
- Wrong password → red error under the form; try again or use **Forgot password?**.
- Reset email not arriving → check spam; the link opens the app and forces **Set a new password**.

---

## 2. Dashboard & Daily Digest

**Who can use it:** everyone (the Daily Digest is Manager-role only).
**Route:** `/` (sidebar **Dashboard**).

### 2.1 Reading the Dashboard
Top to bottom you see:
1. **Hello, *FirstName*** and today's date.
2. **HR Copilot** bar (see §13).
3. **Today's attendance** — your Check In / Check Out card (§3).
4. **Next holiday** — name, weekday/date and a badge (*Today / Tomorrow / In n days*).
5. **Leave balance** — four tiles: **Casual, Sick, Earned, Comp-Off**.
6. **Immediate attention** — your pending items.
   - *Employee:* **Pending leave requests**, **Pending comp-off requests** (and **Pending regularization requests** if any) with counts; a yellow *"You haven't checked in today."* appears on weekdays when you have no log yet.
   - *Manager:* **Pending leave approvals**, **Pending comp-off approvals**, **Pending attendance regularizations** (other people's pending requests) — each is a link to the right page.
7. **Who's out today**, **Quick links**, **Flash news & announcements**, **Birthdays & anniversaries (30 days)**.

### 2.2 Daily Digest (Managers)
Inside **Immediate attention** managers see **✨ AI Daily Digest**.
1. If nothing is pending it says *"Nothing is waiting for your approval."*
2. Otherwise click **Summarize** → *"Click Summarize for a 2-sentence digest of what is pending."* becomes a two-sentence summary of up to 10 pending leave, comp-off and regularization requests each. The button then reads **Refresh**.
3. If AI is not configured you see *"Configure VITE_GROQ_API_KEY to enable AI features"* and the button is disabled.
4. An amber **RecruPilot coverage:** banner may appear — *"<name> has n active candidates and an approved/pending leave."* It means someone with open recruiting work is going on leave.

### 2.3 Who is out today (privacy)
The **Who's out today** card lists each person with an **approved** leave covering today as *Name — Leave type · till D Mon*; otherwise *"Everyone is in today 🎉"*. **Reasons are never shown to colleagues** — only name, leave type and dates. **Open team calendar →** jumps to §8.

### 2.4 Quick links
**Apply Leave**, **Apply Comp-Off**, **Give High-Five**, **Holiday Calendar**, and **RecruPilot ↗** (only if you have access).

**What happens next:** the page reads live data each time it opens; counts update after you act on a request.

**Common errors / rules**
- Dashboard counts only show *other people's* items for managers (your own requests are excluded).
- Birthdays/anniversaries need date of birth / joining date set by an Admin (§14).

---

## 3. Attendance: Check-In & Check-Out

**Who can use it:** Employee, Manager, Admin (everyone records their own attendance).
**Prerequisites:** none. Available on the **Dashboard** and **Attendance** pages.

### Check in
1. Open **Dashboard** or **Attendance** and find **Today's attendance** (timer shows `00:00:00`, badge *Not started*, text *"Not checked in yet"*).
2. Click the green **Check In** button.
3. Toast: **"Checked in successfully at hh:mm AM/PM"**. The timer starts counting; the badge becomes **Present**.

### Check out
1. When you finish, click the red **Check Out** button.
2. Toast: **"Checked out successfully at hh:mm AM/PM"**.
3. The card shows *"Checked in at … · out at …"* and a green **Day complete** badge; the button disappears.
   - Total hours are stored to 2 decimals; if you worked **under 4 hours** the status is set to **Half Day**, otherwise **Present**.

### How the date and time are recorded
- The **server** stamps the check-in moment and decides the **work date in the organization's time zone** — your device clock/date is not trusted. A check-in just after local midnight but before midnight in the org's zone still belongs to the org's day.
- Table times (Check in / Check out columns) are shown in your browser's local time.

### Duplicate prevention
You can have **one attendance record per day**. After you check in the button turns into **Check Out**; after you check out it becomes **Day complete**. If a second check-in is attempted anyway the database rejects it and an error toast appears.

### Review your month
On **Attendance**: a Monday-first month grid (green = Present, amber = Half Day, red = other statuses, grey = no record) with **‹ Prev / Next ›**, a summary like *"12 days recorded · 96.0 hours this month"*, and a **Daily log** table (Date, Check in, Check out, Total hours, Status, Regularization).

**What happens next:** your approver(s) receive a **Check-in** / **Check-out** bell notification: *"<Name> checked in at 09:30 AM."* (time in the org time zone). If you have a reporting manager only they are notified; otherwise all Managers; if the org has no Managers, Admins.

**Common errors / rules**
- Forgot to check in/out? Use **Regularize** (§4).
- Check-out earlier than check-in is rejected.

---

## 4. Attendance Regularization

Fix a missed or wrong attendance day.

### 4A. Submitting a request

**Who can use it:** Employee, Manager (and Admin) — for your own days.
**Prerequisites:** the day must be in the past.

**A. Regularize an existing day** 
1. **Attendance → Daily log**, find the row.
2. Click **Regularize** in its last column (if a request is already open it shows **Pending Regularization** instead).
3. The dialog **Regularize *<date>*** opens, pre-filled with the logged times.

**B. Regularize a missed day (no record)**
1. **Attendance → Daily log** header → **Regularize a Missed Day**.
2. Dialog **Regularize a missed day** opens. Pick **Date** (defaults to yesterday; only past dates are allowed).

**Then, in both cases:**
3. Set **Check-In Time** and **Check-Out Time** (time fields — both required).
4. Write the **Reason** (required).
5. Click **Submit request** (*Submitting…*), or **Cancel**.
6. Toast: **"Regularization request submitted successfully"**. The request appears under **My regularization requests** with a **Pending** badge.

**What happens next:** managers/admins get a bell notification **New regularization request** — *"<Name> requested attendance regularization for <date>."* — linking to **/attendance**. When decided, you receive **Attendance regularization approved/rejected** and the badge changes; any reviewer note is shown beside the request in quotes.

**Common errors / rules**
- *"Check-in time is required."* · *"Reason is required."* · *"Check-out time is required."* · *"Check-out must be after check-in."*
- *"Pick a past date."* (today/future not allowed)
- *"A log already exists for that day — use "Regularize" on its row instead."* (missed-day form)
- *"A pending request already exists for that day."* — only **one pending request per day**.
- Error toast format: *"Couldn't submit regularization request: …"*.

### 4B. Reviewing requests (Manager)

**Who can use it:** Manager-role users (reporting manager of the employee, or any Manager if the employee has none). The database also lets Admins decide.
**Prerequisites:** a pending request from someone else.

**Via the Bell (fastest)**
1. Click the 🔔; the item **New regularization request** is highlighted (unread).
2. Click it → you are taken to **/attendance** and the item is marked read.
3. Scroll to the **Regularization approvals (n)** card.

**Via the page**
1. Open **Attendance** and scroll to **Regularization approvals (n)**. (Empty state: *"No regularization requests waiting."*)
2. Each entry shows *Name · Day, date*, *In hh:mm → Out hh:mm · reason*, and chips such as **1st regularization this month** (amber/red from the 2nd/3rd).
3. Optionally click **Get AI brief** (§13) for **Approve / Review / Risk** tags.
4. Optionally type **Notes (optional)** — it is stored as the reviewer note and shown to the employee.
5. Click **Approve** (green) or **Reject** (red).

**What happens next**
- **Approve:** the attendance record for that date is created or **overwritten** with the requested in/out times, hours are recalculated, status = **Present**. The request becomes **Approved**.
- **Reject:** the request becomes **Rejected**; attendance is unchanged.
- The employee is notified (*"Your attendance regularization was approved/rejected."*). The queue refreshes.

**Common errors / rules**
- Inline red message under the card: *"Request already decided"* (someone else got there first) · *"You cannot decide your own request"* · *"Not authorized to decide this request"* (you are not this person's reporting manager and they have one) · *"Regularization request not found or not authorized"*.
- Your **own** requests never appear in your queue.

---

## 5. Leave Management

**Route:** `/leaves` (sidebar **Leaves**).

### 5A. Check your balances
- **Dashboard → Leave balance** (Casual, Sick, Earned, Comp-Off) or **My Profile → Leave balances**.
- In the **Leave type** dropdown each option shows what is left, e.g. *Casual (12 left)*. *Unpaid* has no balance.
- Defaults for a new employee: Casual 12, Sick 6, Earned 15, Comp-Off 0 (set by your organization).

### 5B. Apply for leave
**Who:** Employee, Manager, Admin. **Prerequisites:** enough balance in the chosen type (not required for Unpaid).
1. Open **Leaves**. In **Apply for leave**, choose **Leave type**: *Casual, Sick, Earned, Comp Off, Unpaid*.
2. Click **From Date** → a calendar opens. **Weekends, company holidays and days you already have booked are disabled.** Pick the first day. (**To Date** is auto-filled with the same day.)
3. Click **To Date** and pick the last day (cannot be before From).
4. Read the live counter: **"n working day(s) (weekends & holidays excluded)"**. This is the number deducted when approved.
5. Type the **Reason \*** (required).
6. Click **Submit request** (*Submitting…*). The button stays disabled while the counter is 0.
7. Toast: **"Leave applied successfully"**. The request appears in **My requests** (Type, Dates, Days, Status) as **Pending**.

**What happens next**
- Your approver gets a bell notification **New leave request** — *"<Name> requested 2d Casual leave (24 Dec 2026 → 25 Dec 2026)."* (link **/leaves**). With a reporting manager → only them; otherwise all Managers; if none, Admins.
- **Balance is *not* deducted yet** — a pending request does not reserve days.

**Common errors / rules**
- *"Please enter a reason for your leave request."* · *"Please select both From and To dates."* · *"End date cannot be before start date."*
- *"Selected date falls on a weekend. Leaves cannot be applied on weekends."* · *"Selected date is a company holiday (<name>). Leaves cannot be applied on holidays."* · *"Selected range only includes weekends/holidays. Please choose working days."*
- **Not enough balance:** *"You only have n casual day(s) available."*
- **Overlapping dates are blocked:** *"You already have a pending leave request covering <dates>."* (or "approved"). Even if the screen check were bypassed, the database refuses with *"You already have a pending or approved leave request overlapping these dates."* Rejected and cancelled leaves do **not** block re-booking.
- Failure toast: *"Couldn't submit leave request: …"*.

### 5C. Track status
**My requests** shows **Pending** (amber), **Approved**, **Rejected**. You also get a bell notification **Leave request approved/rejected** — *"Your Casual leave (24 Dec 2026 → 25 Dec 2026) was approved."*

### 5D. Approve or reject (Manager)
**Who:** Manager (their reports, or anyone unassigned); the database also allows Admin. **Prerequisites:** a pending request from someone else.
1. Click the bell item **New leave request** (opens **/leaves**) or open **Leaves** directly.
2. In **Pending approvals (n)** read each line: *Name · Type · nd*, then *dates · reason*. Chips such as **No overlap** (green), **1 teammate also off** (amber) or **2 teammates also off** (red) show team coverage.
3. (Optional) **Get AI brief** for a summary and Approve/Review/Risk tags.
4. Click **Approve** or **Reject**.
5. Toast: **"Leave approved successfully"** / **"Leave rejected successfully"**.

**What happens next**
- **Approve:** status → Approved, reviewer and time recorded, and **the matching balance is reduced by the working days** (Casual→casual, Sick→sick, Earned→earned, Comp Off→comp-off; **Unpaid** deducts nothing). The change is logged in the audit trail (§14). The leave now appears on the Team Calendar and Who's out.
- **Reject:** status → Rejected; no balance change.
- The employee is notified.
- Approving twice is impossible: the second attempt fails with *"Request already decided"*.

**Common errors / rules**
- *"Couldn't update the request: Insufficient Casual balance"* — the employee's balance dropped since they applied (e.g. another leave was approved first). Reject it or ask HR to adjust the balance.
- *"You cannot decide your own request"* · *"Not authorized to decide this request"* · *"Request already decided"*.
- Managers can only *see* requests of their reporting line (their direct reports, plus anyone with no reporting manager); Admins and HR Managers see all.
- There is no in-app "cancel leave" button today.

---

## 6. Comp-Off (Compensatory Off)

**Route:** `/comp-off` (sidebar **Comp-Off**). Header: *"Balance: n day(s). Claim a day for working a weekend or holiday."*

### 6A. Apply
**Who:** Employee, Manager, Admin. **Prerequisites:** you worked on a weekend or company holiday that is already past (or today).
1. Open **Comp-Off** → **Apply for comp-off**.
2. Click **Date worked (weekend or holiday)** and choose the day. Only **weekends and company holidays up to today** are selectable.
3. Fill **Reason / work done \*** (required).
4. Click **Submit request**.
5. Toast: **"Comp-off applied successfully"**; the request is listed in **My requests** (Date worked, Reason, Status).

**What happens next:** approvers receive **New comp-off request** — *"<Name> requested comp-off for 20 Dec 2026."* (link **/comp-off**).

**Errors / rules**
- *"Please enter a reason for your comp-off request."* · *"Please select the date you worked."*
- *"You can only claim comp-off for a day you have already worked."* (future date)
- *"Comp-Off can only be applied for work done on a weekend or company holiday."*
- *"You already have a request for that date."* (a Pending or Approved one; a Rejected one can be re-submitted)
- Failure toast: *"Couldn't submit comp-off request: …"*.

### 6B. Track status
Pending → **Approved** / **Rejected** badge in **My requests**; bell notification **Comp-off request approved/rejected** — *"Your comp-off request for 20 Dec 2026 was approved."*

### 6C. Approve / reject (Manager or Admin)
1. Open the bell item **New comp-off request** or **Comp-Off → Pending approvals (n)**.
2. Review *Name · date* and the reason. Chips help: **Falls on a weekend / company holiday**, **Weekend log verified / Attendance log verified** (they actually checked in that day) or **No attendance log that day**, **Not a weekend/holiday** (red).
3. Click **Approve** or **Reject** → toast **"Comp-off approved successfully"** / **"Comp-off rejected successfully"**.

**What happens next**
- **Approve:** the employee's **`comp_off_balance` is credited automatically** (by the request's `days_earned`, normally 1 day) and an audit row with reason `comp_off_credited` is written. The credit is usable as leave type **Comp Off** on the Leaves page.
- **Reject:** no credit.
- Employee is notified in both cases.

**Errors:** *"Request already decided"* · *"You cannot decide your own request"* · *"Not authorized to decide this request"*.

---

## 7. Appreciations (High-Fives)

**Route:** `/appreciations` (sidebar **High-Fives**). *"Recognise a colleague. Everyone in the workspace can see it."*
**Who:** everyone. **Prerequisites:** none.

1. Open **High-Fives** → **Send appreciation**.
2. **Who?** — pick a colleague from *"Select a colleague…"* (active members; you are not listed).
3. **Category** — choose one: 🖐️ **High Five**, 🤝 **Teamwork**, 💡 **Innovation**, 🦸 **Customer Hero**, 🏆 **Ownership**.
4. Write the **Message** (required, max 500 characters). Optional: **✨ Polish with AI** rewrites your draft (needs AI configured).
5. Click **Send** (enabled once a person and message are set).
6. Toast: **"High-five sent to <Name>!"**. The form clears and your message appears at the top of **Appreciation feed**.

**What happens next / verify delivery:** the recipient gets a bell notification **You received a high-five** — *"<You> sent you a high-five: <first 120 characters>"* — linking to **/appreciations**. To verify, ask them to check their bell, or look for your entry (*You → Name*, category badge, date) in the feed, which shows the 100 most recent for the whole organization.

**Rules / errors:** you cannot appreciate yourself (the database rejects it), only colleagues in your organization. Error toast: *"Couldn't send high-five: …"*. Appreciations cannot be edited or deleted.

---

## 8. Team Calendar

**Route:** `/calendar` (sidebar **Team Calendar**). *"Approved leaves and company holidays."*
**Who:** everyone.

1. Open **Team Calendar**. The current month is shown Monday-first.
2. Use **‹ Prev** / **Next ›** to change month.
3. Coloured dots under a date: amber = **Holiday**, sky = **Casual**, rose = **Sick**, emerald = **Earned**, violet = **Comp Off**, slate = **Unpaid** (legend below the grid). Holiday dates have an amber tint.
4. Click any date. The right-hand card (titled with that date) lists the holiday (*"<name> · Holiday"*) and each person on leave (*Name · Type* with *date → date*). Otherwise: *"No one is out and no holiday on this day."*

**Privacy rules:** only **Approved** leave is shown, never Pending/Rejected, and **never the reason**. Everyone in the organization sees names, leave type and dates; nobody sees other organizations.

**Note:** the view is not filterable by person or team; navigate by month and date.

---

## 9. Notifications (Bell)

**Who:** everyone. The 🔔 sits in the sidebar header (mobile: top bar); a red badge shows the unread count (**99+** max).

1. Click the 🔔 to open the **Notifications** panel (latest 30).
2. Use the tabs **All** / **Unread (n)**. Empty states: *"You're all caught up."* / *"No unread notifications."*
3. Unread items have a bold title, indigo bar and dot. Click an item: it is **marked read** and you are **redirected to the matching page**:

| Notification | Opens |
|---|---|
| New leave request · Leave request approved/rejected | `/leaves` |
| New comp-off request · Comp-off request approved/rejected | `/comp-off` |
| New regularization request · Attendance regularization approved/rejected · Check-in/Check-out | `/attendance` |
| You received a high-five | `/appreciations` |
| New announcement | `/` (Dashboard) |

4. **Mark all as read** (top right of the panel) clears every unread item at once.
5. **Enable Device Notifications** (in the panel and on **My Profile → Device notifications**) asks your browser for permission; afterwards new alerts also appear as system notifications. If blocked: *"Notifications are blocked. Enable them in your browser/device settings."* On iPhone, add the app to your Home Screen first.

**Live behaviour:** new notifications arrive instantly (the panel updates and a blue toast pops up — click the toast to jump to the page); the badge also refreshes every 60 seconds.

**Rules:** you only ever see your own notifications.

---

## 10. Announcements (`flash_news`)

### Post an announcement (Org Admin)
**Who:** Admin tier only. **Prerequisites:** none.
1. Open the **Dashboard** → **Flash news & announcements**.
2. Enter **Headline** (required) and, optionally, **Details (optional)**.
   *Optional:* **✨ Draft with AI** (needs a headline) polishes the headline/details.
3. Click **Post** (enabled once a headline exists).
4. Toast: **"Announcement posted successfully"**. It appears at the top of the list with its date.
   - Failure: *"Couldn't post announcement: …"*.

### View (all roles)
- **Dashboard:** the card lists the 10 latest active announcements (bold headline, details, date). Empty state: *"No announcements."* (*"Announcements from your admins will show up here."*)
- **Bell:** every other active member receives **New announcement** with the headline; clicking opens the Dashboard.

### Archive
Admins see **Archive** on each item; it hides the announcement for everyone (it is not deleted) and sends no notification. Failure toast: *"Couldn't archive announcement: …"*.

**Rules:** only Admins can post/archive (enforced by the database); the poster is not notified of their own announcement.

---

## 11. Reports & Monthly CSV Export

**Who:** Manager and Admin. **Where:** **Attendance** page → **Monthly report** card.

1. Open **Attendance** and scroll to **Monthly report**.
2. Choose the **month** (dropdown) and type the **year** (2000–2100).
3. Click **Export Monthly CSV** (*Exporting…*).
4. A file named **`pulsepilot-monthly-report-YYYY-MM.csv`** downloads (UTF-8 with BOM, opens correctly in Excel).

**Columns:** `Employee Name, Email, Date, Status / Type, Check-In, Check-Out, Days / Hours, Approval Status`.
**Rows:**
- Attendance → `Attendance: Present` (etc.), check-in/out times (24-hour), hours, approval `N/A`.
- Leave overlapping the month → `Leave: Casual` (etc.), date or `start to end`, days, status.
- Comp-off worked in the month → `Comp-Off`, 1, status.

**Rules / limits**
- The export contains **what you are permitted to see**: attendance and comp-off for the organization; **leave rows only for people you can see** (a Manager sees their own reports and unassigned employees; Admins and HR Managers see everyone).
- Past employees appear as *Former member*.
- Errors appear in red under the controls (*"Export failed"* or the database message).

---

## 12. Profile Management

**Route:** `/profile` (sidebar **My Profile** or click your name). Title **My Profile** — *"Your employment details and contact information."*
**Who:** everyone, for their own profile.

### Editable fields
1. **Contact & about me:**
   - **Phone** — digits, spaces and `+ - ( )`, roughly 8–20 characters. *"Enter a valid phone number (digits, spaces, +, -, parentheses)."*
   - **Location** — up to 100 characters (*"City, Country"*).
   - **Bio (n/500)** — up to 500 characters.
   - Click **Save changes** → toast **"Profile updated."** (Failure: *"Couldn't save your profile: …"*)
2. **Change password** — see §1.4.
3. **Device notifications** — see §9.

### Read-only (locked) fields
**Employment details** shows Full name, Email, **Role**, Designation, Joining date, Date of birth and all four **Leave balances**. These cannot be edited here. The database additionally **blocks everyone except an Admin** from changing **role, leave balances, reporting manager, active status, allowed apps and email** — even through direct API calls — and only a platform super admin can change organization or identity. Ask your Admin for corrections.

---

## 13. AI Briefs / HR Copilot

AI features are optional and require the deployment to have a Groq key configured. If it is missing, the controls are disabled and show *"Configure VITE_GROQ_API_KEY to enable AI features"*. **The AI never approves or submits anything on its own** — you always confirm.

### 13.1 AI Brief on approval pages (Managers)
**Where:** **Leaves → Pending approvals**, **Comp-Off → Pending approvals**, **Attendance → Regularization approvals**.
**Prerequisite:** at least one pending request.
1. In the card click **Get AI brief** (button shows *Thinking…*, then **Refresh**).
2. A 2-sentence summary appears in the **✨ AI Brief** box, and each request gains a tag: **✨ Approve** (green), **✨ Review** (amber) or **✨ Risk** (red) with a short note.
3. Combine this with the built-in chips (overlap counts, weekend/holiday checks, regularizations this month), then decide with **Approve / Reject** as normal.

If it fails you see a red message (e.g. a model/network error); you can still decide manually.

### 13.2 HR Copilot (everyone, Dashboard)
1. In the **✨ HR Copilot** bar type a request, e.g. *"Apply casual leave next Monday and Tuesday"*, or click a chip: **Apply sick leave tomorrow** · **Regularize yesterday 9:30 AM to 6:30 PM** · **Check my leave balance & next holiday**. Click **Ask**.
2. For leave/regularization a confirmation panel shows the parsed request (type, dates, working days / date, times). If the start date is a weekend or holiday you get a blue note and the next working day is selected.
3. Fill the required **Reason \*** and click **Confirm & Submit** (or **Cancel**). The same checks as the forms apply (balance, overlap, working days).
4. Results show as *"Leave request submitted (n days, Pending approval)."* or *"Regularization request submitted (Pending approval)."*
5. **Managers/Admins only:** typing *"approve all pending"* shows **Approve all n pending request(s)?** with a count per type → **Confirm & Approve All**. Each request is still individually authorized; the result reads *"Approved n request(s)… "* and mentions any that could not be approved.

Other AI helpers: **✨ Draft with AI** (announcements, §10), **✨ Polish with AI** (high-fives, §7), **✨ AI Daily Digest** (§2.2).

---

## 14. Admin Operations & Audit Trail

### 14.1 Manual user onboarding (Org Admin)
Onboarding is manual — there is no self-registration or bulk import.
1. Open **Employees** (the header shows *"n people in your workspace."*). Only Admins see **+ Add employee**.
2. Click **+ Add employee** → the **Invite employee** card opens.
3. Fill **Full name**, **Work email**, **Designation**, **Role** (*Employee / Manager / Admin*), **Date of birth**, **Joining date**.
4. Click **Create & send welcome email** (*Creating…*).
5. A green box reports *"Invite email sent to <email>"* (or *"Created <email>. Email was not sent, so share these credentials manually."*) and shows the **Temporary password**. Send it to the person securely; they must change it at first sign-in (§1.2).
   - If DOB/joining date could not be saved you see an amber warning.
6. The person appears in the table (Name, Email, Designation, Role badge, Joined, Status).

Errors from the invite service: *"Only organization admins can invite members"* · *"Full name and email are required"* · *"A member with this email already exists"* / *"A user with this email already exists"*.

New members start with balances **Casual 12 / Sick 6 / Earned 15 / Comp-Off 0**. The following are **not** available in the UI and are done by an administrator in the Supabase dashboard/SQL editor: assigning a **reporting manager** (`team_members.reporting_manager_id`), adjusting balances, deactivating a user (`is_active = false`), and changing a role. Until a reporting manager is set, *all* Managers can see and approve that person's requests.

**Holidays (Admin):** **Holidays** page → **Add holiday** form (**Date**, **Name**, **Description (optional)**) → **Add holiday** (toast *"Holiday added."*); **Edit** → **Save changes** (*"Holiday updated."*); **Delete** asks for confirmation. Duplicate date: *"A holiday already exists on that date."* Holidays drive the leave/comp-off date pickers and the Team Calendar. Use ‹ › to change the year.

### 14.2 Resolving balance disputes with `leave_balance_logs`
Every change to Casual, Sick, Earned or Comp-Off balance is recorded automatically. There is no screen for it yet; inspect it in the Supabase **SQL editor** (or via the API as an Admin/HR Manager; employees can read only their own rows).

```sql
select l.created_at, m.full_name, l.balance_type, l.delta,
       l.previous_balance, l.new_balance, l.reason, l.reference_id, c.full_name as changed_by
from leave_balance_logs l
join team_members m on m.id = l.team_member_id
left join team_members c on c.id = l.changed_by
where m.email = 'employee@example.com'
order by l.created_at desc;
```

How to read it:
- **`reason = leave_approved`** — a leave was approved; `delta` is negative; `reference_id` is the `leave_requests.id` (check its dates/days).
- **`reason = comp_off_credited`** — a comp-off approval; `delta` positive; `reference_id` is the `comp_off_requests.id`.
- **`reason = manual_adjustment`** — anything else (an admin edit or a service-role change); `changed_by` shows who, empty for the service role.
- `previous_balance → new_balance` lets you verify each step reconciles to today's balance.

To correct a mistake, adjust the balance as an Admin; the correction is itself logged as a `manual_adjustment`, so history is never rewritten.

---

## 15. Quick Troubleshooting & FAQ

**I can't sign in.** Check email/password; use **Forgot password?**. *"This account has been deactivated"* → contact your Admin.

**I see "Access restricted".** Your profile excludes PulsePilot — ask your Admin.

**I forgot to check in.** Use **Attendance → Regularize a Missed Day** (past date only).

**Check-in button is gone.** You are already checked out for today (**Day complete**) — one record per day.

**I can't pick a date when applying leave.** Weekends, company holidays and days you already booked are disabled on purpose.

**"You already have a … leave request covering …".** You have a Pending/Approved leave on those dates; choose different dates.

**"You only have n day(s) available".** Your balance for that type is lower than the working days requested; choose another type or **Unpaid**.

**My approved leave didn't reduce my balance / reduced it twice.** The balance drops once, at approval. Check §14.2 for the exact entries.

**"Request already decided".** Someone else already approved/rejected it; refresh the page.

**"You cannot decide your own request".** Ask another approver.

**I don't see an employee's request.** Managers see their reporting line (and employees with no reporting manager). Ask an Admin to set `reporting_manager_id`.

**Who can see why I took leave?** You, your approver(s), and Admins/HR Managers. Colleagues see only that you are out, the leave type, and the dates.

**Comp-off won't let me pick a weekday.** Comp-off is only for weekends and company holidays that have passed.

**No bell notification arrived.** Reopen the bell (it refreshes), check **Unread**, and make sure you are the right approver — requests go to the reporting manager first.

**AI buttons are greyed out.** The AI key is not configured for your deployment; everything else works without it.

**Times look different from my wall clock.** Work dates follow the **organization** time zone; table clock times follow your browser.

**The app shows an old version.** It updates itself when you refocus the tab; reload once if needed.
