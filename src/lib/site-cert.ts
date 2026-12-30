import "server-only";
import { connect } from "node:tls";
import posting from "../../deploy/posting-host/host.json";

/**
 * 30 Dec: when the PC serves the site, one lapsed certificate would stop the website, the laptop and the phones at once.
 * Tailscale and the home door renew it by themselves about a month ahead; this says so on the first page when they did not.
 * Asked twice a day at most, only on the PC, both ways in (the name itself and the home door). No Supabase.
 */
const WARN_DAYS = 20, HOME_DOOR = "192.168.1.33";
type Kept = { at: number; text: string | null };
const store = globalThis as typeof globalThis & { __vfSiteCert?: Kept };

export function certEnds(address: string, name: string): Promise<number | null> {
  return new Promise(done => {
    // Read only, nothing is sent: a lapsed certificate must be read too, so its date is compared below.
    const socket = connect({ host: address, port: 443, servername: name, rejectUnauthorized: false }, () => {
      const ends = Date.parse(socket.getPeerCertificate().valid_to); socket.destroy(); done(Number.isFinite(ends) ? ends : null);
    });
    socket.setTimeout(4000, () => { socket.destroy(); done(null); });
    socket.on("error", () => done(null));
  });
}

export async function siteCertWarning(now = Date.now(), ends = certEnds): Promise<string | null> {
  if (process.env.VF_POSTING_ONLY === undefined) return null;
  if (store.__vfSiteCert && now - store.__vfSiteCert.at < 12 * 3600_000) return store.__vfSiteCert.text;
  const name = new URL(posting.postHost).hostname, found = (await Promise.all([ends(name, name), ends(HOME_DOOR, name)])).filter(e => e !== null);
  const days = found.length ? Math.floor((Math.min(...found) - now) / 86_400_000) : null;
  const text = days === null || days >= WARN_DAYS ? null : days < 0 ? "⚠️ ใบรับรองของเว็บหมดอายุแล้ว โน้ตบุ๊กและมือถือจะเข้าไม่ได้ แจ้ง Claude ให้ต่ออายุ"
    : `⚠️ ใบรับรองของเว็บจะหมดอายุใน ${days} วัน และยังไม่ต่ออายุเอง แจ้ง Claude ให้ตรวจ`;
  store.__vfSiteCert = { at: now, text };
  return text;
}
