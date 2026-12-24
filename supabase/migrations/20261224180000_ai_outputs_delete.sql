-- Allow a signed-in customer to delete their own generated files, and the owner
-- to delete generated files, when an unused design is removed.
-- Ordered artwork stays because those design files are not deleted.

drop policy if exists ai_outputs_delete on storage.objects;
create policy ai_outputs_delete on storage.objects
  for delete using (
    bucket_id = 'ai-outputs'
    and (
      public.is_owner()
      or (auth.uid())::text = (storage.foldername(name))[1]
    )
  );
