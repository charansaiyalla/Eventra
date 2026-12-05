# Eventra frontend

React 19 + TypeScript (strict) + Vite 8, in `client/`.

## Stack and responsibilities

| Concern        | Tool                                     | Rule                                                                                           |
| -------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Server state   | TanStack Query                           | Everything fetched from the API lives in the query cache.                                      |
| Client state   | Zustand (`src/stores`)                   | Only genuine UI/session state (sidebar preference, auth session in memory). Never server data. |
| HTTP           | Axios (`src/lib/api`)                    | One configured instance; never call `fetch`/`axios` directly.                                  |
| Forms          | React Hook Form + Zod                    | Schemas validate on the client; the API validates again.                                       |
| Primitives     | Radix UI (`radix-ui`), shadcn/ui pattern | Accessible behaviour (focus, keyboard, ARIA) comes from Radix; styling is ours.                |
| Styling        | Tailwind CSS 4 + design tokens           | Tokens in `src/styles/index.css`; `cn()` merges classes.                                       |
| Icons / toasts | Lucide, Sonner                           |                                                                                                |
| Motion         | `motion`                                 | Short, purposeful transitions; respects reduced motion.                                        |

## Folder structure

```
client/src/
├── app/            App.tsx, providers.tsx, router.tsx, routes.tsx (route groups), query-client.ts
├── components/
│   ├── ui/         Reusable, business-agnostic primitives (button, dialog, form-field, ...)
│   ├── common/     Shared app pieces (Logo, Breadcrumbs, PageContainer/PageHeader)
│   └── feedback/   Error boundaries, PageLoader, EmptyState, ErrorState, InlineAlert
├── layouts/        PublicLayout, AuthLayout, AppShell + Customer/Organizer/Admin layouts
├── features/<x>/   Feature pages, feature components and their API hooks (api.ts)
├── hooks/          Cross-feature hooks (route metadata, ...)
├── lib/            api/ (client, errors), env.ts, utils.ts
├── stores/         Zustand stores
├── styles/         index.css (tokens, base styles)
├── types/          Shared frontend types
└── test/           Test setup and render helpers
```

Import alias: `@/…` → `client/src/…` (tsconfig `paths` + Vite `resolve.alias`).
Feature code stays inside its feature folder; only genuinely reusable pieces move to
`components/`.

## Design system

Tokens are defined once in `src/styles/index.css` (`@theme`) and exposed both as CSS
variables and Tailwind utilities.

| Token                                      | Value                  | Use                                                             |
| ------------------------------------------ | ---------------------- | --------------------------------------------------------------- |
| `obsidian` / `background`                  | `#090909`              | Page background                                                 |
| `charcoal` / `surface`                     | `#171717`              | Cards, sidebars                                                 |
| `elevated` / `surface-raised`              | `#252525`              | Inputs, menus, popovers, hover                                  |
| `accent`                                   | `#F05232`              | **One** primary action per view, active nav icon, key highlight |
| `foreground`                               | `#F5F2ED`              | Primary text                                                    |
| `muted`                                    | `#929292`              | Secondary text, labels                                          |
| `border`, `border-strong`, `input`         | translucent foreground | Hairline separation instead of shadows                          |
| `success`, `warning`, `danger` (+ `-soft`) |                        | Status only                                                     |

- **Typography:** Space Grotesk (`font-heading`) for headings, Inter (`font-sans`) for text.
  Scale: `text-display`, `text-h1`, `text-h2`, `text-h3` (fluid, tight tracking) and the
  `eyebrow` utility for small uppercase labels.
- **Spacing:** Tailwind's 4 px scale: 4–12 inside controls, 16–24 between related elements,
  48–96 between sections. `container-page` gives the page width and gutters.
- **Radius:** `rounded-control` (10 px, buttons/inputs), `rounded-card` (16 px),
  `rounded-panel` (24 px, dialogs/hero panels).
- **Elevation:** surfaces step from `background` → `surface` → `surface-raised`;
  `shadow-card` and `shadow-overlay` are subtle and reserved for raised layers.
- **Breakpoints:** `sm` 640, `md` 768, `lg` 1024 (sidebar appears), `xl` 1280, `2xl` 1536.
- **States:** one `:focus-visible` ring (accent at 70 %); disabled = 45 % opacity +
  `not-allowed`; loading = `Button loading`, `Spinner`, `Skeleton`, `PageLoader`.
