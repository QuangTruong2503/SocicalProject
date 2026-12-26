-- Expand watermark_stores.output_size to support recommended 1200px JPG/WebP presets.
-- Safe to re-run.
begin;

alter table public.watermark_stores
  drop constraint if exists watermark_stores_output_size_check;

alter table public.watermark_stores
  add constraint watermark_stores_output_size_check
  check (output_size in ('800x600', '1200-jpg', '1200-webp', 'original'));

notify pgrst, 'reload schema';
commit;
