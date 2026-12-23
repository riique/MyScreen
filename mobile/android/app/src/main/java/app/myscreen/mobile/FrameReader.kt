package app.myscreen.mobile

import android.graphics.SurfaceTexture
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.GLES11Ext
import android.opengl.GLES20
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Lê a tela virtual como NV12 na memória, o formato que o codificador do WebRTC
 * recebe. A placa de vídeo reduz e converte num passo só; o que volta para a
 * memória já é o quadro final (1,5 byte por pixel).
 *
 * Tudo aqui roda numa thread só, a dona do contexto gráfico.
 */
class FrameReader(private val texture: SurfaceTexture) {
    private val display = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
    private var context = EGL14.EGL_NO_CONTEXT
    private var pbuffer = EGL14.EGL_NO_SURFACE
    private var program = 0
    private val matrix = FloatArray(16)
    private var target = 0 to 0
    private var pixels: ByteBuffer = ByteBuffer.allocateDirect(0)

    init {
        val version = IntArray(2)
        check(EGL14.eglInitialize(display, version, 0, version, 1)) { "a placa de vídeo não abriu" }
        val configs = arrayOfNulls<EGLConfig>(1)
        val wanted = intArrayOf(
            EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT,
            EGL14.EGL_SURFACE_TYPE, EGL14.EGL_PBUFFER_BIT,
            EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8, EGL14.EGL_ALPHA_SIZE, 8,
            EGL14.EGL_NONE,
        )
        check(EGL14.eglChooseConfig(display, wanted, 0, configs, 0, 1, IntArray(1), 0) && configs[0] != null) { "a placa de vídeo não aceita RGBA" }
        context = EGL14.eglCreateContext(display, configs[0], EGL14.EGL_NO_CONTEXT, intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE), 0)
        pbuffer = EGL14.eglCreatePbufferSurface(display, configs[0], intArrayOf(EGL14.EGL_WIDTH, 1, EGL14.EGL_HEIGHT, 1, EGL14.EGL_NONE), 0)
        check(EGL14.eglMakeCurrent(display, pbuffer, pbuffer, context)) { "a placa de vídeo não abriu" }

