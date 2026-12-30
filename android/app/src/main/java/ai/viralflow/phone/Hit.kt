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
    val cls: String get() = ""
    fun kids(): List<HitNode>
    fun has(x: Int, y: Int) = x in l until r && y in t until b
}

object Hit {
    class Verdict(val refused: String?, val final: Boolean, val certain: Boolean, val delete: Boolean = false)

    /** The topmost visible node holding (x, y), with the nodes above it, root first. Null when none does. */
    fun topPath(root: HitNode, x: Int, y: Int): List<HitNode>? {
        if (!root.has(x, y)) return null
        var n = root
        val path = arrayListOf(root)
        var guard = 0
        while (guard++ < 200) {
            val holding = n.kids().withIndex().filter { it.value.has(x, y) }
            // 30 Dec (IG): a node that reports not visible doesn't end the path when a clickable node under it holds the
            // point (Compose wrappers do this); a visible one is always preferred.
            val kids = holding.filter { it.value.visible }.ifEmpty { holding.filter { clickableAt(it.value, x, y) } }
            if (kids.isEmpty()) break
            n = kids.maxWith(compareBy({ it.value.order }, { it.index })).value
            path.add(n)
        }
        return path
    }

    private fun clickableAt(n: HitNode, x: Int, y: Int, depth: Int = 0): Boolean =
        depth < 40 && n.has(x, y) && (n.clickable && n.visible || n.kids().any { clickableAt(it, x, y, depth + 1) })

    private val containerClasses = listOf("Layout", "ViewGroup", "RecyclerView", "ScrollView", "ListView", "ViewPager", "ComposeView")

    /** A big wrapper (a layout with no words of its own, over a fifth of the window) rather than a real button. */
    fun container(n: HitNode, root: HitNode): Boolean {
        val area = (n.r - n.l).toLong() * (n.b - n.t); val whole = (root.r - root.l).toLong() * (root.b - root.t)
        return n.label.isEmpty() && whole > 0 && area * 5 > whole && containerClasses.any { n.cls.contains(it) }
    }

    /** Inside a button: visible nodes with some area inside it (a row scrolled out of its list is left out). */
    private fun subtree(n: HitNode, max: Int = 300): List<HitNode> {
        val out = ArrayList<HitNode>(); val st = ArrayDeque<HitNode>().apply { add(n) }
        while (st.isNotEmpty() && out.size < max) {
            val c = st.removeLast(); out.add(c)
            c.kids().filter { it.visible && overlaps(it, c) }.forEach { st.add(it) }
        }
        return out
    }

    private fun overlaps(a: HitNode, b: HitNode) = a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b

    /** 30 Dec: every node at the point that is really on the screen: visible, and reached through parents that all hold
     *  the point (a hidden or scrolled-out row of a list is never judged). For the old rule. */
    fun allAt(roots: List<HitNode>, x: Int, y: Int): List<HitNode> {
        val out = ArrayList<HitNode>()
        fun walk(n: HitNode, depth: Int) {
            if (depth > 120 || out.size > 2000 || !n.visible || !n.has(x, y)) return
            out.add(n); n.kids().forEach { walk(it, depth + 1) }
        }
        roots.forEach { walk(it, 0) }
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
        // A real button is judged with everything inside it; a big wrapper only by the nodes at the tap point.
        val inside = if (container(receiver, path[0])) allAt(listOf(receiver), x, y) else subtree(receiver)
        val bad = (chain + inside).firstOrNull { Guard.forbidden(it.label, it.pkg) || Guard.buying(it.label) }
        if (bad != null) return Verdict(name(bad, front), false, true)
        return Verdict(null, chain.any { Guard.isFinal(it.label) }, true, chain.any { Guard.isDelete(it.label, it.pkg) })
    }

    private fun old(everyNode: List<HitNode>, front: String): Verdict {
        val bad = everyNode.firstOrNull { Guard.forbidden(it.label, it.pkg) }
        return Verdict(bad?.let { name(it, front) }, everyNode.any { Guard.isFinal(it.label) }, false, everyNode.any { Guard.isDelete(it.label, it.pkg) })
    }

    // Another app's words (a notification) are private: only the app in front's button is named.
    private fun name(n: HitNode, front: String) =
        (if (n.pkg == front) "แตะตรงปุ่ม '${n.label}' ไม่ได้" else "แตะไม่ได้: ตรงนั้นมีหน้าต่างของแอปอื่น") +
            " · REFUSED_AT bounds=[${n.l},${n.t}][${n.r},${n.b}] class=${n.cls.substringAfterLast('.')}"
}
