# Thesis analysis images

1. In the existing Lovable project's SQL editor, run `supabase/migrations/20261005024524_thesis_image_attachments.sql` once. It adds the attachment column, private Storage bucket, and permissions without changing existing thesis content. No new secrets or Edge Functions are needed.
2. Merge the image-upload PR and let Lovable sync the application.
3. Publish a thesis with an image while signed in. Check its gallery while signed out, then verify a publication without images still works. Selecting an eleventh image must show an error without replacing the existing selection.

JPG, PNG and WebP inputs are re-encoded as PNG in the browser to strip metadata and preserve chart detail. Original and prepared files must each fit within 5 MB; images must be at most 8192 pixels per dimension and 16,777,216 pixels in total. The server checks uploaded PNG headers, ownership and size. The database enforces a maximum of ten distinct attachments belonging to the author and publication.

Draft files are private. Published images use expiring signed URLs issued through the anonymous client's published-thesis read permissions. Files and attachment lists cannot be overwritten or deleted by ordinary users, preserving the original evidence. Failed publication attempts retain private uploads for retry; abandoned uploads require a future administrative cleanup process that excludes every referenced attachment. Other Storage buckets retain their existing permissions.

The connected administrative Supabase tool targets a different project. Do not apply this migration there. Apply it only to the existing Lovable project, `zeppwpskrwjknwoevgsc`.
