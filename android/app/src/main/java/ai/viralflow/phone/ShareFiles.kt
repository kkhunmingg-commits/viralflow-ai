package ai.viralflow.phone

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import java.io.File

/** Hands one product photo to another app (Meta AI) through Android's share, read-only, by a one-time grant:
 *  the customer gives Meta AI no access to their own photos. Serves only files in cache/share. */
class ShareFiles : ContentProvider() {
    companion object {
        const val AUTH = "ai.viralflow.phone.share"
        fun uri(f: File): Uri = Uri.parse("content://$AUTH/${Uri.encode(f.name)}")
    }
    private fun file(u: Uri): File {
        val dir = File(context!!.cacheDir, "share")
        val f = File(dir, u.lastPathSegment ?: throw IllegalArgumentException("no name"))
        require(f.canonicalFile.parentFile == dir.canonicalFile && f.exists()) { "not shared" }
        return f
    }
    override fun onCreate() = true
    override fun getType(u: Uri) = if (u.lastPathSegment?.endsWith(".png") == true) "image/png" else "image/jpeg"
    override fun openFile(u: Uri, mode: String): ParcelFileDescriptor = ParcelFileDescriptor.open(file(u), ParcelFileDescriptor.MODE_READ_ONLY)
    override fun query(u: Uri, p: Array<out String>?, s: String?, a: Array<out String>?, o: String?): Cursor {
        val f = file(u)
        return MatrixCursor(arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)).apply { addRow(arrayOf(f.name, f.length())) }
    }
    override fun insert(u: Uri, v: ContentValues?): Uri? = null
    override fun delete(u: Uri, s: String?, a: Array<out String>?) = 0
    override fun update(u: Uri, v: ContentValues?, s: String?, a: Array<out String>?) = 0
}
