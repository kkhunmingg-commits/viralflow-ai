package ai.viralflow.phone

import org.junit.Assert.assertEquals
import org.junit.Test
import ai.viralflow.phone.Cover.Kind
import ai.viralflow.phone.Cover.Win

class CoverTest {
    private val yt = "com.google.android.youtube"
    private val app = Win(yt, Cover.APP, 1, "", 0, 0, 1080, 2340)
    private fun judge(vararg over: Win, x: Int = 96, y: Int = 200) = Cover.judge(listOf(app, *over), yt, "ai.viralflow.phone", x, y, 2340).kind

    @Test fun nothingOver() = assertEquals(Kind.NONE, judge())
    @Test fun dropDownNotification() = assertEquals(Kind.COVER, judge(Win("com.android.systemui", Cover.SYSTEM, 5, "", 0, 0, 1080, 400)))
    @Test fun statusBarIsNot() = assertEquals(Kind.NONE, judge(Win("com.android.systemui", Cover.SYSTEM, 5, "", 0, 0, 1080, 80), y = 40))
    @Test fun shadeWithUnreadableRootByTitle() = assertEquals(Kind.COVER, judge(Win("", Cover.SYSTEM, 5, "NotificationShade", 0, 0, 1080, 2340)))
    @Test fun anotherOrdinaryApp() = assertEquals(Kind.COVER, judge(Win("com.line.android", Cover.APP, 5, "", 0, 0, 600, 600)))
    @Test fun colorOsFullScreenHelperIsNot() {
        assertEquals(Kind.NONE, judge(Win("", Cover.SYSTEM, 5, "HColorFullScreenDisplay", 0, 0, 280, 1080)))
        assertEquals(Kind.NONE, judge(Win("com.coloros.smartsidebar", Cover.SYSTEM, 5, "", 0, 0, 280, 1080)))
    }
    @Test fun unknownAppTypeWindowIsUnsure() = assertEquals(Kind.UNSURE, judge(Win("", Cover.APP, 5, "", 0, 0, 280, 1080)))
    @Test fun keyboardAndOverlayAreNot() {
        assertEquals(Kind.NONE, judge(Win("com.google.android.inputmethod.latin", Cover.IME, 5, "", 0, 0, 1080, 2340)))
        assertEquals(Kind.NONE, judge(Win("", Cover.OVERLAY, 9, "", 0, 0, 1080, 2340)))
    }
    @Test fun belowTheAppIsNot() = assertEquals(Kind.NONE, judge(Win("com.line.android", Cover.APP, 0, "", 0, 0, 1080, 2340)))
    @Test fun elsewhereOnScreenIsNot() = assertEquals(Kind.NONE, judge(Win("com.android.systemui", Cover.SYSTEM, 5, "", 0, 1500, 1080, 2000)))
    // 30 Dec (YT way out): "package=? type=1 layer=1 [0,0][1080,2340]", YouTube's own window redrawing.
    @Test fun unreadableActiveWindowIsTheAppItself() {
        val app0 = Win(yt, Cover.APP, 0, "", 0, 0, 1080, 2340, id = 7)
        val redraw = Win("", Cover.APP, 1, "", 0, 0, 1080, 2340, id = 9)
        assertEquals(Kind.NONE, Cover.judge(listOf(app0, Win("", Cover.APP, 1, "", 0, 0, 1080, 2340, id = 7)), yt, "me", 96, 200, 2340, activeId = 7).kind)
        assertEquals(Kind.NONE, Cover.judge(listOf(app0, redraw), yt, "me", 96, 200, 2340, activeId = 7, known = mapOf(9 to yt)).kind)
        assertEquals(Kind.UNSURE, Cover.judge(listOf(app0, redraw), yt, "me", 96, 200, 2340, activeId = 7).kind)
        assertEquals(Kind.COVER, Cover.judge(listOf(app0, redraw), yt, "me", 96, 200, 2340, activeId = 7, known = mapOf(9 to "com.line.android")).kind)
    }
}
