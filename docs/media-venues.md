# Event media, venues and maintenance jobs

Module 11.

## Cloudinary setup (manual)

Image uploads are **disabled until credentials are configured**; the API then
answers `503 MEDIA_UPLOADS_DISABLED` and the UI explains it. To enable:

1. Create a Cloudinary account (free tier is fine) → Dashboard → _API Keys_.
2. Set in `server/.env` (never in the client):
   ```
   CLOUDINARY_CLOUD_NAME=your-cloud-name
   CLOUDINARY_API_KEY=123456789012345
   CLOUDINARY_API_SECRET=...
   ```
3. Restart the API and the worker.

No upload preset is needed: uploads are **signed** per request.

## How uploads work

1. `POST /organizations/:org/events/:eventId/media/upload-signature { kind }`
   (`event.update`) returns a short-lived signature pinned to the folder
   `eventra/events/<eventId>/` and a random public ID. The API secret never
   leaves the server.
2. The browser uploads the file directly to Cloudinary (progress shown).
3. `PUT …/media/cover` or `POST …/media/gallery { publicId, alt? }` — the API
   checks the public ID is in this event's folder, **reads the asset back from
   Cloudinary's Admin API** and enforces the limits on the real file:
   JPG/PNG/WebP, ≤ 5 MB, cover ≥ 1000×500, gallery ≥ 600×400, ≤ 10 000 px.
   Rejected uploads are queued for deletion.
4. The event stores references and metadata (public ID, version, width,
   height, format, bytes, alt), never URLs; delivery URLs are built per request.

Other media endpoints (all `event.update`, event must be draft or published):
`DELETE …/media/cover`, `PUT …/media/gallery/order { ids }` (all ids, new order),
`DELETE …/media/gallery/:imageId`, `PATCH …/media/images/:imageId { alt }`.
The gallery holds at most 10 images (enforced atomically). Writes are
conditional on the event revision (`EVENT_CHANGED` on races).

## Asset cleanup

Replaced/removed/rejected images are written to the `media_deletions`
collection (idempotent upsert per public ID). The `media-cleanup` maintenance
task claims rows with a lease, **re-checks that no event (cover/gallery),
category, organization or user still references the asset** (duplicated events
share images), then deletes it from Cloudinary. "Not found" counts as deleted;
failures back off exponentially (max 8 attempts, then `failed`).

## Venues

`venues` collection, owned by one organization; unique name per organization
(case-insensitive). Fields: name, description, physical location (same
normalized shape as events; always `offline`), capacity, facilities
(`VENUE_FACILITIES`), contact (name, email, phone), `isActive`.

API under `/organizations/:org/venues` — read with `event.read`, manage with
`event.update`: `GET /`, `POST /`, `GET /:id`, `PATCH /:id`,
`POST /:id/status { isActive }`, `DELETE /:id` (only if no event uses it,
otherwise `VENUE_IN_USE` → deactivate).

Events either use a **custom one-time location** or reference a venue with
`location.venueId`. A referenced venue must be an active venue of the **same
organization** (`VENUE_NOT_FOUND` / `VENUE_INACTIVE`); the event stores a
snapshot of its address, so editing a venue never rewrites past events.

## Maintenance jobs

`src/jobs/maintenance.ts` defines idempotent periodic tasks (this module adds
`media-cleanup`, every 5 min; later modules add reservation, payment and refund
reconciliation). They run:

- in the **worker** process (`pnpm --filter @eventra/server dev:worker`) as
  BullMQ repeatable jobs on the `maintenance` queue (the worker connects to
  MongoDB and Redis);
- **in-process in the API** when Redis is unavailable (local development), with
  a warning in the logs.

Every task claims work with conditional updates in MongoDB, so retries,
duplicate schedules, concurrent workers or crashes never apply anything twice.

## Frontend

- Event wizard → **Media** step (after saving the draft): cover uploader with
  preview, progress, replace, remove and alt text; gallery with multi-upload,
  progress, reorder and remove.
- Event wizard → **Location** step: choose a saved venue or a custom location.
- `/organizer/:org/venues`: list, create/edit (location, capacity, facilities,
  contact), activate/deactivate, delete.
