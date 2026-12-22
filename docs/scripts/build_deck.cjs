// Generates docs/PulsePilot_Customer_Demo.pptx
// Usage (from any directory with pptxgenjs installed):
//   npm install pptxgenjs && node docs/scripts/build_deck.cjs [output.pptx]
const path = require('path');
const pptxgen = require('pptxgenjs');

const OUT = process.argv[2] || path.join(__dirname, '..', 'PulsePilot_Customer_Demo.pptx');

const C = {
  navy: '0F172A', slate: '334155', mute: '64748B', line: 'E2E8F0', bg: 'F8FAFC', white: 'FFFFFF',
  indigo: '4F46E5', indigoL: 'EEF2FF', teal: '0D9488', tealL: 'CCFBF1', rose: 'E11D48', amber: 'D97706',
};
const FONT = 'Calibri';
const W = 13.333, H = 7.5, MX = 0.7;

const pptx = new pptxgen();
pptx.layout = 'LAYOUT_WIDE'; // 13.333 x 7.5 in
pptx.title = 'PulsePilot — Customer Demo';
pptx.author = 'PulsePilot';

let slideNo = 0;
function base(title, kicker) {
  const s = pptx.addSlide();
  slideNo += 1;
  s.background = { color: C.bg };
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.18, h: H, fill: { color: C.indigo }, line: { color: C.indigo } });
  if (kicker) s.addText(kicker.toUpperCase(), { x: MX, y: 0.4, w: 9, h: 0.3, fontFace: FONT, fontSize: 12, bold: true, color: C.teal, charSpacing: 3, margin: 0 });
  s.addText(title, { x: MX, y: 0.7, w: W - 2 * MX, h: 0.8, fontFace: FONT, fontSize: 30, bold: true, color: C.navy, margin: 0, valign: 'top' });
  s.addText(`PulsePilot  ·  ${slideNo}`, { x: W - 3.2, y: H - 0.45, w: 2.5, h: 0.3, fontFace: FONT, fontSize: 10, color: C.mute, align: 'right', margin: 0 });
  return s;
}

// A card with an accent bar, heading and body text (all text boxes sized to avoid overlap).
function card(s, x, y, w, h, head, body, accent = C.indigo, opts = {}) {
  s.addShape(pptx.ShapeType.roundRect, { x, y, w, h, fill: { color: C.white }, line: { color: C.line, width: 1 }, rectRadius: 0.08 });
  s.addShape(pptx.ShapeType.rect, { x, y: y + 0.18, w: 0.07, h: h - 0.36, fill: { color: accent }, line: { color: accent } });
  s.addText(head, { x: x + 0.28, y: y + 0.15, w: w - 0.45, h: 0.4, fontFace: FONT, fontSize: opts.headSize || 16, bold: true, color: C.navy, margin: 0, valign: 'top' });
  s.addText(body, { x: x + 0.28, y: y + 0.6, w: w - 0.45, h: h - 0.75, fontFace: FONT, fontSize: opts.bodySize || 13, color: C.slate, margin: 0, valign: 'top', paraSpaceAfter: 4 });
}
const bullets = (arr) => arr.map((t) => ({ text: t, options: { bullet: { indent: 14 }, breakLine: true } }));

// 1 ── Title
{
  const s = pptx.addSlide(); slideNo += 1;
  s.background = { color: C.navy };
  s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 0.35, h: H, fill: { color: C.indigo }, line: { color: C.indigo } });
  s.addShape(pptx.ShapeType.rect, { x: 0.35, y: 0, w: 0.08, h: H, fill: { color: C.teal }, line: { color: C.teal } });
  s.addText('PULSEPILOT', { x: 1.0, y: 1.2, w: 8, h: 0.4, fontFace: FONT, fontSize: 16, bold: true, color: '5EEAD4', charSpacing: 6, margin: 0 });
  s.addText('Modern Multi-Tenant HR, Leave & Attendance Platform', { x: 1.0, y: 1.8, w: 10.5, h: 2.0, fontFace: FONT, fontSize: 44, bold: true, color: C.white, margin: 0, valign: 'top' });
  s.addText('One lightweight workspace for attendance, leave, comp-off, regularizations, appreciations and announcements — available as hosted SaaS or a dedicated PaaS deployment.',
    { x: 1.0, y: 4.0, w: 9.5, h: 1.1, fontFace: FONT, fontSize: 18, color: 'CBD5E1', margin: 0, valign: 'top' });
  [['SaaS', C.indigo], ['PaaS', C.teal]].forEach(([t, col], i) => {
    s.addShape(pptx.ShapeType.roundRect, { x: 1.0 + i * 1.6, y: 5.6, w: 1.4, h: 0.5, fill: { color: col }, line: { color: col }, rectRadius: 0.25 });
    s.addText(t, { x: 1.0 + i * 1.6, y: 5.6, w: 1.4, h: 0.5, fontFace: FONT, fontSize: 16, bold: true, color: C.white, align: 'center', valign: 'middle', margin: 0 });
  });
  s.addText('Customer demo', { x: 1.0, y: 6.7, w: 6, h: 0.3, fontFace: FONT, fontSize: 12, color: '94A3B8', margin: 0 });
}

