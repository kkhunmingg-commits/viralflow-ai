package ai.viralflow.phone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SheetFramesTest {
    private fun frame(v: Int) = IntArray(256) { v }
    private fun scene(i: Int) = IntArray(256) { (it * 7 + i * 40) % 256 }

    @Test fun usesEveryFrameNotKeyFramesOnly() =
        assertEquals(android.media.MediaMetadataRetriever.OPTION_CLOSEST, SheetFrames.OPTION)

    @Test fun oneFrameTenTimesIsRefused() = assertFalse(SheetFrames.varied(List(10) { frame(120) }))

    @Test fun posterThenSameFrameIsRefused() = assertFalse(SheetFrames.varied(listOf(scene(0)) + List(9) { frame(120) }))

    @Test fun slowPushInIsKept() = assertTrue(SheetFrames.varied(List(10) { i -> IntArray(256) { 100 + (it + i) % 3 + i } }))

    @Test fun movingClipIsKept() = assertTrue(SheetFrames.varied(List(10) { scene(it) }))

    @Test fun tooFewFrames() = assertFalse(SheetFrames.varied(listOf(scene(1), scene(2))))
}
