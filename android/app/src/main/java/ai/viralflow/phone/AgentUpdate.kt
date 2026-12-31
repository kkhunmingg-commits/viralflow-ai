package ai.viralflow.phone

import android.content.Context
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.KeyFactory
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import java.util.Base64
import org.json.JSONObject

/** 31 Dec: one central fix for every phone. The posting logic (phone_agent.py) can come from our release instead of only
 *  the copy inside the APK. OFF by default; turning it on is Lucky's choice.
 *
 *  - Where: the repository's "phone-agent" release on GitHub (manifest.json, manifest.sig, phone_agent.py): no Vercel
 *    function and no Supabase egress.
 *  - Trust: manifest.sig is an ECDSA P-256 / SHA-256 signature of manifest.json's exact bytes, checked against the public
 *    key(s) below (the private key never leaves the signing workflow's secret). The manifest names the file's sha256 and
 *    size; a file that differs is never used. Each manifest carries "seq", and one not newer than the last accepted is
 *    refused, so an old signed manifest can't be replayed.
 *  - Use: staged here, switched in by vf_phone only at the start of a check round, when no job runs (see vf_phone.agent).
 *  - Rollback: a copy that fails to load, or that ends 2 jobs in a row with an unexpected error, is marked bad and the
 *    last good copy (else the bundled one) is used again. Centrally: a new manifest (higher seq) naming an older file. */
object AgentUpdate {
    /** Public keys allowed to sign (base64 X.509). Empty until the signing key is made: then nothing is ever accepted. */
    val KEYS: List<String> = emptyList()
    const val BASE = "https://github.com/kkhunmingg-commits/viralflow-ai/releases/download/phone-agent/"
    private const val EVERY_MS = 6 * 3600_000L

    private fun p(ctx: Context) = ctx.getSharedPreferences("vf", Context.MODE_PRIVATE)
    fun enabled(ctx: Context) = p(ctx).getBoolean("agentUpdates", false)
    fun setEnabled(ctx: Context, on: Boolean) = p(ctx).edit().putBoolean("agentUpdates", on).apply()
    fun dir(ctx: Context) = File(ctx.filesDir, "agent-update").apply { mkdirs() }

    /** Pure: true when sig is a valid signature of data by one of keys. */
    fun verify(data: ByteArray, sigB64: String, keys: List<String>): Boolean = keys.any { k ->
        try {
            val pub = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(Base64.getDecoder().decode(k.trim())))
            Signature.getInstance("SHA256withECDSA").run { initVerify(pub); update(data); verify(Base64.getDecoder().decode(sigB64.trim())) }
        } catch (e: Exception) { false }
    }
    fun sha256(b: ByteArray) = MessageDigest.getInstance("SHA-256").digest(b).joinToString("") { "%02x".format(it) }

    /** Pure: why a verified manifest is not taken, or null to take it. */
    fun refuse(m: JSONObject, lastSeq: Long, appCode: Int, bundledRev: Int, bad: Set<String>): String? {
        val rev = m.optInt("rev", 0); val seq = m.optLong("seq", 0)
        return when {
            seq <= lastSeq -> "seq $seq not newer than $lastSeq"
            m.optInt("minApp", 0) > appCode -> "needs app ${m.optInt("minApp")}"
            "$rev:${m.optString("sha256")}" in bad -> "rev $rev was marked bad on this phone"
            rev <= bundledRev && !m.optBoolean("pin", false) -> "rev $rev not newer than the bundled $bundledRev"
            !Regex("^[0-9a-f]{64}$").matches(m.optString("sha256")) -> "no sha256"
            else -> null
        }
    }

    private fun get(url: String, max: Int): ByteArray {
        val c = URL(url).openConnection() as HttpURLConnection
        c.connectTimeout = 20000; c.readTimeout = 60000; c.instanceFollowRedirects = true
        try {
            if (c.responseCode != 200) throw IllegalStateException("HTTP ${c.responseCode}")
            return c.inputStream.use { i -> i.readNBytesCompat(max) }
        } finally { c.disconnect() }
    }
    private fun java.io.InputStream.readNBytesCompat(max: Int): ByteArray {
        val out = java.io.ByteArrayOutputStream(); val buf = ByteArray(65536); var n: Int
        while (read(buf).also { n = it } > 0) { out.write(buf, 0, n); if (out.size() > max) throw IllegalStateException("too large") }
        return out.toByteArray()
    }

    /** At most every 6 hours, only when switched on and only between jobs (called from the check loop when no job ran).
     *  Stages a verified copy as agent-update/staged.py with staged.json; vf_phone switches it in at a round's start. */
    fun check(ctx: Context, appCode: Int, bundledRev: Int, log: (String) -> Unit) {
        if (!enabled(ctx) || KEYS.isEmpty() || android.os.Build.VERSION.SDK_INT < 26) return
        val pr = p(ctx)
        if (System.currentTimeMillis() - pr.getLong("agentChecked", 0) < EVERY_MS) return
        pr.edit().putLong("agentChecked", System.currentTimeMillis()).apply()
        try {
            val mb = get(BASE + "manifest.json", 16_384)
            val sig = String(get(BASE + "manifest.sig", 4096))
            if (!verify(mb, sig, KEYS)) { log("อัปเดตตัวโพสต์: ลายเซ็นไม่ถูกต้อง ไม่ใช้"); return }
            val m = JSONObject(String(mb))
            val bad = pr.getStringSet("agentBad", emptySet()) ?: emptySet()
            refuse(m, pr.getLong("agentSeq", 0), appCode, bundledRev, bad)?.let { return }
            val fb = get(BASE + m.optString("file", "phone_agent.py"), 8_000_000)
            if (fb.size.toLong() != m.optLong("bytes", -1) || sha256(fb) != m.optString("sha256")) { log("อัปเดตตัวโพสต์: ไฟล์ไม่ตรงกับที่เซ็นไว้ ไม่ใช้"); return }
            val d = dir(ctx)
            File(d, "staged.py.part").writeBytes(fb); File(d, "staged.py.part").renameTo(File(d, "staged.py"))
            File(d, "staged.json").writeText(String(mb))
            pr.edit().putLong("agentSeq", m.optLong("seq")).apply()
            log("อัปเดตตัวโพสต์ rev ${m.optInt("rev")} ตรวจลายเซ็นผ่าน รอใช้ในรอบเช็คถัดไป (ไม่เปลี่ยนกลางงาน)")
        } catch (e: Exception) { log("เช็คอัปเดตตัวโพสต์ไม่ได้ (${e.message?.take(80)}) ใช้ตัวเดิมต่อ") }
    }

    /** vf_phone marks a copy bad (it failed to load, or 2 jobs in a row ended with an unexpected error). */
    fun markBad(ctx: Context, key: String) {
        val pr = p(ctx); val s = (pr.getStringSet("agentBad", emptySet()) ?: emptySet()).toMutableSet(); s.add(key)
        pr.edit().putStringSet("agentBad", s).apply()
    }
}