// 2 ── Problem
{
  const s = base('HR operations break in the gaps between tools', 'The problem');
  const w = (W - 2 * MX - 0.6) / 2, h = 2.2;
  card(s, MX, 1.8, w, h, 'Spreadsheet drift', 'Leave balances live in spreadsheets and inboxes. Copies diverge, formulas break, and nobody is sure which number is right.', C.rose);
  card(s, MX + w + 0.6, 1.8, w, h, 'Missed approvals', 'Requests sit in email threads. Managers find out too late; employees chase; coverage gaps surface on the day.', C.amber);
  card(s, MX, 4.25, w, h, 'Timezone bugs', 'Attendance stamped in the wrong day or zone makes payroll and compliance reports disagree with reality.', C.indigo);
  card(s, MX + w + 0.6, 4.25, w, h, 'Zero audit trail', 'When a balance is disputed there is no record of who changed it, when, or why.', C.teal);
}

// 3 ── Solution
{
  const s = base('One platform for the whole employee-time lifecycle', 'The solution');
  const items = [
    ['Attendance', 'Check-in / out, monthly view, org-timezone work dates', C.indigo],
    ['Leave', 'Typed balances, working-day math, holiday-aware pickers', C.teal],
    ['Comp-Off', 'Claim weekend/holiday work; approval credits balance', C.indigo],
    ['Regularizations', 'Fix a missed day with a reviewed, audited request', C.teal],
    ['Appreciations', 'High-Fives visible to the whole workspace', C.indigo],
    ['Announcements', 'Admin posts reach every Bell and Dashboard', C.teal],
  ];
  const cw = 3.7, ch = 2.1, gx = 0.35, gy = 0.35;
  items.forEach(([t, d, col], i) => {
    const x = MX + (i % 3) * (cw + gx), y = 1.8 + Math.floor(i / 3) * (ch + gy);
    card(s, x, y, cw, ch, t, d, col, { headSize: 18 });
  });
  s.addText('Plus: team calendar, holiday calendar, real-time notifications, monthly CSV export and optional AI assistance.',
    { x: MX, y: 6.55, w: W - 2 * MX, h: 0.4, fontFace: FONT, fontSize: 13, italic: true, color: C.mute, margin: 0 });
}

// 4 ── Employee walkthrough
{
  const s = base('Walkthrough — the employee view', 'Live feature tour 1 / 2');
  const rows = [
    ['Check in / out', 'One click on the Dashboard; the server stamps the time and the org-timezone work date.'],
    ['Apply for leave', 'Weekends, holidays and already-booked days are disabled; see working days and balance before you submit.'],
    ['Claim comp-off', 'Pick a weekend or holiday you worked; approval credits your comp-off balance automatically.'],
    ['Send a High-Five', 'Recognise a teammate by category; they get an instant notification.'],
    ['Team Calendar', 'See who is out and company holidays — never the reason.'],
  ];
  rows.forEach(([a, b], i) => {
    const y = 1.75 + i * 0.98;
    s.addShape(pptx.ShapeType.roundRect, { x: MX, y, w: W - 2 * MX, h: 0.82, fill: { color: C.white }, line: { color: C.line }, rectRadius: 0.08 });
    s.addShape(pptx.ShapeType.ellipse, { x: MX + 0.2, y: y + 0.17, w: 0.48, h: 0.48, fill: { color: i % 2 ? C.teal : C.indigo }, line: { color: C.white } });
    s.addText(String(i + 1), { x: MX + 0.2, y: y + 0.17, w: 0.48, h: 0.48, fontFace: FONT, fontSize: 16, bold: true, color: C.white, align: 'center', valign: 'middle', margin: 0 });
    s.addText(a, { x: MX + 0.95, y, w: 2.8, h: 0.82, fontFace: FONT, fontSize: 17, bold: true, color: C.navy, valign: 'middle', margin: 0 });
    s.addText(b, { x: MX + 3.8, y, w: W - 2 * MX - 4.0, h: 0.82, fontFace: FONT, fontSize: 14, color: C.slate, valign: 'middle', margin: 0 });
  });
}

