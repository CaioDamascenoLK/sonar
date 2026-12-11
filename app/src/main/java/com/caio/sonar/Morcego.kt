package com.caio.sonar

import android.annotation.SuppressLint
import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/*
 * Modo morcego: ecolocalização contínua.
 * A cada PERIODO o alto-falante solta um "clique" agudo (chirp de 19,5 a 22,5 kHz, quase inaudível).
 * O microfone grava sem parar; cada pedaço é comparado com o clique (filtro casado). O pico maior
 * é o som direto (alto-falante -> microfone); o que vem depois são ecos, e o atraso dá a distância.
 * Junto vai a direção pra onde a parte de baixo do celular aponta (sensor de rotação), e a página
 * desenha tudo num radar visto de cima.
 */
class Morcego(private val ctx: Context, private val envia: (String) -> Unit) : SensorEventListener {
    companion object {
        const val TAXA = 48000
        const val PERIODO = 4800          // 100 ms entre cliques: ecos até ~17 m não se misturam
        const val CLIQUE = 480            // 10 ms: mais comprido e mais baixo, com a mesma energia
        const val MIN_M = 0.3
        const val MAX_M = 6.0
        const val FAIXAS = 120            // 5 cm cada
        const val SOM = 343.0
    }
    @Volatile private var ligado = false
    @Volatile private var direcao = 0.0
    private val sensores by lazy { ctx.getSystemService(Context.SENSOR_SERVICE) as SensorManager }
    private val rot = FloatArray(9)
    private val ori = FloatArray(3)

    private val clique = FloatArray(CLIQUE) { i ->
        val t = i.toDouble() / TAXA; val dur = CLIQUE.toDouble() / TAXA
        val f0 = 19500.0; val f1 = 22500.0   // acima do que quase todo mundo ouve
        val fase = 2 * PI * (f0 * t + (f1 - f0) * t * t / (2 * dur))
        (kotlin.math.sin(fase) * (0.5 - 0.5 * cos(2 * PI * i / (CLIQUE - 1))) * 0.6).toFloat()
    }

    val ativo get() = ligado

    fun liga() {
        if (ligado) return
        ligado = true
        sensores.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR)?.let { sensores.registerListener(this, it, SensorManager.SENSOR_DELAY_GAME) }
        Thread { toca() }.start()
        Thread { escuta() }.start()
    }
    fun desliga() { ligado = false; sensores.unregisterListener(this) }

    override fun onSensorChanged(e: SensorEvent) {
        SensorManager.getRotationMatrixFromVector(rot, e.values)
        SensorManager.getOrientation(rot, ori)
        // azimute é do topo do celular; o alto-falante fica embaixo, então a "lanterna" aponta pro lado oposto
        direcao = (ori[0] + PI) % (2 * PI)
    }
    override fun onAccuracyChanged(s: Sensor?, a: Int) {}

    private fun toca() {
        val bloco = FloatArray(PERIODO); clique.copyInto(bloco)
        val t = AudioTrack.Builder()
            .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
            .setAudioFormat(AudioFormat.Builder().setSampleRate(TAXA).setEncoding(AudioFormat.ENCODING_PCM_FLOAT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
            .setBufferSizeInBytes(max(AudioTrack.getMinBufferSize(TAXA, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_FLOAT), PERIODO * 4 * 2))
            .setTransferMode(AudioTrack.MODE_STREAM).build()
        try {
            t.play()
            while (ligado) t.write(bloco, 0, PERIODO, AudioTrack.WRITE_BLOCKING)
        } catch (_: Exception) { } finally { try { t.stop() } catch (_: Exception) { }; t.release() }
    }

    @SuppressLint("MissingPermission")
    private fun escuta() {
        val rec = listOf(MediaRecorder.AudioSource.UNPROCESSED, MediaRecorder.AudioSource.VOICE_RECOGNITION, MediaRecorder.AudioSource.MIC).firstNotNullOfOrNull { f ->
            try {
                val r = AudioRecord(f, TAXA, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_FLOAT, max(AudioRecord.getMinBufferSize(TAXA, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_FLOAT), PERIODO * 4 * 4))
                if (r.state == AudioRecord.STATE_INITIALIZED) r else { r.release(); null }
            } catch (_: Exception) { null }
        }
        if (rec == null) { envia("window.morcegoErro && window.morcegoErro('Não consegui abrir o microfone.')"); ligado = false; return }
        // janela de dois períodos: o clique cai em algum lugar dela, e os ecos logo depois
        val janela = FloatArray(PERIODO * 2); val novo = FloatArray(PERIODO)
        val corr = FloatArray(PERIODO * 2)
        val ecoMin = (2 * MIN_M / SOM * TAXA).toInt(); val ecoMax = (2 * MAX_M / SOM * TAXA).toInt()
        // perto do celular (menos de 80 cm) o eco é quase todo do próprio corpo do celular e da mão: aprende e tira.
        // mais longe não, senão uma parede parada também sumiria
        val fundo = FloatArray(FAIXAS); val perto = ((0.8 - MIN_M) / (MAX_M - MIN_M) * FAIXAS).toInt()
        var n = 0
        try {
            rec.startRecording()
            while (ligado) {
                var lido = 0
                while (lido < PERIODO && ligado) { val k = rec.read(novo, lido, PERIODO - lido, AudioRecord.READ_BLOCKING); if (k <= 0) break; lido += k }
                System.arraycopy(janela, PERIODO, janela, 0, PERIODO); novo.copyInto(janela, PERIODO)
                // filtro casado: só o trecho útil (até onde caberia um eco do clique da primeira metade)
                val lim = janela.size - CLIQUE
                for (i in 0 until lim) { var s = 0f; for (k in 0 until CLIQUE) s += janela[i + k] * clique[k]; corr[i] = abs(s) }
                // o direto: o maior pico na primeira metade (o eco dele vem depois, dentro da janela)
                var d = 0; for (i in 0 until PERIODO) if (corr[i] > corr[d]) d = i
                val pico = corr[d]; if (pico < 1e-4f) continue
                // envelope por faixa de distância, compensando o espalhamento (eco cai com a distância)
                val faixas = FloatArray(FAIXAS)
                for (i in d + ecoMin until min(lim, d + ecoMax)) {
                    val m = (i - d).toDouble() / TAXA * SOM / 2
                    val f = ((m - MIN_M) / (MAX_M - MIN_M) * FAIXAS).toInt().coerceIn(0, FAIXAS - 1)
                    val v = (corr[i] / pico * m).toFloat()
                    if (v > faixas[f]) faixas[f] = v
                }
                n++
                val a = if (n < 20) 0.3f else 0.02f
                val sb = StringBuilder("window.morcego&&window.morcego(").append(String.format("%.3f", direcao)).append(",[")
                for (f in 0 until FAIXAS) {
                    fundo[f] += (faixas[f] - fundo[f]) * a
                    val v = if (f < perto) max(0f, faixas[f] - fundo[f] * 0.9f) else faixas[f]
                    sb.append((min(1f, sqrt(v) * 2.2f) * 255).toInt()); if (f < FAIXAS - 1) sb.append(',')
                }
                envia(sb.append("])").toString())
            }
        } catch (_: Exception) { } finally { try { rec.stop() } catch (_: Exception) { }; rec.release() }
    }
}