- **Motion:** 120–250 ms ease-out-expo; `prefers-reduced-motion` disables CSS animation
  and `MotionConfig reducedMotion="user"` disables Motion transforms.

The accent is deliberately scarce: secondary actions use `secondary`/`outline`/`ghost`
buttons, and status uses semantic colours.

A live catalogue of tokens and components is available in development at
`/design-system` (not routed in production builds).

## Components (`components/ui`)

Button (variants `primary | secondary | outline | ghost | destructive | link`, sizes
`sm | md | lg | icon | icon-sm`, `loading`, `asChild`), Input, Textarea, Label, Select,
Checkbox, RadioGroup, Switch, Dialog, AlertDialog, DropdownMenu, Popover, Tooltip, Tabs,
Avatar (initials fallback), Badge, Card, Separator, Skeleton, Spinner, Table (horizontal
scroll on small screens), Pagination, FormField, Toaster.

`FormField` wires a label, help text and error to its single child control (`id`,
`aria-describedby`, `aria-invalid`, `aria-required`); use it for every form input:

```tsx
<FormField label="Email" error={errors.email?.message} required>
  <Input type="email" autoComplete="email" {...register('email')} />
</FormField>
```

## Layouts and routing

| Group       | Path                     | Layout                                                 | Notes |
| ----------- | ------------------------ | ------------------------------------------------------ | ----- |
| Public      | `/`                      | `PublicLayout` (sticky header, footer with API status) |       |
| Auth        | `/login`, `/register`, … | `AuthLayout` (editorial panel + form column)           |       |
| Customer    | `/account/*`             | `CustomerLayout` (AppShell)                            |       |
| Organizer   | `/organizer/*`           | `OrganizerLayout` (AppShell)                           |       |
| Super Admin | `/admin/*`               | `AdminLayout` (AppShell)                               |       |

- `AppShell`: collapsible desktop sidebar (preference persisted in `localStorage`, nothing
  sensitive), mobile slide-in navigation sheet (Radix Dialog: focus trap, Escape), sticky top
  bar, page fade transition.
- Pages and the auth/app layouts are **lazy-loaded** (`route.lazy`), so each is its own
  chunk; React, React Router and data libraries are split into long-cached vendor chunks.
- Route metadata via `handle: { title, breadcrumb }` drives `document.title`
  (`useDocumentTitle`) and `Breadcrumbs`.
- Errors: `RouteErrorBoundary` per route tree (404 → Not Found page), `ErrorBoundary` around
  the whole app.
- Route guards are a UX convenience only. **The API authorizes every request.**

## API integration (`lib/api`)

- `apiClient`: base URL from `VITE_API_BASE_URL`, 15 s timeout, `withCredentials: true` (for
  the HTTP-only refresh cookie) and the `X-Requested-With: XMLHttpRequest` header (CSRF
  defence; see docs/authentication.md).
- `api.get/post/put/patch/delete<T>()` unwrap the `{ success, data }` envelope;
  `requestEnvelope<T>()` keeps `meta` (pagination). Pass TanStack Query's `signal` to cancel.
- Every failure becomes an `ApiError` (`status`, `code`, `message`, `details`, `requestId`,
  `isCanceled`, `isNetworkError`, `isClientError`); `getErrorMessage(error)` gives a
  user-safe message.
- Access token: kept **only in memory**. `registerAuthBridge()` lets the auth store supply it;
  the request interceptor adds `Authorization: Bearer …`.
- On `401 ACCESS_TOKEN_EXPIRED | UNAUTHENTICATED` the client refreshes **once** for all
  concurrent requests (single-flight), retries them with the new token, or ends the session.
- Query defaults: 30 s `staleTime`; retries only network/5xx errors, at most twice.

## Testing

```bash
pnpm --filter @eventra/client test        # Vitest + jsdom + Testing Library
```

Covers routing (lazy pages, 404, error boundary, titles), component behaviour (button
states, form field ARIA, dialog focus management, tabs keyboard, pagination), layouts
(active nav, mobile sheet, sidebar collapse) and the API client (error normalization,
cancellation, auth header, single-flight refresh).