// 5 ── Manager & Admin walkthrough
{
  const s = base('Walkthrough — the manager and admin view', 'Live feature tour 2 / 2');
  const w = (W - 2 * MX - 0.6) / 2, h = 2.2;
  card(s, MX, 1.8, w, h, 'Bell-driven approvals', 'A request notification opens the right approval list in one click. Approve or reject; balances and attendance update atomically.', C.indigo);
  card(s, MX + w + 0.6, 1.8, w, h, 'AI Brief & Daily Digest', 'Optional AI summarizes what is pending and tags each item Approve / Review / Risk, alongside built-in overlap and weekend checks.', C.teal);
  card(s, MX, 4.25, w, h, 'Announcements', 'Admins post once; every member sees it on the Dashboard and in their Bell.', C.teal);
  card(s, MX + w + 0.6, 4.25, w, h, 'Monthly CSV export', 'Attendance, leave and comp-off for any month in one Excel-ready file.', C.indigo);
}

// 6 ── Security
{
  const s = base('Enterprise-grade security, built into the database', 'Security');
  const rows = [
    ['Tenant isolation', 'Per-command Row Level Security keyed to the caller’s organization on every table.', C.indigo],
    ['Privilege-escalation guard', 'A trigger stops anyone but an admin from changing role, balances, manager, status or email.', C.teal],
    ['Private leave reasons', 'Colleagues see who is out and for what type — never why. Reasons reach only the employee, approvers and HR.', C.indigo],
    ['Immutable audit trail', 'leave_balance_logs records every balance change with delta, before/after, reason and actor; clients cannot edit it.', C.teal],
  ];
  const w = (W - 2 * MX - 0.6) / 2, h = 2.2;
  rows.forEach(([t, d, col], i) => card(s, MX + (i % 2) * (w + 0.6), 1.8 + Math.floor(i / 2) * (h + 0.25), w, h, t, d, col));
}

// 7 ── Reliability
{
  const s = base('Reliability you can verify on every release', 'Engineering quality');
  const stats = [['24 / 24', 'automated end-to-end smoke steps green on production'], ['0', 'lint and type errors in the build'], ['15', 'versioned database migrations']];
  const sw = (W - 2 * MX - 0.8) / 3;
  stats.forEach(([n, l], i) => {
    const x = MX + i * (sw + 0.4);
    s.addShape(pptx.ShapeType.roundRect, { x, y: 1.75, w: sw, h: 1.7, fill: { color: C.navy }, line: { color: C.navy }, rectRadius: 0.1 });
    s.addText(n, { x: x + 0.2, y: 1.85, w: sw - 0.4, h: 0.8, fontFace: FONT, fontSize: 40, bold: true, color: '5EEAD4', margin: 0, valign: 'middle' });
    s.addText(l, { x: x + 0.2, y: 2.65, w: sw - 0.4, h: 0.7, fontFace: FONT, fontSize: 13, color: 'E2E8F0', margin: 0, valign: 'top' });
  });
  const w = (W - 2 * MX - 0.6) / 2, h = 1.35;
  card(s, MX, 3.75, w, h, 'Dynamic org timezones', 'Work dates follow each organization’s own time zone, validated in the database.', C.indigo, { bodySize: 12 });
  card(s, MX + w + 0.6, 3.75, w, h, 'Idempotent approvals', 'Row-locked decisions: a double-click or race can never double-deduct a balance.', C.teal, { bodySize: 12 });
  card(s, MX, 5.3, w, h, 'Overlap prevention', 'Overlapping leave and duplicate check-ins are refused by the database itself.', C.teal, { bodySize: 12 });
  card(s, MX + w + 0.6, 5.3, w, h, 'Smoke test after every deploy', 'Playwright drives real employee and manager sessions and cleans up its own data.', C.indigo, { bodySize: 12 });
}

