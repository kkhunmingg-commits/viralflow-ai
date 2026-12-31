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

    private val tiktokApps = setOf("com.zhiliaoapp.musically", "com.ss.android.ugc.trill")

    /** 30 Dec (TikTok look ae0fc9f7): the profile's videos tab, a small grid icon TikTok labels "โพสต์". Allowed only
     *  in TikTok's look, menu and delete jobs, and only when all of this is read: a small ImageView, in a row of at
     *  least three tabs of its size beside it, and no edit box anywhere on the page (no composer or editor open). */
    fun profileTab(n: HitNode, path: List<HitNode>, root: HitNode): Boolean = profileTabWhy(n, path, root) == null

    /** null when the tab test passes, else which condition failed (for the log). */
    fun profileTabWhy(n: HitNode, path: List<HitNode>, root: HitNode): String? {
        if (Guard.deleting.isEmpty()) return "not a look/menu/delete job"
        if (Guard.platform != "tiktok" || n.pkg !in tiktokApps) return "not TikTok"
        if (n.label.trim() != "โพสต์") return "label"
        if (!n.cls.endsWith("ImageView")) return "not an ImageView"
        if (!n.visible) return "not visible"
        val w = n.r - n.l; val h = n.b - n.t; val rootW = root.r - root.l
        if (w <= 0 || h <= 0 || w > rootW / 6 || h > rootW / 5) return "size ${w}x$h"  // 31 Dec: sizes against the screen, not pixels
        val cy = (n.t + n.b) / 2
        val at = path.indexOf(n)
        if (at < 0) return "its parents unknown"
        // 30 Dec (job 0f9b6253): the real chain is icon > FrameLayout > LinearLayout > RelativeLayout "วิดีโอ" >
        // LinearLayout > the row (6 tabs, 164 px each): up to 6 parents up, and the tab's own "วิดีโอ" parent is needed
        // on the way (the post button has none).
        val ups = (at - 1 downTo maxOf(0, at - 6)).map { path[it] }
        val rowAt = ups.indexOfFirst { a ->
            a.kids().count { k -> val kh = k.b - k.t; kotlin.math.abs((k.t + k.b) / 2 - cy) < rootW / 27 && kh in 1..rootW / 4 && (k.r - k.l) < rootW / 2 } >= 3
        }
        if (rowAt < 0) return "no tab row within 6 parents"
        if (ups.subList(0, rowAt).none { it.label.trim() in setOf("วิดีโอ", "Videos") }) return "no วิดีโอ parent"
        if (anyEditText(root)) return "an edit box is on the page"
        return null
    }

    /** The chain root..target through visible nodes that hold the point (the parents of a node found by allAt). */
    fun chainTo(roots: List<HitNode>, target: HitNode, x: Int, y: Int): Pair<List<HitNode>, HitNode>? {
        for (root in roots) {
            val path = ArrayList<HitNode>()
            fun walk(n: HitNode, depth: Int): Boolean {
                if (depth > 120 || !n.visible || !n.has(x, y)) return false
                path.add(n)
                // The same node by place, words and kind (accessibility wrappers are new objects on each read).
                if (n === target || (n.l == target.l && n.t == target.t && n.r == target.r && n.b == target.b &&
                        n.label == target.label && n.cls == target.cls && n.pkg == target.pkg)) return true
                for (k in n.kids()) if (walk(k, depth + 1)) return true
                path.removeAt(path.size - 1); return false
            }
            if (walk(root, 0)) return path to root
        }
        return null
    }

    private fun anyEditText(root: HitNode): Boolean {
        val st = ArrayDeque<HitNode>().apply { add(root) }; var n = 0
        while (st.isNotEmpty()) {
            if (n++ > 6000) return true  // too big to read whole: treat as an editor being open
            val c = st.removeLast()
            if (c.cls.contains("EditText")) return true
            c.kids().forEach { st.add(it) }
        }
        return false
    }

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
        if (path == null || at < 0) return old(windowsTopFirst, everyNode, x, y, front)
        val receiver = path[at]
        val chain = path.subList(at, path.size)               // the receiver and the nodes inside it down to the point
        // A real button is judged with everything inside it; a big wrapper only by the nodes at the tap point.
        val inside = if (container(receiver, path[0])) allAt(listOf(receiver), x, y) else subtree(receiver)
        val bad = (chain + inside).firstOrNull { (Guard.forbidden(it.label, it.pkg) || Guard.buying(it.label)) && !profileTab(it, path, path[0]) }
        if (bad != null) return Verdict(name(bad, front) + " · verdict=certain" + tabNote(bad, path, path[0]), false, true)
        return Verdict(null, chain.any { Guard.isFinal(it.label) }, true, chain.any { Guard.isDelete(it.label, it.pkg) })
    }

    /** No receiver could be told: every node at the point is judged. 30 Dec (job 32b4e863): TikTok's profile has an
     *  empty full-screen holder drawn after the page, so the videos tab is judged here: its own parents are found and the
     *  same profileTab test, with all its conditions, is applied. Nothing else is relaxed. */
    private fun old(roots: List<HitNode>, everyNode: List<HitNode>, x: Int, y: Int, front: String): Verdict {
        var note = ""
        val bad = everyNode.firstOrNull { n ->
            Guard.forbidden(n.label, n.pkg) && run {
                val c = if (n.label.trim() == "โพสต์" && Guard.deleting.isNotEmpty()) chainTo(roots, n, x, y) else null
                val why = if (c == null) "its parents not found" else profileTabWhy(c.first.last(), c.first, c.second)
                if (n.label.trim() == "โพสต์" && Guard.deleting.isNotEmpty()) note = " · tab: ${why ?: "ok"}"
                why != null
            }
        }
        return Verdict(bad?.let { name(it, front) + " · verdict=old" + note }, everyNode.any { Guard.isFinal(it.label) }, false,
            everyNode.any { Guard.isDelete(it.label, it.pkg) })
    }

    private fun tabNote(n: HitNode, path: List<HitNode>, root: HitNode): String =
        if (n.label.trim() == "โพสต์" && Guard.deleting.isNotEmpty()) " · tab: ${profileTabWhy(n, path, root) ?: "ok"}" else ""

    // Another app's words (a notification) are private: only the app in front's button is named.
    private fun name(n: HitNode, front: String) =
        (if (n.pkg == front) "แตะตรงปุ่ม '${n.label}' ไม่ได้" else "แตะไม่ได้: ตรงนั้นมีหน้าต่างของแอปอื่น") +
            " · REFUSED_AT bounds=[${n.l},${n.t}][${n.r},${n.b}] class=${n.cls.substringAfterLast('.')}"
}
