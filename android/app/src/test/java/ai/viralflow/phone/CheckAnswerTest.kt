package ai.viralflow.phone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CheckAnswerTest {
    private val q = """Look at the picture. CLIP on top, SHOP PHOTO below.
Is the product in the CLIP the same product as in the SHOP PHOTO?
Answer with one line RESULT-SAME, RESULT-DIFFERENT or RESULT-UNSURE,
and one short line: the feature that differs and its frames, or none. Do not make a picture or a video."""
    private val a = "RESULT-SAME\nREASON- none"

    @Test fun questionBubbleIsNeverTheAnswer() {
        assertEquals("", CheckAnswer.pick(listOf(q), q))
        assertEquals("", CheckAnswer.pick(listOf(q.replace("\n", " ")), q))
    }
    @Test fun foldedOrCutQuestion() {
        assertEquals("", CheckAnswer.pick(listOf(q.take(200) + "… ดูเพิ่มเติม"), q))
        assertEquals("", CheckAnswer.pick(listOf("and one short line: the feature that differs and its frames, or none. Do not make a picture or a video."), q))
        assertEquals("", CheckAnswer.pick(listOf("Answer with one line RESULT-SAME, RESULT-DIFFERENT or RESULT-UNSURE, See more"), q))
    }
    @Test fun answerAfterTheQuestion() {
        assertEquals(a, CheckAnswer.pick(listOf(q, a), q))
        assertEquals(a, CheckAnswer.pick(listOf(q + "\n" + a), q))
        assertEquals(a, CheckAnswer.pick(listOf(q.lines().last() + "\n" + a), q))
    }
    @Test fun differentWithReason() {
        val d = "RESULT-DIFFERENT\nREASON- Wide oval black body in frames 3-5, the shop photo is round and white"
        assertEquals(d, CheckAnswer.pick(listOf(q.replace("\n", " "), d), q))
        assertTrue(CheckAnswer.partial(listOf(q, "กำลังดูรูปภาพของคุณ สินค้าในคลิปเป็น"), q).startsWith("กำลังดู"))
        assertEquals("", CheckAnswer.partial(listOf(q), q))
    }
}

class CheckAnswerCutTest {
    private val q = "Is it the same?\nAnswer with one line RESULT-SAME, RESULT-DIFFERENT or RESULT-UNSURE,\nand one short line."
    @Test fun aCutPieceEndingInAResultWordIsStillTheQuestion() {
        assertEquals("", CheckAnswer.pick(listOf("Is it the same?\nRESULT-UNSURE …"), q))
        assertEquals("", CheckAnswer.pick(listOf("Answer with one line RESULT-SAME, RESULT-DIFFERENT or RESULT-UNSURE"), q))
    }
}

class CheckAnswerMarkdownTest {
    private val q = "Is the product in the CLIP the same as \"**NEW Package** Madame Fin Eau de Parfum 30 ml\" in the SHOP PHOTO?\n" +
        "Answer with one line RESULT-SAME, RESULT-DIFFERENT or RESULT-UNSURE,\nand one short line: the feature that differs and its frames, or none. Do not make a picture or a video."
    private val shown = q.replace("**", "")  // Meta AI shows **x** as bold x
    private val a = "RESULT-DIFFERENT, REASON-Bottle design/colours differ, frames 2-6"

    @Test fun boldNameInTheQuestionIsStillTheQuestion() {
        assertEquals("", CheckAnswer.pick(listOf(shown), q))
        assertEquals(a, CheckAnswer.pick(listOf(shown to 400, a to 1500), q))
        assertEquals(a, CheckAnswer.pick(listOf(shown + "\n" + a), q))
        assertEquals(false, CheckAnswer.clean(q).contains("*"))
    }
    @Test fun onlyAVerdictWordCountsAndTheLowestWins() {
        assertEquals("", CheckAnswer.pick(listOf("I will look at RESULT- now, one moment please"), q))
        assertEquals("RESULT-SAME\nREASON- none", CheckAnswer.pick(listOf("RESULT-UNSURE\nREASON- blurry" to 900, "RESULT-SAME\nREASON- none" to 1700), q))
    }
}
