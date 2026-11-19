// Synthetic access fixtures in a dedicated disposable PostgreSQL database only.
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { beforeAll, afterAll, describe, expect, it } from "vitest";

const enabled = process.env.SELECTED_ACCESS_TEST_DB === "local";
const db = postgres({ host: "/tmp/selected-access-pg", port: 55440, username: "accesscheck", database: "postgres" });
const owner = "10000000-0000-4000-8000-000000000001";
const other = "10000000-0000-4000-8000-000000000002";
const admin = "10000000-0000-4000-8000-000000000003";

describe.skipIf(!enabled)("Selected content and media access policies", () => {
  beforeAll(async () => {
    await db.unsafe(`CREATE ROLE anon; CREATE ROLE authenticated;
      CREATE SCHEMA auth; CREATE SCHEMA storage;
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
      CREATE FUNCTION public.has_role(uuid,text) RETURNS boolean LANGUAGE sql AS $$ SELECT $1 = '${admin}'::uuid AND $2 = 'admin' $$;
      CREATE TABLE public.site_content(key text PRIMARY KEY,value jsonb);
      CREATE TABLE public.demo_videos(video_url text,thumbnail_url text,published boolean);
      CREATE TABLE storage.objects(bucket_id text,name text,owner_id text);
      GRANT USAGE ON SCHEMA public,auth,storage TO anon,authenticated;
      GRANT SELECT ON public.site_content,public.demo_videos,storage.objects TO anon,authenticated;
      GRANT INSERT ON public.site_content TO authenticated;
      ALTER TABLE public.site_content ENABLE ROW LEVEL SECURITY;
      ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.demo_videos ENABLE ROW LEVEL SECURITY;
      CREATE POLICY "content public" ON public.site_content FOR SELECT USING (true);
      CREATE POLICY "admins manage content" ON public.site_content FOR ALL TO authenticated USING(public.has_role(auth.uid(),'admin')) WITH CHECK(public.has_role(auth.uid(),'admin'));
      CREATE POLICY "media public read" ON storage.objects FOR SELECT USING(bucket_id='media');
      CREATE POLICY "published videos public" ON public.demo_videos FOR SELECT USING(published OR public.has_role(auth.uid(),'admin'));
      INSERT INTO public.site_content VALUES ('hero','{}'),('faq','[]'),('announcement','{}'),('affiliate','{}'),('private-note','{}');
      INSERT INTO public.demo_videos VALUES ('videos/public.mp4','thumbnails/public.jpg',true),('videos/draft.mp4',NULL,false);
      INSERT INTO storage.objects VALUES
        ('media','videos/public.mp4','${owner}'),('media','thumbnails/public.jpg','${owner}'),
        ('media','videos/draft.mp4','${owner}'),('media','private.txt','${owner}'),
        ('media','unowned.txt',NULL),('lifetime-apks','instagram.apk','${owner}');`);
    await db.unsafe(readFileSync("drizzle/migrations/0006_restrict_public_content_and_media_reads.sql", "utf8"));
  });
  afterAll(async () => { await db.end(); });
  const read = (role: "anon" | "authenticated", uid: string, query: string) => db.begin(async tx => {
    await tx`SELECT set_config('test.uid',${uid},true)`;
    await tx.unsafe(`SET LOCAL ROLE ${role}`);
    return tx.unsafe(query);
  });
  it.each([['anon', ''], ['authenticated', other]] as const)("%s sees only approved public content", async (role, uid) => {
    expect((await read(role,uid,'SELECT key FROM public.site_content ORDER BY key')).map(r=>r.key)).toEqual(['affiliate','announcement','faq','hero']);
  });
  it("administrators retain private content access", async () => {
    expect(await read('authenticated',admin,"SELECT key FROM public.site_content WHERE key='private-note'")).toHaveLength(1);
  });
  it("ordinary users cannot create public content", async () => {
    await expect(read('authenticated',other,"INSERT INTO public.site_content VALUES ('injected','{}')")).rejects.toThrow(/row-level security/);
  });
  it.each([['anon', ''], ['authenticated', other]] as const)("%s sees published demo assets, not drafts or private files", async (role,uid) => {
    expect((await read(role,uid,'SELECT name FROM storage.objects ORDER BY name')).map(r=>r.name)).toEqual(['thumbnails/public.jpg','videos/public.mp4']);
  });
  it("uploaders can preview their private media but not unowned files or APKs", async () => {
    expect((await read('authenticated',owner,'SELECT name FROM storage.objects ORDER BY name')).map(r=>r.name)).toEqual(['private.txt','thumbnails/public.jpg','videos/draft.mp4','videos/public.mp4']);
  });
  it("administrators can preview all media without extending APK access", async () => {
    expect(await read('authenticated',admin,'SELECT name FROM storage.objects')).toHaveLength(5);
  });
  it("unpublishing removes visitor access immediately", async () => {
    await db`UPDATE public.demo_videos SET published=false WHERE video_url='videos/public.mp4'`;
    expect(await read('anon','','SELECT name FROM storage.objects')).toHaveLength(0);
  });
});