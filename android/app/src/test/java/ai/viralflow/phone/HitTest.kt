package ai.viralflow.phone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HitTest {
    private class N(override val label: String, override val l: Int, override val t: Int, override val r: Int, override val b: Int,
                    override val clickable: Boolean = false, override val order: Int = 0, val kids: List<N> = emptyList(),
                    override val visible: Boolean = true, override val pkg: String = "com.facebook.katana", override val cls: String = "") : HitNode {
        override fun kids(): List<HitNode> = kids
    }

    private fun every(root: N, x: Int, y: Int): List<HitNode> {
        val out = ArrayList<HitNode>(); fun w(n: N) { if (n.has(x, y)) out.add(n); n.kids.forEach(::w) }; w(root); return out
    }

    private fun judge(root: N, x: Int, y: Int) = Hit.judge(listOf(root), every(root, x, y), x, y, "com.facebook.katana")

    // A feed whose post has a แชร์ button lying behind the bottom bar's profile tab.
    private fun screen(top: N) = N("", 0, 0, 1080, 2340, kids = listOf(
        N("", 0, 0, 1080, 2340, order = 1, kids = listOf(N("แชร์", 800, 2150, 1080, 2300, clickable = true))),
        N("", 0, 2140, 1080, 2340, order = 2, kids = listOf(top)),
    ))

    @Test fun tabOverAShareButtonPasses() {
        Guard.practice = false
        val v = judge(screen(N("โปรไฟล์", 864, 2140, 1080, 2340, clickable = true)), 970, 2240)
        assertNull(v.refused); assertTrue(v.certain)
    }

    @Test fun shareOrBuyOnTopIsRefused() {
        Guard.practice = false
        listOf("แชร์", "ซื้อเลย", "Share", "Buy now").forEach {
            assertNotNull(it, judge(screen(N(it, 864, 2140, 1080, 2340, clickable = true)), 970, 2240).refused)
        }
        Guard.practice = true
        listOf("แชร์", "ซื้อเลย").forEach {
            assertNotNull(it, judge(screen(N(it, 864, 2140, 1080, 2340, clickable = true)), 970, 2240).refused)
        }
        Guard.practice = false
    }

    @Test fun wordlessIconInsideAShareButtonIsRefused() {
        Guard.practice = false
        listOf("แชร์", "ซื้อเลย").forEach {
            val button = N(it, 864, 2140, 1080, 2340, clickable = true, kids = listOf(N("", 940, 2200, 1000, 2280)))
            assertNotNull(it, judge(screen(button), 970, 2240).refused)
        }
    }

    @Test fun buyWordInsideTheTappedButtonIsRefused() {
        Guard.practice = false
        val button = N("", 864, 2140, 1080, 2340, clickable = true, kids = listOf(N("ซื้อเลย ฿199", 870, 2290, 1070, 2330)))
        assertNotNull(judge(screen(button), 970, 2200).refused)
    }

    @Test fun nothingClickableFallsBackToEveryNode() {
        Guard.practice = false
        val v = judge(screen(N("", 864, 2140, 1080, 2340)), 970, 2240)  // the tab isn't clickable: unknown receiver
        assertNotNull(v.refused); assertEquals(false, v.certain)
    }

    @Test fun laterSiblingIsOnTopWhenOrderTies() {
        Guard.practice = false
        val root = N("", 0, 0, 1080, 2340, kids = listOf(
            N("แชร์", 800, 2150, 1080, 2300, clickable = true),
            N("โปรไฟล์", 864, 2140, 1080, 2340, clickable = true),
        ))
        assertNull(judge(root, 970, 2240).refused)
        val flipped = N("", 0, 0, 1080, 2340, kids = listOf(
            N("โปรไฟล์", 864, 2140, 1080, 2340, clickable = true),
            N("แชร์", 800, 2150, 1080, 2300, clickable = true),
        ))
        assertNotNull(judge(flipped, 970, 2240).refused)
    }

    // 30 Dec (IG "คลิป Reels ใหม่"): while the page settles a share row lies where the caption box will be.
    @Test fun settlingPageRefusedThenAllowed() {
        Guard.practice = true
        val settling = N("", 0, 0, 1080, 2340, kids = listOf(N("แชร์เพิ่มบน Facebook", 48, 1195, 1032, 1339, clickable = true, pkg = "com.instagram.android")),
            pkg = "com.instagram.android")
        val settled = N("", 0, 0, 1080, 2340, pkg = "com.instagram.android", kids = listOf(
            N("แชร์เพิ่มบน Facebook", 48, 1700, 1032, 1840, clickable = true, pkg = "com.instagram.android"),
            N("", 48, 1195, 1032, 1339, clickable = true, pkg = "com.instagram.android"),  // the caption box
        ))
        val first = Hit.judge(listOf(settling), Hit.allAt(listOf(settling), 540, 1267), 540, 1267, "com.instagram.android")
        assertNotNull(first.refused); assertTrue(first.refused!!.contains("REFUSED_AT bounds=[48,1195][1032,1339]"))
        assertNull(Hit.judge(listOf(settled), Hit.allAt(listOf(settled), 540, 1267), 540, 1267, "com.instagram.android").refused)
        Guard.practice = false
    }

    @Test fun hiddenOrScrolledOutRowsAreLeftOut() {
        Guard.practice = false
        // A list (not clickable) whose share row is hidden; nothing clickable holds the point: the old rule runs.
        val root = N("", 0, 0, 1080, 2340, kids = listOf(N("", 0, 1000, 1080, 1500, kids = listOf(
            N("แชร์", 0, 1100, 1080, 1300, visible = false),
        ))))
        assertNull(Hit.judge(listOf(root), Hit.allAt(listOf(root), 540, 1200), 540, 1200, "com.facebook.katana").refused)
        // A row outside its list's box never holds a point inside the list.
        val list = N("", 0, 0, 1080, 2340, kids = listOf(N("", 0, 1000, 1080, 1500, kids = listOf(
            N("แชร์", 0, 1600, 1080, 1800),
        ))))
        assertNull(Hit.judge(listOf(list), Hit.allAt(listOf(list), 540, 1700), 540, 1700, "com.facebook.katana").refused)
        // Still refused when it is really there.
        val real = N("", 0, 0, 1080, 2340, kids = listOf(N("แชร์", 0, 1100, 1080, 1300)))
        assertNotNull(Hit.judge(listOf(real), Hit.allAt(listOf(real), 540, 1200), 540, 1200, "com.facebook.katana").refused)
    }

    // 30 Dec (IG ig-crash2): content_view (clickable wrapper) > ComposeView (not visible) > View > LinearLayout > the
    // caption EditText at the point; the location explanation 540 px below.
    @Test fun captionBoxUnderAWrapperIsTheReceiver() {
        Guard.practice = true; Guard.platform = "instagram"
        val ig = "com.instagram.android"
        val page = N("", 0, 0, 1080, 2340, pkg = ig, kids = listOf(
            N("", 0, 264, 1080, 1973, clickable = true, pkg = ig, cls = "android.widget.LinearLayout", kids = listOf(
                N("", 0, 264, 1080, 1973, visible = false, pkg = ig, cls = "androidx.compose.ui.platform.ComposeView", kids = listOf(
                    N("", 0, 264, 1080, 1973, pkg = ig, cls = "android.view.View", kids = listOf(
                        N("", 0, 1150, 1080, 1400, pkg = ig, cls = "android.widget.LinearLayout", kids = listOf(
                            N("", 48, 1195, 1032, 1339, clickable = true, pkg = ig, cls = "android.widget.EditText"))),
                        N("คนที่คุณแชร์เนื้อหานี้ด้วยจะมองเห็นตำแหน่งที่ตั้งที่คุณเพิ่ม", 48, 1811, 1032, 1908, pkg = ig, cls = "android.widget.TextView"),
                    ))))))))
        assertNull(Hit.judge(listOf(page), Hit.allAt(listOf(page), 540, 1267), 540, 1267, ig).refused)
        Guard.practice = false; Guard.platform = ""
    }

    @Test fun bigWrapperStillRefusesAShareButtonAtThePoint() {
        Guard.practice = true
        val page = N("", 0, 0, 1080, 2340, kids = listOf(
            N("", 0, 264, 1080, 1973, clickable = true, cls = "android.widget.LinearLayout", kids = listOf(
                N("แชร์เพิ่มบน Facebook", 48, 1195, 1032, 1339)))))
        assertNotNull(Hit.judge(listOf(page), Hit.allAt(listOf(page), 540, 1267), 540, 1267, "com.facebook.katana").refused)
        Guard.practice = false
    }

    @Test fun realButtonIsJudgedWithEverythingInside() {
        Guard.practice = false
        val button = N("", 864, 2140, 1080, 2340, clickable = true, cls = "android.widget.Button", kids = listOf(N("ซื้อเลย", 870, 2290, 1070, 2330)))
        assertNotNull(judge(screen(button), 970, 2160).refused)
    }

    @Test fun explanationsAreNotShareButtonsButBuyingStaysStrict() {
        Guard.practice = false
        assertFalse(Guard.forbidden("คนที่คุณแชร์เนื้อหานี้ด้วยจะมองเห็นตำแหน่งที่ตั้งที่คุณเพิ่ม"))
        listOf("แชร์", "แชร์เลย", "แชร์เพิ่มบน Facebook", "Share to Facebook", "click video share icon", "ปุ่มแชร์ของโพสต์นี้ที่อยู่ด้านล่างสุดของหน้า",
            "สินค้านี้ขายดีมาก กดซื้อเลยตอนนี้ราคาพิเศษสำหรับคุณ", "ข้อความยาวที่บอกให้ชำระเงินภายในวันนี้เท่านั้นนะ").forEach { assertTrue(it, Guard.forbidden(it)) }
    }

    // 30 Dec (TikTok look ae0fc9f7): the profile's videos tab is a small ImageView labelled "โพสต์".
    private val tt = "com.zhiliaoapp.musically"
    // The real chain from job 0f9b6253.
    private fun profile(editBox: Boolean = false, siblings: Boolean = true, videosLabel: Boolean = true): N {
        val icon = N("โพสต์", 91, 918, 157, 984, pkg = tt, cls = "android.widget.ImageView")
        val tab = N("", 48, 891, 212, 1011, clickable = true, pkg = tt, cls = "android.widget.LinearLayout", kids = listOf(
            N(if (videosLabel) "วิดีโอ" else "", 48, 891, 212, 1011, clickable = true, pkg = tt, cls = "android.widget.RelativeLayout", kids = listOf(
                N("", 48, 891, 212, 1011, pkg = tt, cls = "android.widget.LinearLayout", kids = listOf(
                    N("", 48, 891, 157, 1011, pkg = tt, cls = "android.widget.FrameLayout", kids = listOf(icon))))))))
        val others = if (siblings) (1..5).map { i -> N("", 48 + 164 * i, 891, 212 + 164 * i, 1011, clickable = true, pkg = tt, cls = "android.widget.LinearLayout") } else emptyList()
        return N("", 0, 0, 1080, 2340, pkg = tt, kids = listOf(
            N("", 48, 891, 1032, 1011, pkg = tt, cls = "android.widget.LinearLayout", kids = listOf(tab) + others),
        ) + (if (editBox) listOf(N("", 0, 1200, 1080, 1400, pkg = tt, cls = "android.widget.EditText")) else emptyList()))
    }

    private fun tap(root: N, x: Int, y: Int) = Hit.judge(listOf(root), Hit.allAt(listOf(root), x, y), x, y, tt).refused

    @Test fun tiktokProfileVideosTab() {
        Guard.practice = true; Guard.platform = "tiktok"
        Guard.deleting = "look"
        assertNull(tap(profile(), 124, 951))                          // look / menu job: the grid tab
        assertNotNull(tap(profile(editBox = true), 124, 951))         // an edit box on the page: refused
        assertNotNull(tap(profile(siblings = false), 124, 951))       // no tab row read: refused
        assertNotNull(tap(profile(videosLabel = false), 124, 951))    // no "วิดีโอ" tab parent: refused
        Guard.deleting = ""
        assertNotNull(tap(profile(), 124, 951))                       // practice post job: refused as before
        Guard.practice = false; Guard.platform = ""
    }

    @Test fun tiktokPostButtonStaysRefusedInEveryMode() {
        // The composer: caption box and the big red โพสต์ button.
        val composer = N("", 0, 0, 1080, 2340, pkg = tt, kids = listOf(
            N("", 48, 300, 1032, 700, clickable = true, pkg = tt, cls = "android.widget.EditText"),
            N("", 0, 2100, 1080, 2300, pkg = tt, cls = "android.widget.LinearLayout", kids = listOf(
                N("แบบร่าง", 40, 2140, 520, 2260, clickable = true, pkg = tt, cls = "android.widget.Button"),
                N("โพสต์", 560, 2140, 1040, 2260, clickable = true, pkg = tt, cls = "android.widget.Button"),
            ))))
        listOf("", "look", "real").forEach { mode ->
            listOf(true, false).forEach { p ->
                Guard.practice = p; Guard.platform = "tiktok"; Guard.deleting = mode
                assertNotNull("mode=$mode practice=$p", tap(composer, 800, 2200))
            }
        }
        // A small โพสต์ icon with tabs beside it, but a composer open on the page: refused.
        Guard.practice = true; Guard.deleting = "look"
        assertNotNull(tap(profile(editBox = true), 124, 951))
        Guard.practice = false; Guard.platform = ""; Guard.deleting = ""
    }

    // 30 Dec (job 32b4e863): the profile page (x33) and, drawn after it, a full-screen holder (ck0) whose only child is
    // an empty FrameLayout. The hit path goes into the empty holder and finds nothing clickable: the old rule decides.
    private fun profileWithHolder(editBox: Boolean = false, videosLabel: Boolean = true): N {
        val page = profile(editBox = editBox, videosLabel = videosLabel)
        val x33 = N("", 0, 0, 1080, 2208, pkg = tt, cls = "android.widget.FrameLayout", kids = page.kids)
        val ck0 = N("", 0, 0, 1080, 2208, pkg = tt, cls = "android.widget.LinearLayout", kids = listOf(
            N("", 0, 0, 1080, 2208, pkg = tt, cls = "android.widget.FrameLayout")))
        return N("", 0, 0, 1080, 2340, pkg = tt, kids = listOf(x33, ck0))
    }

    @Test fun tiktokVideosTabUnderAnEmptyHolder() {
        Guard.practice = true; Guard.platform = "tiktok"
        Guard.deleting = "look"
        val v = Hit.judge(listOf(profileWithHolder()), Hit.allAt(listOf(profileWithHolder()), 130, 951), 130, 951, tt)
        assertNull("refused: ${v.refused}", v.refused); assertEquals(false, v.certain)
        val bad = tap(profileWithHolder(videosLabel = false), 130, 951)
        assertNotNull(bad); assertTrue(bad!!, bad.contains("verdict=old") && bad.contains("tab: no วิดีโอ parent"))
        assertNotNull(tap(profileWithHolder(editBox = true), 130, 951))
        Guard.deleting = ""
        assertNotNull(tap(profileWithHolder(), 130, 951))
        Guard.practice = false; Guard.platform = ""
    }
}
