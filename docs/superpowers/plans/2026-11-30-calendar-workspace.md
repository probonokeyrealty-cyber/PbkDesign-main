# PBK Calendar Implementation Plan

> **REQUIRED WORKFLOW:** Use superpowers:subagent-driven-development for implementation, independent review, and verification.

**Goal:** Add the private, read-only Calendar to the existing staff shell.
**Architecture:** Project saved PBK records through a range-bounded, authenticated bridge read. Let one route own navigation, audience, Smart List and display state.
**Tech stack:** Node, React, Vite, Playwright.
**Spec:** ../specs/2026-11-30-calendar-workspace-design.md

- [x] Test the bridge projection for date bounds, status, privacy, practice isolation, overlapping audiences, verified busy intervals, and timezone transitions.
- [x] Add the read-only bridge query using saved appointments and Ava handoffs. Verify team access and explicitly distinguish disconnected sources.
- [x] Implement Calendar route, navigation, filters, responsive views, preview and details with existing PBK styles. Use synthetic data in browser verification.
- [x] Run projection and browser tests, typecheck and build. This change ends at the local first release. External sources need their existing approved onboarding path.

Verified with `npm run build`, `npm run typecheck`, the Calendar projection and isolated bridge tests, the bridge integrity suite, and `node scripts/calendar-workspace-browser-smoke.mjs --preview`. Chrome used the local production build with synthetic data at 1440 and 390 CSS px. No staging or production deployment was performed.
