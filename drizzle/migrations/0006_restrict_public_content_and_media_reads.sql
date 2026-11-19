DROP POLICY IF EXISTS "content public" ON public.site_content;
CREATE POLICY "published site content" ON public.site_content
FOR SELECT TO anon, authenticated
USING (key IN ('hero', 'faq', 'announcement', 'affiliate'));

DROP POLICY IF EXISTS "media public read" ON storage.objects;
CREATE POLICY "media owner or admin read" ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'media'
  AND ((SELECT auth.uid()) IS NOT NULL)
  AND (owner_id = (SELECT auth.uid()::text) OR public.has_role((SELECT auth.uid()), 'admin'))
);
CREATE POLICY "published demo media read" ON storage.objects
FOR SELECT TO anon, authenticated
USING (
  bucket_id = 'media'
  AND EXISTS (
    SELECT 1 FROM public.demo_videos AS video
    WHERE video.published = true
      AND (video.video_url = storage.objects.name OR video.thumbnail_url = storage.objects.name)
  )
);