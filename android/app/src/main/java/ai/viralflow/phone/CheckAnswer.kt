package ai.viralflow.phone

/** 30 Dec: Meta AI's answer to the product check, told apart from our own question on the screen. The question bubble
 *  can be long, scrolled off, folded ("…", "ดูเพิ่มเติม", "See more") or held in one node with the answer, and it holds the
 *  word RESULT- itself, so a text is the answer only after every line of the question is taken out. Pure, for tests. */
object CheckAnswer {
    private val folds = listOf("ดูเพิ่มเติม", "อ่านเพิ่มเติม", "See more", "Read more", "more", "…", "...")
    fun norm(s: String) = s.replace(Regex("\\s+"), " ").trim().lowercase()
    private fun unfold(line: String): String {
        var l = line.trim()
        var again = true
        while (again) { again = false; for (f in folds) if (l.endsWith(f)) { l = l.dropLast(f.length).trim(); again = true } }
        return l
    }
    /** A line of our question (whole, or a piece of it as the screen cut or folded it). */
    fun questionLine(line: String, question: String): Boolean {
        val n = norm(unfold(line)); val q = norm(question)
        if (n.isEmpty()) return true
        // An answer's own short lines ("RESULT-SAME", "REASON- none") are words the question also holds: not the question.
        if (answerLine.matches(n)) return false
        return n.length >= 6 && q.contains(n)
    }
    private val answerLine = Regex("^(result|reason)-\\s?[^,]{0,40}$")
    private fun folded(text: String) = text.trim().let { t -> folds.any { t.endsWith(it) } }
    /** The text with the question's lines taken out (the answer part), or "" when nothing is left. */
    fun strip(text: String, question: String): String {
        val lines = text.lines()
        val kept = lines.filterNot { questionLine(it, question) }
        // A folded block that holds our question is the question bubble, whatever piece is left at its cut.
        if (kept.size < lines.size && folded(text)) return ""
        return kept.joinToString("\n").trim()
    }
    /** The answer among the new texts on screen: the stripped text holding RESULT-, else "". */
    fun pick(fresh: List<String>, question: String): String =
        fresh.map { strip(it, question) }.filter { it.contains("RESULT-") }.maxByOrNull { it.length } ?: ""
    /** Any new text that is not the question (Meta AI is answering, but no RESULT- line yet). */
    fun partial(fresh: List<String>, question: String): String =
        fresh.map { strip(it, question) }.filter { it.length > 20 }.maxByOrNull { it.length } ?: ""
}
