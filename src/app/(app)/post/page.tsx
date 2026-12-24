import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { FlowStudio, type StudioAccount } from "./flow-studio";
import Link from "next/link";
import { StudioHeader, StudioMessage, StudioPage, StudioSteps, StudioBar } from "@/components/studio";
import { PresenterBuilder } from "../girl/presenter-builder";
import "./post.css";
export const metadata = { title: "สร้างพรีเซนเตอร์ · คลิปสาว AI · Viral Flow AI" };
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
    <StudioHeader kicker="Viral Flow AI · Meta AI / Google Flow · ฟรี ไม่เสียเงินต่อคลิป" title="สร้างพรีเซนเตอร์ AI">
      เลือกประเภท สีผม สีผิว อายุ แล้วกดสร้าง ระบบเจน prompt ส่งไปทำคลิปตัวอย่างด้วยตัวสร้างคลิปที่เลือกไว้ ตรวจว่าผ่านไหม ผ่านแล้วเลือกบัญชีที่จะใช้ คลิปสินค้าของบัญชีนั้นจะเป็นคนนี้อัตโนมัติ</StudioHeader>
    <StudioBar owner={data.user.id} back="/post" />
    <StudioSteps steps={[
      { href: "#presenter", title: "เลือกลุค", hint: "ประเภท สีผม สีผิว อายุ" },
      { href: "#presenters", title: "คลิปตัวอย่าง", hint: "ระบบทำและตรวจให้" },
      { href: "#presenters", title: "ยืนยัน + เลือกบัญชี", hint: "ส่งคนนี้เข้าบัญชี" },
      { href: "#presenter-use", title: "ทำคลิปสินค้าออโต้", hint: "คนเดิมทุกคลิป" },
    ]} />
    <StudioMessage msg={msg} />
    <PresenterBuilder owner={data.user.id} current={accountId ?? null}
      accounts={accounts.map(a => ({ id: a.id, label: a.username ? `@${a.username}` : a.display_name }))} />

    {accounts.length === 0 ? <section className="manual-panel"><div className="manual-empty"><h3>ยังไม่มีบัญชี TikTok</h3><p>เชื่อมบัญชี TikTok ก่อน แล้วกลับมาผูกบัญชี Google เพื่อสร้างคลิปฟรี</p>
      <Link className="manual-primary" href="/accounts">เชื่อม TikTok →</Link></div></section> : <>
      {accounts.length > 1 && <form method="get" className="flow-account-picker"><label className="manual-filter">สร้างคลิปให้บัญชี TikTok<select name="account" defaultValue={accountId}>
        {accounts.map(a => <option key={a.id} value={a.id}>{a.display_name}{a.effective_mode === "AFFILIATE" ? " · ขายของ" : " · ปั้นช่อง"}</option>)}</select></label>
        <button className="manual-secondary" type="submit">เปลี่ยนบัญชี</button></form>}
      {selected && <FlowStudio client={client} owner={data.user.id} account={selected} />}
    </>}

  </StudioPage>;
}