        val names = IntArray(3)
        GLES20.glGenTextures(2, names, 0)
        GLES20.glGenFramebuffers(1, names, 2)
        texture.attachToGLContext(names[0])
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, names[1])
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_NEAREST)
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_NEAREST)
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)
        GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, names[2])
        GLES20.glFramebufferTexture2D(GLES20.GL_FRAMEBUFFER, GLES20.GL_COLOR_ATTACHMENT0, GLES20.GL_TEXTURE_2D, names[1], 0)

        program = link()
        GLES20.glUseProgram(program)
        // Um triângulo que cobre tudo: o recorte é do viewport.
        val corners = ByteBuffer.allocateDirect(24).order(ByteOrder.nativeOrder()).asFloatBuffer()
        corners.put(floatArrayOf(-1f, -1f, 3f, -1f, -1f, 3f)).position(0)
        val at = GLES20.glGetAttribLocation(program, "at")
        GLES20.glEnableVertexAttribArray(at)
        GLES20.glVertexAttribPointer(at, 2, GLES20.GL_FLOAT, false, 0, corners)
        GLES20.glDisable(GLES20.GL_BLEND)
        GLES20.glDisable(GLES20.GL_DITHER)
    }

    /** Traz para cá o quadro mais novo da tela. */
    fun latch() {
        texture.updateTexImage()
        texture.getTransformMatrix(matrix)
    }

    /** O último quadro trazido, em NV12 de `w`×`h`, a partir de `offset`. `w` é múltiplo de 4 e `h`, de 2. */
    fun read(w: Int, h: Int, out: ByteArray, offset: Int) {
        val rows = h + h / 2
        if (target != w to h) {
            GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
            GLES20.glTexImage2D(GLES20.GL_TEXTURE_2D, 0, GLES20.GL_RGBA, w / 4, rows, 0, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, null)
            check(GLES20.glCheckFramebufferStatus(GLES20.GL_FRAMEBUFFER) == GLES20.GL_FRAMEBUFFER_COMPLETE) {
                "a placa de vídeo não aceita uma tela de ${w}x$h"
            }
            GLES20.glViewport(0, 0, w / 4, rows)
            GLES20.glUniform2f(GLES20.glGetUniformLocation(program, "size"), w.toFloat(), h.toFloat())
            pixels = ByteBuffer.allocateDirect(w * rows)
            target = w to h
        }
        GLES20.glUniformMatrix4fv(GLES20.glGetUniformLocation(program, "place"), 1, false, matrix, 0)
        GLES20.glDrawArrays(GLES20.GL_TRIANGLES, 0, 3)
        pixels.position(0)
        GLES20.glReadPixels(0, 0, w / 4, rows, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, pixels)
        val error = GLES20.glGetError()
        check(error == GLES20.GL_NO_ERROR) { "a placa de vídeo recusou o quadro ($error)" }
        pixels.position(0)
        pixels.get(out, offset, w * rows)
    }

    fun release() {
        EGL14.eglMakeCurrent(display, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
        EGL14.eglDestroySurface(display, pbuffer)
        EGL14.eglDestroyContext(display, context)
        EGL14.eglReleaseThread()
    }

    private fun link(): Int {
        val p = GLES20.glCreateProgram()
        for ((type, source) in listOf(GLES20.GL_VERTEX_SHADER to VERTEX, GLES20.GL_FRAGMENT_SHADER to FRAGMENT)) {
            val shader = GLES20.glCreateShader(type)
            GLES20.glShaderSource(shader, source)
            GLES20.glCompileShader(shader)
            GLES20.glAttachShader(p, shader)
            GLES20.glDeleteShader(shader)
        }
        GLES20.glLinkProgram(p)
        val ok = IntArray(1)
        GLES20.glGetProgramiv(p, GLES20.GL_LINK_STATUS, ok, 0)
        check(ok[0] == GLES20.GL_TRUE) { "a placa de vídeo recusou o conversor: ${GLES20.glGetProgramInfoLog(p)}" }
        return p
    }

    private companion object {
        const val VERTEX = "attribute vec2 at; void main() { gl_Position = vec4(at, 0.0, 1.0); }"

        /**
         * Cada pixel RGBA da saída são 4 bytes do NV12: as linhas de cima levam
         * o brilho (Y) e o terço final, a cor (U e V intercalados, na metade da
         * resolução). BT.601 limitado, o que o WebRTC supõe quando ninguém diz.
         */
        val FRAGMENT = """
            #extension GL_OES_EGL_image_external : require
            precision highp float;
            uniform samplerExternalOES screen;
            uniform mat4 place;
            uniform vec2 size;
            vec3 at(float x, float y) {
                return texture2D(screen, (place * vec4(x / size.x, 1.0 - y / size.y, 0.0, 1.0)).xy).rgb;
            }
            float luma(vec3 c) { return dot(c, vec3(0.2568, 0.5041, 0.0979)) + 0.0627; }
            vec2 chroma(vec3 c) {
                return vec2(dot(c, vec3(-0.1482, -0.2910, 0.4392)), dot(c, vec3(0.4392, -0.3678, -0.0714))) + 0.502;
            }
            void main() {
                float x = floor(gl_FragCoord.x) * 4.0;
                float row = floor(gl_FragCoord.y);
                if (row < size.y) {
                    float y = row + 0.5;
                    gl_FragColor = vec4(luma(at(x + 0.5, y)), luma(at(x + 1.5, y)), luma(at(x + 2.5, y)), luma(at(x + 3.5, y)));
                } else {
                    float y = (row - size.y) * 2.0 + 1.0;
                    gl_FragColor = vec4(chroma(at(x + 1.0, y)), chroma(at(x + 3.0, y)));
                }
            }
        """.trimIndent()
    }
}
