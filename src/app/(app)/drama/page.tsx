import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { listLibrary, type LibraryClip } from "@/features/flow-farm/service";
import { ClipLibrary } from "../post/clip-library";
import { DramaHome } from "./drama-home";
import { StudioBar, StudioHeader, StudioMessage, StudioPage } from "@/components/studio";
import "../post/post.css";
import "../post/flow-studio.css";
export const metadata = { title: "ละครซีรีส์ · Viral Flow AI" };
export const dynamic = "force-dynamic";


/** Reads outside render (the clock included). */
async function loadDramaPage(client: Awaited<ReturnType<typeof createClient>>, owner: string) {
  const [all, accounts, rejected] = await Promise.all([
    listLibrary(client, owner, undefined, ["DRAMA"]).catch(() => [] as LibraryClip[]),
    client.from("tiktok_accounts").select("id,is_mock,authorization_status,granted_scopes").eq("owner_id", owner).is("hidden_at", null),
    client.from("drama_episodes").select("flow_clip_id").eq("owner_id", owner).eq("review", "REJECTED"),
  ]);
  // Rejected takes are compared on their series card, not posted.
  const takes = new Set(((rejected.data ?? []) as Array<{ flow_clip_id: string | null }>).map(r => r.flow_clip_id).filter(Boolean));
  const library = all.filter(clip => !takes.has(clip.id));
  // Private posting needs TikTok's publish scope on the episode's channel.
  const publishable = ((accounts.data ?? []) as Array<{ id: string; is_mock: boolean | null; authorization_status: string; granted_scopes: string[] | null }>)
    .filter(a => !a.is_mock && a.authorization_status === "authorized" && (a.granted_scopes ?? []).includes("video.publish")).map(a => a.id);
  const now = Date.now();
  return { library, publishable, now };
}

/** Drama's own menu: every series and its production status, the cut episodes waiting to be posted, and new series. */
export default async function DramaPage({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const client = await createClient();
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) redirect("/login?next=/drama");
  const owner = data.user.id, { msg } = await searchParams;
  const { library, publishable, now } = await loadDramaPage(client, owner);

  return <StudioPage>
    <StudioHeader kicker="Viral Flow AI · หนัง/ละครซีรีส์" title="หนัง/ละครซีรีส์">
      AI เขียนเรื่องทั้งซีซัน ถ่ายทำและตัดต่อเองวันละตอน คุณแค่ตรวจตอนที่เสร็จ แล้วโพสต์จากคลังละคร ทำตามทีละขั้นด้านล่าง</StudioHeader>
    <StudioBar owner={owner} back="/drama" />
    <StudioMessage msg={msg} />
    <DramaHome client={client} owner={owner} libraryCount={library.length} library={<ClipLibrary library={library} now={now} studio="drama" publishable={publishable}
      eyebrow="ขั้นที่ 5 · โพสต์" title="คลังละคร" empty="ตอนที่คุณกด “ผ่าน” ในขั้นที่ 4 จะมารอโพสต์ตรงนี้" />} />
  </StudioPage>;
}
