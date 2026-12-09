import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { FlowStudio, type StudioAccount } from "./flow-studio";
import Link from "next/link";
import { StudioHeader, StudioMessage, StudioPage, StudioSteps, StudioBar } from "@/components/studio";
import "./post.css";
export const metadata = { title: "สร้างคลิปโปรโมท · Viral Flow AI" };
export const dynamic = "force-dynamic";

/** Free Google Flow clips of the channel's AI girl. 9 Dec (Lucky: remove what is not used): the paid backup path is gone. */
export default async function ManualPostPage({ searchParams }: { searchParams: Promise<{ account?: string; msg?: string; studio?: string }> }) {
  const client = await createClient();
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) redirect("/login?next=/post");
  const { account, msg, studio } = await searchParams;
  // Drama has its own menu now; old links land there.
  if (studio === "drama") redirect(`/drama${msg ? `?msg=${encodeURIComponent(msg.slice(0, 300))}` : ""}`);
  const accountsResult = await client.from("tiktok_accounts").select("id,display_name,username,daily_post_target,effective_mode,is_mock")
    .eq("owner_id", data.user.id).is("hidden_at", null).order("created_at", { ascending: true });
  // Mock/test accounts exist only for local development; never offer them in production.
  const accounts = ((accountsResult.data ?? []) as Array<StudioAccount & { username: string | null; is_mock: boolean | null }>)
    .filter(a => process.env.NODE_ENV !== "production" || !a.is_mock);
  const accountId = z.uuid().safeParse(account).success && accounts.some(a => a.id === account) ? account : accounts[0]?.id;
  const selected = accounts.find(a => a.id === accountId);
  return <StudioPage>
    <StudioHeader kicker="Viral Flow AI · Google Flow · ฟรี ไม่เสียเงินต่อคลิป" title="คลิปสาว AI ปั้นช่อง">
      ทุกคลิปเป็นน้องคนเดิม คอนเทนต์ใหม่ไม่ซ้ำแนว ใช้เครดิตฟรีของบัญชี Google ที่ผูกไว้ ระบบสร้างเบื้องหลังในคอมของคุณ แล้วเก็บไว้ในคลังรอโพสต์</StudioHeader>
    <StudioBar owner={data.user.id} back="/post" />
    <StudioSteps steps={[
      { href: "#google", title: "ผูกบัญชี Google", hint: "ทำครั้งเดียว ใช้ร่วมทุกหน้า" },
      { href: "#girl", title: "เลือกหน้าน้อง", hint: "คนเดิมทุกคลิป" },
      { href: "#make", title: "กดสร้างคลิป", hint: "ระบบทำเบื้องหลัง" },
      { href: "#library", title: "โพสต์จากคลัง", hint: "ลบไฟล์ให้เองเมื่อโพสต์" },
    ]} />
    <StudioMessage msg={msg} />

    {accounts.length === 0 ? <section className="manual-panel"><div className="manual-empty"><h3>ยังไม่มีบัญชี TikTok</h3><p>เชื่อมบัญชี TikTok ก่อน แล้วกลับมาผูกบัญชี Google เพื่อสร้างคลิปฟรี</p>
      <Link className="manual-primary" href="/accounts">เชื่อม TikTok →</Link></div></section> : <>
      {accounts.length > 1 && <form method="get" className="flow-account-picker"><label className="manual-filter">สร้างคลิปให้บัญชี TikTok<select name="account" defaultValue={accountId}>
        {accounts.map(a => <option key={a.id} value={a.id}>{a.display_name}{a.effective_mode === "AFFILIATE" ? " · ขายของ" : " · ปั้นช่อง"}</option>)}</select></label>
        <button className="manual-secondary" type="submit">เปลี่ยนบัญชี</button></form>}
      {selected && <FlowStudio client={client} owner={data.user.id} account={selected} />}
    </>}

  </StudioPage>;
}
