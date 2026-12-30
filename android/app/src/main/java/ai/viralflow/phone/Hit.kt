package ai.viralflow.phone

/** 30 Dec: which element really receives a tap at a point. Pure code (no Android), so it is tested on its own.
 *  The topmost window that holds the point is searched; in it the topmost visible node, by drawing order (a later
 *  sibling or one with a higher drawing order lies on top); the element that gets the tap is that node or the nearest
 *  clickable one above it. A position tap is judged by that element, its own children and the nodes between. When the
 *  receiver can't be told for certain, every node at the point is judged, as before (never weaker). */
interface HitNode {
    val l: Int; val t: Int; val r: Int; val b: Int
    val order: Int
    val clickable: Boolean
    val visible: Boolean
    val label: String
    val pkg: String
    fun kids(): List<HitNode>
    fun has(x: Int, y: Int) = x in l until r && y in t until b
}

object Hit {
    class Verdict(val refused: String?, val final: Boolean, val certain: Boolean)

    /** The topmost visible node holding (x, y), with the nodes above it, root first. Null when none does. */
    fun topPath(root: HitNode, x: Int, y: Int): List<HitNode>? {
        if (!root.has(x, y)) return null
        var n = root
        val path = arrayListOf(root)
        var guard = 0
        while (guard++ < 200) {
            val kids = n.kids().withIndex().filter { it.value.visible && it.value.has(x, y) }
            if (kids.isEmpty()) break
            n = kids.maxWith(compareBy({ it.value.order }, { it.index })).value
            path.add(n)
        }
        return path
    }

    private fun subtree(n: HitNode, max: Int = 300): List<HitNode> {
        val out = ArrayList<HitNode>(); val st = ArrayDeque<HitNode>().apply { add(n) }
        while (st.isNotEmpty() && out.size < max) { val c = st.removeLast(); out.add(c); c.kids().forEach { st.add(it) } }
        return out
    }

    /** windowsTopFirst: the roots of the windows that hold the point, topmost first. everyNode: all nodes at the point
     *  (any window), for the old rule. */
    fun judge(windowsTopFirst: List<HitNode>, everyNode: List<HitNode>, x: Int, y: Int, front: String): Verdict {
        val path = windowsTopFirst.firstOrNull()?.let { topPath(it, x, y) }
        val at = path?.indexOfLast { it.clickable } ?: -1
        if (path == null || at < 0) return old(everyNode, front)
        val receiver = path[at]
        val chain = path.subList(at, path.size)               // the receiver and the nodes inside it down to the point
        val inside = subtree(receiver)
        val bad = (chain + inside).firstOrNull { Guard.forbidden(it.label, it.pkg) || Guard.buying(it.label) }
        if (bad != null) return Verdict(name(bad, front), false, true)
        return Verdict(null, chain.any { Guard.isFinal(it.label) }, true)
    }

    private fun old(everyNode: List<HitNode>, front: String): Verdict {
        val bad = everyNode.firstOrNull { Guard.forbidden(it.label, it.pkg) }
        return Verdict(bad?.let { name(it, front) }, everyNode.any { Guard.isFinal(it.label) }, false)
    }

    // Another app's words (a notification) are private: only the app in front's button is named.
    private fun name(n: HitNode, front: String) = if (n.pkg == front) "แตะตรงปุ่ม '${n.label}' ไม่ได้" else "แตะไม่ได้: ตรงนั้นมีหน้าต่างของแอปอื่น"
}
