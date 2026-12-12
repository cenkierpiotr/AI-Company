# AI Company OS for non-technical readers

[PL dla nietechnicznych](PL-dla-nietechnicznych.md) | [PL technicznie](PL-technicznie.md) | [EN for non-technical](EN-for-non-technical.md) | [EN technical](EN-technical.md) | [README](../../README.md)

## Table of contents

1. [What it is](#1-what-it-is)
2. [The problem it solves](#2-the-problem-it-solves)
3. [A day with the system](#3-a-day-with-the-system)
4. [Security and human control](#4-security-and-human-control)
5. [What is ready and what is off by default](#5-what-is-ready-and-what-is-off-by-default)
6. [Honest status and limitations](#6-honest-status-and-limitations)
7. [Metaphors](#7-metaphors)
8. [Glossary](#8-glossary)
9. [Where to read more](#9-where-to-read-more)

## 1. What it is

AI Company OS (ACOS) is an operating system for a company run by scalable AI roles and personas. It is inspired by the concept "53 AI Agents Running a Zero Human Company", but it puts a human in charge of approving and signing. AI assistants prepare the work; the boss signs.

A company can start light and grow by "hiring" more roles and agents. AI HR does this using a library of 418 personas. Every hire needs human approval.

The dashboard follows the system light or dark theme. At the top is a KPI bar with four fields (in the interface: Revenue, Human Employees, AI Agents, and Waiting on Your Yes, in Polish labels). At the center is The Brain, the AI CEO. Below are four departments: CMO, CRO, COO, and CFO, plus a morning report (morning-page). Of the original concept, the Knowledge Layer currently works in the background (knowledge search), while signal servers and a separate What Interrupts the Loop section do not have their own views yet.

## 2. The problem it solves

AI can write, plan, and act quickly. That raises a simple question: who decides? Without structure, AI work scatters across tools, and nobody can say what was only a proposal, what was approved, and what already left the company.

ACOS separates preparation from permission. AI roles and agents prepare work; humans approve it. A human sets where approval is required: separately for emails, payments, official filings, publications and other kinds of action. New installations default to agent freedom, while existing installations keep full approval. Everything an agent does on its own is fully recorded in the audit trail. Some safeguards always stay: signing is done only by a human, data deletion always needs approval, and payments and official filings need a separate, explicit confirmation from the owner before they can run automatically. Status: the decision is adopted (ADR-0025), while the code still runs in draft mode until the next plan stages are delivered.

The system also gives one place to look: the decision inbox collects items waiting for a human, the KPI bar shows how many items are Waiting on Your Yes, and departments give the work a home. The result is not a company without people. It is a company where AI carries the volume and humans carry the judgment.

## 3. A day with the system

Screenshots are listed in the index [INDEX.md](../marketing/screens/INDEX.md); image files are kept locally (outside git) and use synthetic data of a fictional company.

### Morning report

The day starts with the morning report (morning-page). It shows what changed, what is moving, and what needs a human, including the KPI bar, The Brain, and the four departments, while items needing attention go to the decision inbox. It is not a flood of notifications but a briefing before the working day.

### Decision inbox "Waiting on Your Yes"

The decision inbox is the human queue. It collects everything waiting for approval: yes, no, or "fix it". High-risk items, or items above an amount threshold, need a second factor (WebAuthn). It works like two keys to a safe: one is the decision, the other confirms the right person is deciding. Signing is always done by a human.

### AI HR hires roles and agents

AI HR handles growth. It proposes new roles and agents, matching personas from the library of 418. A company can start with a small team and add capacity as work demands. AI HR prepares the proposal, and a human confirms it.

**Small office team.** The "Who are you missing?" wizard asks four simple questions and suggests which AI staff to hire (office assistant, document clerk, invoice clerk, reception). Clicking "Apply" sets the approval rules and prepares hiring drafts. Nothing switches on by itself, and payments, data deletion, contracts and taxes always wait for your approval.

**Your own employee.** When the role you need is not in the catalogue, describe it in your own words (role, position, duties). The HR agent prepares a draft with minimal permissions. After you approve it, the draft goes to the Inbox as a hiring request, and the employee is created only after your decision there.

### Departments CMO, CRO, COO, CFO

The dashboard shows four departments. Each is a home for the roles and agents working in that area. Departments use the Knowledge Layer, and The Brain ties the picture together and routes items to the decision inbox. A person does not need to know every detail but can see what departments prepared and what waits for their yes.

## User interface (UI v2)

The system has a new dark interface that looks like a company office.

- **Menu:** Dashboard, Office, Inbox, AI Team, Report, Settings and All modules (60+ screens).
- **Office:** a map of the office with departments and agent desks. Clicking a desk opens the agent panel, and the AI CEO, Ania, leads the departments.
- **AI agents:** 1000 portraits, each with a clear "AI" badge so an agent is never mistaken for a human.
- **Decision Inbox:** three zones (Critical, Needs attention, Routine), with an effect preview and source data. Critical items add deliberate friction: open 2 sections and wait 3 seconds. You can undo within 5 seconds, use the shortcuts Alt+J/K/A/E/R and approve routine items in batches.
- **Hire an AI agent:** 4 steps (Role, Persona, Permissions, Summary). The human has the last word.
- **Company levels and XP:** light gamification. The **kill switch** requires a reason and a confirmation.
- **Phone and accessibility:** mobile version with bottom navigation, WCAG 2.1/2.2 AA.
- **Demo data:** every demo screen shows synthetic data (the fictional company Medium Company).

AI prepares the work, a human sets where it is approved. The current code runs in draft mode (everything waits for approval); approval policies are adopted by decision (ADR-0025) and await implementation. The system has not been verified on a real company.

## 4. Security and human control

**Approval policies.** A human (admin) sets in the Approvals tab which kinds of action run automatically (`auto`), automatically with a notification (`auto_notify`), or wait for approval (`require_approval`). There are three presets: Full freedom, Balanced and Cautious. New installations start with Full freedom, existing ones keep full approval. Every policy change and every automatic action goes to the hash-chained audit trail. Hard safeguards always stay: kill switch, signing only by a human (an agent that tries to sign is refused and the attempt is audited), quarantine of untrusted content, AI labels, limits, consents and suppression list, and mandatory approval for data deletion. Payments and official filings need approval even under Full freedom until the owner separately and explicitly confirms automatic mode. Honestly: external adapters (bank, KSeF, mail) are still fakes pending a separate owner decision, so automatic mode has an effect only where an adapter is real. Until policies are implemented the code runs in draft mode.

**Four eyes.** For the most important decisions one person is not enough. High-risk items need a second factor. Stopping an agent of class critical needs a second administrator and a one-time code valid for one hour.

**Kill switch.** A red emergency stop button. Only an administrator can use it, and a reason is required. It stops new tasks globally, for one agent, or for one connector. If a switch stays active for more than 4 hours, the system raises an alert.

**Audit.** Audit entries are linked by a chain of hashes, and the application account has no permission to change or delete them; the chain head is additionally anchored outside the database. It is a ledger from which a page is hard to tear out unnoticed.

**Privacy.** A person's data can be irreversibly destroyed by deleting their encryption key (crypto-shredding). Human roles are simple: viewer looks, approver approves, admin manages (there is also a compliance role).

## 5. What is ready and what is off by default

All optional integrations and modules start OFF. The system never turns on by itself anything that sends data outside or acts without a human.

**Switches in the panel.** Optional integrations (email alerts, automatic agent accreditation, off-site backup) are turned on by an administrator in the Settings panel (`/ustawienia`). They default to OFF, and every change is audited. Accreditation formally grants an agent permission for specific skills; it is manual by default, and an agent of class critical is never accredited automatically.

**Off or in draft mode:** KSeF package export (KSeF is the Polish national e-invoice system), ERP import, SIP/SMS telephony (draft mode), and the process engine (draft only).

**Department modules** (off by default, draft mode until approval policies are implemented, then outgoing actions follow the human's settings): agile, authorities, OHS/ESG, BI, board, budgeting, change management, collections, controls, CRM, facilities, group, HR, insurance, internal audit, investor relations, ISMS, ITSM, knowledge management, lean/six sigma, general ledger, legal, logistics, maintenance, marketing, payroll, PMO, policies, portals, PR, procurement, production, profiles, projects, QMS, R&D, risk, sales invoicing, service billing, strategy, and support. Industry packs: commerce, construction, education, finance, healthcare, manufacturing, NGO, and IT services.

**Ready in code:** the core, a Polish-language web panel, AI HR, the kill switch with four eyes, the hash-chained audit, encrypted backups (daily in daytime, optional off-site copy, weekly restore test when a key is configured), monitoring with alerts, and the installer.

## 6. Honest status and limitations

The project is in staged implementation, delivered in waves. Some parts are ready; others are prepared but not verified on live data.

- Dogfooding on real data (14 days of our own use) has not started. Only a synthetic run exists, and it is not proof.
- Business value is not verified.
- The KSeF integration is checked against synthetic recordings, with no live verification.
- According to the agent go-live runbook, production had one agent without accreditation at the time of writing. Legal data (accreditation, data processing agreements with language-model vendors) must be filled in by the owner.
- External security audit: scope and an evidence package for the auditor are prepared; there is no audit result yet.
- Operations scripts by default do not start between 19:00 and 06:55 (quiet hours).

The system does not replace human decisions.

## 7. Metaphors

- **An office with assistants:** assistants prepare documents, the boss signs them.
- **A red emergency stop in a factory:** the kill switch halts the line, and four eyes make sure nobody presses it rashly.
- **Two keys to a safe:** for an important decision one person is not enough.
- **A ledger with no torn-out pages:** the audit records who did what and when.
- **Breakers in the safe position:** optional features start off until someone turns them on deliberately.
- **A driving licence for an agent:** accreditation names the skills the agent may use.

## 8. Glossary

- **Draft:** a prepared but not live state; it waits for human approval (`require_approval`).
- **Approval policy:** a setting where a human defines which actions run automatically and which wait for approval.
- **Approval:** a human decision that lets a step proceed.
- **Agent:** a software worker performing tasks within given limits.
- **Persona:** a role or profile describing how work is done and what is in scope.
- **Accreditation:** formal permission for an agent to use specific skills.
- **Kill switch:** an emergency stop for new tasks.
- **Four eyes:** a rule that two people review a sensitive action.
- **Audit:** a recorded history of events and changes.
- **Flag / switch:** a setting that is on or off.
- **KSeF:** the Polish national e-invoice system.
- **ERP:** business software for finance, stock, and operations.
- **Backup:** a copy of data used for recovery.
- **DR (disaster recovery):** the plan to get back to work after a major failure.
- **Crypto-shredding:** deleting an encryption key so the data becomes unreadable.
- **WebAuthn:** a web standard for signing in with a key or device, harder to forge than a password.

## 9. Where to read more

- Project home: [README](../../README.md) (Polish, with a link to English)
- For engineers: [EN technical](EN-technical.md)
- Polish version: [PL dla nietechnicznych](PL-dla-nietechnicznych.md)
