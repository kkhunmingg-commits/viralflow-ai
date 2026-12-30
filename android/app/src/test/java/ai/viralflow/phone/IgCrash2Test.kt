package ai.viralflow.phone

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import org.w3c.dom.Element
import javax.xml.parsers.DocumentBuilderFactory

/** 30 Dec: the real Instagram "คลิป Reels ใหม่" page the guard refused on 0.50 (ig-crash2.xml, the app's own dump). */
class IgCrash2Test {
    private class X(e: Element) : HitNode {
        private val box = Regex("\\[(-?\\d+),(-?\\d+)]\\[(-?\\d+),(-?\\d+)]").find(e.getAttribute("bounds"))!!.groupValues.drop(1).map { it.toInt() }
        override val l = box[0]; override val t = box[1]; override val r = box[2]; override val b = box[3]
        override val order = 0
        override val clickable = e.getAttribute("clickable") == "true"
        override val visible = e.getAttribute("visible-to-user") != "false"
        override val label = (e.getAttribute("text").ifEmpty { e.getAttribute("content-desc") }).trim()
        override val pkg: String = e.getAttribute("package")
        override val cls: String = e.getAttribute("class")
        val id: String = e.getAttribute("resource-id")
        private val children = (0 until e.childNodes.length).map { e.childNodes.item(it) }.filterIsInstance<Element>().filter { it.tagName == "node" }.map(::X)
        override fun kids(): List<HitNode> = children
    }

    private fun roots(): List<HitNode> {
        val doc = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(javaClass.classLoader!!.getResourceAsStream("ig-crash2.xml"))
        val h = doc.documentElement
        return (0 until h.childNodes.length).map { h.childNodes.item(it) }.filterIsInstance<Element>().filter { it.tagName == "node" }.map(::X)
    }

    private fun judge(x: Int, y: Int): Hit.Verdict {
        val rs = roots()
        return Hit.judge(rs, Hit.allAt(rs, x, y), x, y, "com.instagram.android")
    }

    @Test fun captionBoxIsAllowedAndItIsTheReceiver() {
        Guard.practice = true; Guard.platform = "instagram"
        val path = Hit.topPath(roots().first(), 540, 1267)!!
        val receiver = path[path.indexOfLast { it.clickable }] as X
        assertEquals("com.instagram.android:id/caption_input_text_view", receiver.id)
        assertNull(judge(540, 1267).refused)
        Guard.practice = false; Guard.platform = ""
    }

    @Test fun shareButtonStaysRefused() {
        listOf(true, false).forEach { p ->
            Guard.practice = p; Guard.platform = "instagram"
            assertNotNull("practice=$p", judge(798, 2082).refused)   // share_button [564,2016][1032,2148]
            assertNotNull("practice=$p", judge(300, 2190).refused)   // share_button_container outside the button
        }
        Guard.practice = false; Guard.platform = ""
    }
}