// 8 ── Architecture
{
  const s = base('Architecture at a glance', 'Under the hood');
  const bw = 2.5, bh = 1.0, y = 2.3;
  const boxes = [
    ['Browser / PWA', 'installable, offline-safe shell', C.slate],
    ['React 19 + TypeScript', 'Vite · Tailwind CSS 4', C.indigo],
    ['Supabase APIs', 'Auth · PostgREST · Realtime', C.teal],
    ['Postgres', 'RLS · triggers · RPCs', C.navy],
  ];
  const gap = (W - 2 * MX - 4 * bw) / 3;
  boxes.forEach(([t, d, col], i) => {
    const x = MX + i * (bw + gap);
    s.addShape(pptx.ShapeType.roundRect, { x, y, w: bw, h: bh + 0.3, fill: { color: col }, line: { color: col }, rectRadius: 0.1 });
    s.addText([{ text: t, options: { bold: true, fontSize: 16, breakLine: true } }, { text: d, options: { fontSize: 12 } }],
      { x: x + 0.1, y, w: bw - 0.2, h: bh + 0.3, fontFace: FONT, color: C.white, align: 'center', valign: 'middle', margin: 0 });
    if (i < 3) s.addShape(pptx.ShapeType.rightArrow, { x: x + bw + 0.05, y: y + 0.5, w: gap - 0.1, h: 0.3, fill: { color: C.mute }, line: { color: C.mute } });
  });
  const w = (W - 2 * MX - 0.6) / 2;
  card(s, MX, 4.2, w, 2.2, 'Edge Functions (Deno)', 'invite-member creates users and a forced-reset temp password; complete-password-reset finalizes first sign-in. Service-role keys never reach the browser.', C.teal, { bodySize: 13 });
  card(s, MX + w + 0.6, 4.2, w, 2.2, 'CI/CD', 'Vercel hosts the SPA. GitHub Actions runs the Playwright smoke suite against production after each successful deployment.', C.indigo, { bodySize: 13 });
}

// 9 ── SaaS vs PaaS
{
  const s = base('Deployment options: SaaS or dedicated PaaS', 'Choose your model');
  const hdr = (t, col) => ({ text: t, options: { bold: true, color: C.white, fill: { color: col }, fontFace: FONT, fontSize: 15, align: 'center', valign: 'middle' } });
  const lab = (t) => ({ text: t, options: { bold: true, color: C.navy, fill: { color: C.indigoL }, fontFace: FONT, fontSize: 13, valign: 'middle' } });
  const cell = (t) => ({ text: t, options: { color: C.slate, fill: { color: C.white }, fontFace: FONT, fontSize: 13, valign: 'middle' } });
  const rows = [
    [hdr('', C.navy), hdr('Multi-tenant SaaS', C.indigo), hdr('Dedicated PaaS', C.teal)],
    [lab('Onboarding'), cell('Fast — workspace ready in a day'), cell('Provisioned for you, scoped per engagement')],
    [lab('Data'), cell('Shared platform, strict per-organization isolation'), cell('Isolated database — your own project')],
    [lab('Updates'), cell('Managed — new releases roll out automatically'), cell('You control upgrade timing')],
    [lab('Domain & identity'), cell('Platform domain'), cell('Custom domain; SSO-ready architecture*')],
    [lab('Data residency'), cell('Platform region'), cell('Choose your region')],
    [lab('Commercials'), cell('Per-seat pricing'), cell('Dedicated-environment pricing')],
  ];
  s.addTable(rows, { x: MX, y: 1.7, w: W - 2 * MX, colW: [2.4, 4.7, 4.8], rowH: 0.62, border: { type: 'solid', color: C.line, pt: 1 }, margin: [0.05, 0.12, 0.05, 0.12] });
  s.addText('* SSO integration is delivered as part of a PaaS engagement. Pricing is indicative and confirmed in your proposal.', { x: MX, y: 6.55, w: W - 2 * MX, h: 0.35, fontFace: FONT, fontSize: 11, italic: true, color: C.mute, margin: 0 });
}

