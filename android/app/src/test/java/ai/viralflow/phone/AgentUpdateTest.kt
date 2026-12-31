package ai.viralflow.phone

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.security.KeyPairGenerator
import java.security.Signature
import java.util.Base64

class AgentUpdateTest {
    private val kp = KeyPairGenerator.getInstance("EC").apply { initialize(256) }.generateKeyPair()
    private val pub = Base64.getEncoder().encodeToString(kp.public.encoded)
    private fun sign(b: ByteArray) = Base64.getEncoder().encodeToString(Signature.getInstance("SHA256withECDSA").run { initSign(kp.private); update(b); sign() })

    @Test fun onlyTheRightKeyAndBytes() {
        val m = """{"rev":230,"seq":5,"sha256":"${"a".repeat(64)}","bytes":10}""".toByteArray()
        val s = sign(m)
        assertTrue(AgentUpdate.verify(m, s, listOf(pub)))
        assertFalse(AgentUpdate.verify(m + ' '.code.toByte(), s, listOf(pub)))
        val other = Base64.getEncoder().encodeToString(KeyPairGenerator.getInstance("EC").apply { initialize(256) }.generateKeyPair().public.encoded)
        assertFalse(AgentUpdate.verify(m, s, listOf(other)))
        assertFalse(AgentUpdate.verify(m, s, emptyList()))
    }
    @Test fun replayOldAppBadAndOlderRevAreRefused() {
        val ok = JSONObject("""{"rev":230,"seq":5,"minApp":98,"sha256":"${"b".repeat(64)}"}""")
        assertNull(AgentUpdate.refuse(ok, 4, 98, 223, emptySet()))
        assertTrue(AgentUpdate.refuse(ok, 5, 98, 223, emptySet())!!.startsWith("seq"))
        assertTrue(AgentUpdate.refuse(ok, 4, 97, 223, emptySet())!!.startsWith("needs app"))
        assertTrue(AgentUpdate.refuse(ok, 4, 98, 223, setOf("230:" + "b".repeat(64)))!!.contains("bad"))
        assertTrue(AgentUpdate.refuse(ok, 4, 98, 230, emptySet())!!.contains("bundled"))
        val pin = JSONObject("""{"rev":220,"seq":6,"pin":true,"sha256":"${"c".repeat(64)}"}""")
        assertNull(AgentUpdate.refuse(pin, 5, 98, 223, emptySet()))  // a central rollback to an older file
        assertEquals("no sha256", AgentUpdate.refuse(JSONObject("""{"rev":231,"seq":7}"""), 6, 98, 223, emptySet()))
    }
}
