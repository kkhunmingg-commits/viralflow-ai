package ai.viralflow.phone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HitTest {
    private class N(override val label: String, override val l: Int, override val t: Int, override val r: Int, override val b: Int,
                    override val clickable: Boolean = false, override val order: Int = 0, val kids: List<N> = emptyList(),
                    override val visible: Boolean = true, override val pkg: String = "com.facebook.katana") : HitNode {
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
}