// 10 ── Roadmap
{
  const s = base('A modular ecosystem on one shared identity', 'Roadmap');
  const w = (W - 2 * MX - 0.9) / 4, h = 3.4;
  const mods = [
    ['PulsePilot', 'Available', 'Attendance, leave, comp-off, regularization, appreciations, announcements.', C.indigo],
    ['RecruPilot', 'Integrated', 'Recruiting on the same Supabase project; shared users and organizations, with leave-vs-candidate coverage alerts.', C.teal],
    ['OnboardPilot', 'Planned', 'New-hire onboarding that creates the PulsePilot profile and balances for you.', C.slate],
    ['BillPilot', 'Planned', 'Billing and invoicing from approved time and attendance data.', C.slate],
  ];
  mods.forEach(([t, tag, d, col], i) => {
    const x = MX + i * (w + 0.3);
    s.addShape(pptx.ShapeType.roundRect, { x, y: 1.8, w, h, fill: { color: C.white }, line: { color: C.line }, rectRadius: 0.1 });
    s.addShape(pptx.ShapeType.rect, { x, y: 1.8, w, h: 0.12, fill: { color: col }, line: { color: col } });
    s.addText(t, { x: x + 0.2, y: 2.1, w: w - 0.4, h: 0.45, fontFace: FONT, fontSize: 19, bold: true, color: C.navy, margin: 0 });
    s.addText(tag, { x: x + 0.2, y: 2.6, w: 1.4, h: 0.32, fontFace: FONT, fontSize: 11, bold: true, color: C.white, fill: { color: col }, align: 'center', valign: 'middle', margin: 0 });
    s.addText(d, { x: x + 0.2, y: 3.1, w: w - 0.4, h: 1.9, fontFace: FONT, fontSize: 13, color: C.slate, margin: 0, valign: 'top' });
  });
  s.addText('One login, one organization model, one permission vocabulary across every Pilot app.', { x: MX, y: 5.6, w: W - 2 * MX, h: 0.5, fontFace: FONT, fontSize: 16, bold: true, color: C.indigo, margin: 0 });
}

// 11 ── Demo flow
{
  const s = base('Live demo — five steps, about 20 minutes', 'Agenda for today');
  const steps = [
    ['Check in and see the Dashboard', 'Attendance card, balances, Who’s out'],
    ['Employee applies for leave', 'Pickers, working-day count, overlap block'],
    ['Manager approves from the Bell', 'One-click routing, AI Brief, balance deducted'],
    ['Comp-off, regularization and High-Five', 'Self-service plus recognition'],
    ['Admin: announcement, CSV export, audit log', 'Reach everyone; prove every number'],
  ];
  const sw = (W - 2 * MX - 4 * 0.2) / 5;
  steps.forEach(([a, b], i) => {
    const x = MX + i * (sw + 0.2);
    s.addShape(pptx.ShapeType.roundRect, { x, y: 1.9, w: sw, h: 3.9, fill: { color: C.white }, line: { color: C.line }, rectRadius: 0.1 });
    s.addShape(pptx.ShapeType.ellipse, { x: x + 0.2, y: 2.1, w: 0.65, h: 0.65, fill: { color: i % 2 ? C.teal : C.indigo }, line: { color: C.white } });
    s.addText(String(i + 1), { x: x + 0.2, y: 2.1, w: 0.65, h: 0.65, fontFace: FONT, fontSize: 22, bold: true, color: C.white, align: 'center', valign: 'middle', margin: 0 });
    s.addText(a, { x: x + 0.2, y: 3.0, w: sw - 0.4, h: 1.3, fontFace: FONT, fontSize: 16, bold: true, color: C.navy, margin: 0, valign: 'top' });
    s.addText(b, { x: x + 0.2, y: 4.4, w: sw - 0.4, h: 1.2, fontFace: FONT, fontSize: 12, color: C.slate, margin: 0, valign: 'top' });
  });
}

// 12 ── Next steps
{
  const s = base('Next steps: from pilot to launch', 'Let’s get started');
  const w = (W - 2 * MX - 0.6) / 2;
  card(s, MX, 1.8, w, 3.6, 'Onboarding checklist', bullets([
    'Pick SaaS or dedicated PaaS',
    'Confirm organization name and time zone',
    'Provide holiday calendar and leave policy',
    'List admins, managers and reporting lines',
    'Invite pilot users (temporary password, forced reset)',
  ]), C.indigo, { bodySize: 14 });
  card(s, MX + w + 0.6, 1.8, w, 3.6, 'Suggested pilot timeline', bullets([
    'Week 1 — environment, holidays, admins',
    'Week 2 — pilot team invited, training',
    'Weeks 3–4 — live pilot, feedback review',
    'Week 5 — go / no-go and full rollout',
  ]), C.teal, { bodySize: 14 });
  s.addShape(pptx.ShapeType.roundRect, { x: MX, y: 5.7, w: W - 2 * MX, h: 0.9, fill: { color: C.navy }, line: { color: C.navy }, rectRadius: 0.1 });
  s.addText('Contact: [presenter name]  ·  [email]  ·  [phone]', { x: MX + 0.3, y: 5.7, w: W - 2 * MX - 0.6, h: 0.9, fontFace: FONT, fontSize: 18, bold: true, color: C.white, valign: 'middle', margin: 0 });
}

pptx.writeFile({ fileName: OUT }).then((f) => console.log('wrote', f));
