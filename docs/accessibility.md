# Accessibility and responsive audit (Module 28)

Target: WCAG 2.2 level AA. Automated checks find only part of the issues, so the
audit combines an automated suite with a manual checklist.

## Automated suite

`e2e/specs/4-accessibility.spec.ts` (runs with `pnpm test:e2e`) drives the real
client and API with Playwright and checks 17 pages across the public site, the
customer account, the organizer studio and the super admin area:

- **axe-core** (`@axe-core/playwright`) with the `wcag2a`, `wcag2aa`, `wcag21a`,
  `wcag21aa` and `wcag22aa` rule tags, at 375 px (phone) and 1920 px (desktop);
  the test fails on any violation.
- **Reflow:** no horizontal page scroll at 375, 768, 1280 and 1920 px.

Pages: home, search, event detail, categories, help, login, register; my bookings,
my tickets, profile; organizer dashboard, events, bookings, finance; admin
dashboard, users, oversight.

### Findings fixed in Module 28 (first run → fixed)

| Rule                          | Where                                            | Fix                                                                                                             |
| ----------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `label-content-name-mismatch` | Logo link, account menu button, hero event tiles | Accessible names now come from visible text (+ screen-reader-only words) instead of an `aria-label` that hid it |
| `aria-prohibited-attr`        | Dashboard bar charts (`aria-label` on `<rect>`)  | Chart is one labelled image; bars are pointer-only detail; every value is in "Show as table"                    |
| `aria-valid-attr-value`       | Tabs (Radix `aria-controls` → unmounted panels)  | `aria-controls` removed from tab triggers                                                                       |
| `scrollable-region-focusable` | Horizontally scrolling tables, chart table       | Scroll containers are focusable with a visible focus ring                                                       |
| `definition-list`, `dlitem`   | Event "When/Where", profile details              | `dt`/`dd` grouped directly in one `div` per pair; icons moved into `dt`                                         |
| `link-in-text-block`          | "Sign in"/"Create account" links on auth pages   | Links are underlined, not distinguished by colour alone                                                         |

Result after fixes: **0 axe violations** on all audited pages at both widths and no
horizontal overflow at any of the four widths (run 2026-12-06, 4 tests passed).

## Manual checklist (verified in code review)

- **Keyboard:** all controls are native buttons/links or Radix primitives with
  keyboard support; dialogs and menus trap and restore focus; a "Skip to content"
  link is the first focusable element in every layout.
- **Focus visible:** global `focus-visible` outline in the design tokens; never
  removed without a replacement.
- **Forms:** every input has a `<label>` (React Hook Form + `FormField`), errors are
  linked with `aria-describedby` and announced; required fields are marked in text.
- **Status not by colour alone:** booking, payment, refund, ticket and check-in
  states render a text label (badge) and, for scan results, an icon + heading.
- **Charts:** a text summary in the caption and a data table toggle.
- **Images:** event images use the organizer-provided alt text; decorative
  artwork/initials are `aria-hidden`.
- **Motion:** animations use Motion and respect `prefers-reduced-motion`.
- **Language and titles:** `<html lang="en">`; every route sets a document title.

## Not verified

- Screen-reader passes with NVDA/JAWS/VoiceOver were not performed in this
  environment; do one before launch on the checkout, scanner and event editor.
- Colour contrast is checked by axe on rendered pages only (not every state,
  such as hover or every chart colour); the camera scanner's live video overlay
  was not audited.
