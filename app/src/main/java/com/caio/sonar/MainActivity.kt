package com.caio.sonar

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ContentValues
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * Sonar: o app é uma página (assets/) dentro de um WebView. O Kotlin só faz o que a página
 * não consegue fazer bem: tocar a varredura no alto-falante e gravar o microfone CRU, sem o
 * cancelamento de eco e o controle de volume que o Android aplica por padrão (eles apagariam
 * justamente os ecos que a gente quer medir).
 *
 * As páginas são servidas em https://app.sonar/ (contexto seguro: IndexedDB e Web Audio
 * funcionam normalmente). A última gravação fica em https://app.sonar/gravacao.f32.
 */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private val audio by lazy { getSystemService(AUDIO_SERVICE) as AudioManager }
    @Volatile private var gravacao: ByteArray = ByteArray(0)
    @Volatile private var medindo = false
    private val morcego by lazy { Morcego(this) { js(it) } }
    private var pendente: String? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(estado: Bundle?) {
        super.onCreate(estado)
        web = WebView(this)
        setContentView(web)
        web.setBackgroundColor(0xFF04131A.toInt())
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
        }
        web.addJavascriptInterface(Ponte(), "Sonar")
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(v: WebView, req: WebResourceRequest): WebResourceResponse? {
                val u = req.url
                if (u.host != "app.sonar") return null
                val caminho = (u.path ?: "/").trimStart('/').ifEmpty { "index.html" }
                if (caminho == "gravacao.f32") return resposta("application/octet-stream", gravacao)
                return try {
                    resposta(tipo(caminho), assets.open(caminho).use { it.readBytes() })
                } catch (e: Exception) {
                    WebResourceResponse("text/plain", "utf-8", 404, "Nada aqui", emptyMap(), ByteArrayInputStream(ByteArray(0)))
                }
            }
            override fun shouldOverrideUrlLoading(v: WebView, req: WebResourceRequest) = req.url.host != "app.sonar"
        }
        if (estado == null) web.loadUrl("https://app.sonar/index.html") else web.restoreState(estado)
    }

    override fun onSaveInstanceState(s: Bundle) { super.onSaveInstanceState(s); web.saveState(s) }

    private fun resposta(tipo: String, dados: ByteArray) =
        WebResourceResponse(tipo, "utf-8", 200, "OK", mapOf("Cache-Control" to "no-store", "Access-Control-Allow-Origin" to "*"), ByteArrayInputStream(dados))

    private fun tipo(c: String) = when (c.substringAfterLast('.')) {
        "html" -> "text/html"; "js" -> "text/javascript"; "css" -> "text/css"; "svg" -> "image/svg+xml"
        "png" -> "image/png"; "json" -> "application/json"; else -> "application/octet-stream"
    }

    private fun js(codigo: String) = runOnUiThread { web.evaluateJavascript(codigo, null) }
    private fun avisa(ok: Boolean, msg: String = "") = js("window.sonarPronto && window.sonarPronto($ok, ${JSONObject.quote(msg)})")

    inner class Ponte {
        @JavascriptInterface
        fun medir(json: String) {
            if (medindo) return
            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                pendente = json
                runOnUiThread { requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 1) }
                return
            }
            comecaMedida(json)
        }

        @JavascriptInterface
        fun salvarArquivo(nome: String, base64: String): Boolean = try {
            salvaEmDownloads(nome, Base64.decode(base64, Base64.DEFAULT)); true
        } catch (e: Exception) { false }

        @JavascriptInterface
        fun morcego(liga: Boolean) {
            if (!liga) { morcego.desliga(); runOnUiThread { window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }; return }
            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                runOnUiThread { requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 2) }
                js("window.morcegoErro && window.morcegoErro('Libere o microfone e toque de novo.')"); return
            }
            runOnUiThread { window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
            morcego.liga()
        }

        @JavascriptInterface
        fun versao(): String = packageManager.getPackageInfo(packageName, 0).versionName ?: ""
    }

    override fun onPause() { super.onPause(); if (morcego.ativo) { morcego.desliga(); js("window.morcegoParou && window.morcegoParou()") } }

    override fun onRequestPermissionsResult(cod: Int, perms: Array<out String>, res: IntArray) {
        if (cod == 2) return
        val json = pendente ?: return
        pendente = null
        if (res.isNotEmpty() && res[0] == PackageManager.PERMISSION_GRANTED) comecaMedida(json)
        else avisa(false, "Sem o microfone eu não consigo ouvir o eco. Libere a permissão nas configurações do app.")
    }

    /* ---------------- a medida ---------------- */

    private fun comecaMedida(json: String) {
        medindo = true
        runOnUiThread { window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
        Thread {
            val volumeAntes = audio.getStreamVolume(AudioManager.STREAM_MUSIC)
            try {
                val o = JSONObject(json)
                val taxa = o.optInt("taxa", 48000)
                // volume alto mas sem chegar no máximo (no máximo muitos alto-falantes distorcem)
                val maxVol = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
                audio.setStreamVolume(AudioManager.STREAM_MUSIC, (maxVol * 0.85).roundToInt(), 0)
                val g = mede(taxa, o.optDouble("f1", 60.0), o.optDouble("f2", 20000.0), o.optDouble("duracao", 5.0), o.optDouble("antes", 0.4), o.optDouble("depois", 3.0))
                val bb = ByteBuffer.allocate(g.size * 4).order(ByteOrder.LITTLE_ENDIAN)
                bb.asFloatBuffer().put(g)
                gravacao = bb.array()
                avisa(true)
            } catch (e: Exception) {
                avisa(false, e.message ?: "Deu ruim na gravação.")
            } finally {
                audio.setStreamVolume(AudioManager.STREAM_MUSIC, volumeAntes, 0)
                medindo = false
                runOnUiThread { window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
            }
        }.start()
    }

    /** A mesma fórmula do acustica.js: os dois lados precisam gerar exatamente o mesmo chiado. */
    private fun varredura(taxa: Int, f1: Double, f2: Double, dur: Double): FloatArray {
        val n = (dur * taxa).roundToInt(); val l = dur / ln(f2 / f1); val borda = (0.02 * taxa).roundToInt()
        return FloatArray(n) { i ->
            val t = i.toDouble() / taxa
            var v = sin(2 * PI * f1 * l * (exp(t / l) - 1))
            if (i < borda) v *= 0.5 - 0.5 * cos(PI * i / borda)
            if (i > n - borda) v *= 0.5 - 0.5 * cos(PI * (n - i) / borda)
            (v * 0.9).toFloat()
        }
    }

    @SuppressLint("MissingPermission")
    private fun abreMicrofone(taxa: Int, float: Boolean): AudioRecord? {
        val cru = Build.VERSION.SDK_INT >= 24 &&
            audio.getProperty(AudioManager.PROPERTY_SUPPORT_AUDIO_SOURCE_UNPROCESSED) == "true"
        val fontes = if (cru) listOf(MediaRecorder.AudioSource.UNPROCESSED, MediaRecorder.AudioSource.VOICE_RECOGNITION)
                     else listOf(MediaRecorder.AudioSource.VOICE_RECOGNITION, MediaRecorder.AudioSource.MIC)
        val enc = if (float) AudioFormat.ENCODING_PCM_FLOAT else AudioFormat.ENCODING_PCM_16BIT
        val min = AudioRecord.getMinBufferSize(taxa, AudioFormat.CHANNEL_IN_MONO, enc)
        if (min <= 0) return null
        for (f in fontes) {
            try {
                val r = AudioRecord(f, taxa, AudioFormat.CHANNEL_IN_MONO, enc, max(min * 4, taxa))
                if (r.state == AudioRecord.STATE_INITIALIZED) return r
                r.release()
            } catch (_: Exception) {}
        }
        return null
    }

    private fun mede(taxa: Int, f1: Double, f2: Double, dur: Double, antes: Double, depois: Double): FloatArray {
        val chiado = varredura(taxa, f1, f2, dur)
        val total = ((antes + dur + depois) * taxa).roundToInt()
        var float = true
        val mic = abreMicrofone(taxa, true) ?: abreMicrofone(taxa, false).also { float = false }
            ?: throw Exception("Não consegui abrir o microfone a $taxa Hz.")
        val fala = AudioTrack.Builder()
            .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
            .setAudioFormat(AudioFormat.Builder().setSampleRate(taxa).setEncoding(AudioFormat.ENCODING_PCM_FLOAT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
            .setBufferSizeInBytes(max(AudioTrack.getMinBufferSize(taxa, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_FLOAT) * 2, taxa))
            .setTransferMode(AudioTrack.MODE_STREAM)
            .build()
        val saida = FloatArray(total)
        try {
            mic.startRecording()
            // o alto-falante toca numa thread própria: silêncio, o chiado e mais silêncio
            val tocador = Thread {
                fala.play()
                val silencio = FloatArray((antes * taxa).roundToInt())
                fala.write(silencio, 0, silencio.size, AudioTrack.WRITE_BLOCKING)
                fala.write(chiado, 0, chiado.size, AudioTrack.WRITE_BLOCKING)
                val fim = FloatArray((0.3 * taxa).roundToInt())
                fala.write(fim, 0, fim.size, AudioTrack.WRITE_BLOCKING)
            }
            tocador.start()
            var lidos = 0; var ultimo = 0L
            val curto = ShortArray(4096)
            while (lidos < total) {
                val n = if (float) mic.read(saida, lidos, minOf(4096, total - lidos), AudioRecord.READ_BLOCKING)
                        else mic.read(curto, 0, minOf(4096, total - lidos)).also { k -> for (i in 0 until max(0, k)) saida[lidos + i] = curto[i] / 32768f }
                if (n < 0) throw Exception("O microfone parou no meio (erro $n).")
                lidos += n
                val agora = System.currentTimeMillis()
                if (agora - ultimo > 100) { ultimo = agora; js("window.sonarProgresso && window.sonarProgresso(${lidos.toFloat() / total})") }
            }
            tocador.join(2000)
        } finally {
            try { mic.stop() } catch (_: Exception) {}
            mic.release()
            try { fala.stop() } catch (_: Exception) {}
            fala.release()
        }
        return saida
    }

    /* ---------------- salvar ---------------- */

    private fun salvaEmDownloads(nome: String, dados: ByteArray) {
        if (Build.VERSION.SDK_INT >= 29) {
            val cv = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, nome)
                put(MediaStore.Downloads.MIME_TYPE, "audio/wav")
                put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Sonar")
            }
            val uri = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv) ?: throw Exception("sem espaço")
            contentResolver.openOutputStream(uri)!!.use { it.write(dados) }
        } else {
            val pasta = File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "Sonar").apply { mkdirs() }
            File(pasta, nome).writeBytes(dados)
        }
    }

    override fun onBackPressed() {
        web.evaluateJavascript("(function(){var b=document.querySelector('.abas [aria-pressed=true]');if(b&&b.dataset.tela!=='medir'){document.querySelector('[data-tela=medir]').click();return 1}return 0})()") {
            if (it != "1") super.onBackPressed()
        }
    }
}
