package ai.viralflow.phone

import android.content.Context
import android.os.Handler
import android.os.Looper
import androidx.media3.common.MediaItem
import androidx.media3.effect.Presentation
import androidx.media3.transformer.Composition
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.Transformer
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** 30 Dec: Meta AI's clip opens on the shop poster for a moment. Like the PC's clip maker, the first 0.75 s is cut
 *  before the clip is kept for posting and before its sheet is made. Meta's clips have a single key frame, so this
 *  re-encodes (Media3 Transformer) rather than cutting at a key frame. */
object ClipTrim {
    const val START_MS = 750L

    fun trim(ctx: Context, input: File, output: File): File {
        output.delete()
        val done = CountDownLatch(1)
        var error: Exception? = null
        Handler(Looper.getMainLooper()).post {
            val item = MediaItem.Builder().setUri(android.net.Uri.fromFile(input))
                .setClippingConfiguration(MediaItem.ClippingConfiguration.Builder().setStartPositionMs(START_MS).build()).build()
            // 30 Dec: drawn upright (720x1280), not stored sideways with a rotation mark that TikTok or Shopee might ignore.
            val edited = EditedMediaItem.Builder(item).setEffects(Effects(listOf(), listOf(Presentation.createForHeight(1280)))).build()
            // Transformer turns portrait video sideways for the encoder unless told not to (30 Dec: stored 1280x720, -90).
            Transformer.Builder(ctx).setPortraitEncodingEnabled(true).addListener(object : Transformer.Listener {
                override fun onCompleted(composition: Composition, result: ExportResult) { done.countDown() }
                override fun onError(composition: Composition, result: ExportResult, e: ExportException) { error = e; done.countDown() }
            }).build().start(edited, output.path)
        }
        if (!done.await(5, TimeUnit.MINUTES)) throw IllegalStateException("ตัดต้นคลิปนานเกิน 5 นาที")
        error?.let { throw IllegalStateException("ตัดต้นคลิปไม่สำเร็จ: ${it.message}") }
        check(output.length() > 10_000) { "ตัดต้นคลิปแล้วไฟล์เล็กผิดปกติ" }
        val (w, h, rot) = storedSize(output)
        check(rot == 0 && w < h) { "คลิปที่ตัดแล้วเก็บแบบตะแคง (${w}x$h หมุน $rot) ไม่ใช้โพสต์" }
        return output
    }

    /** The size as stored in the file, with its rotation mark (not swapped). */
    fun storedSize(f: File): Triple<Int, Int, Int> {
        val r = android.media.MediaMetadataRetriever().apply { setDataSource(f.path) }
        try {
            return Triple(r.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toInt() ?: 0,
                r.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toInt() ?: 0,
                r.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toInt() ?: 0)
        } finally { r.release() }
    }
}
