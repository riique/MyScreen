package app.myscreen.mobile

import android.accessibilityservice.AccessibilityService
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.KeyCharacterMap
import android.view.KeyEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.inputmethod.EditorInfo
import androidx.annotation.RequiresApi

/**
 * Digitação no campo que está com o foco. Do Android 13 em diante o texto entra
 * como o de um teclado; antes disso, troca-se o conteúdo do campo pela API de
 * acessibilidade, que é o que existe.
 */
class KeyInjector(private val service: AccessibilityService) {

    fun text(value: String) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && connection()?.apply { commitText(value, 1, null) } != null) return
        edit { text, start, end -> Edit(text.replaceRange(start, end, value), start + value.length) }
    }

    /** `name` é o nome neutro de `keyLayout.ts`. Devolve se havia o que fazer. */
    fun key(name: String, shift: Boolean, ctrl: Boolean, alt: Boolean): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val c = connection()
            if (c != null) return modern(c, name, shift, ctrl, alt)
            val dpad = when (name) {
                "up" -> AccessibilityService.GLOBAL_ACTION_DPAD_UP
                "down" -> AccessibilityService.GLOBAL_ACTION_DPAD_DOWN
                "left" -> AccessibilityService.GLOBAL_ACTION_DPAD_LEFT
                "right" -> AccessibilityService.GLOBAL_ACTION_DPAD_RIGHT
                "enter" -> AccessibilityService.GLOBAL_ACTION_DPAD_CENTER
                else -> return false
            }
            return service.performGlobalAction(dpad)
        }
        return legacy(name)
    }

    /** Ctrl+C e companhia, pelo menu de edição do próprio campo. */
    fun editing(action: String): Boolean {
        val id = when (action) {
            "copy" -> android.R.id.copy
            "cut" -> android.R.id.cut
            "paste" -> android.R.id.paste
            "selectAll" -> android.R.id.selectAll
            "undo" -> android.R.id.undo
            "redo" -> android.R.id.redo
            else -> return false
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            connection()?.let {
                it.performContextMenuAction(id)
                return true
            }
        }
        val node = focused() ?: return false
        return when (action) {
            "copy" -> node.performAction(AccessibilityNodeInfo.ACTION_COPY)
            "cut" -> node.performAction(AccessibilityNodeInfo.ACTION_CUT)
            "paste" -> node.performAction(AccessibilityNodeInfo.ACTION_PASTE)
            "selectAll" -> select(node, 0, node.text?.length ?: 0)
            else -> false
        }
    }

    @RequiresApi(Build.VERSION_CODES.TIRAMISU)
    private fun connection() = service.inputMethod?.takeIf { it.currentInputStarted }?.currentInputConnection

    @RequiresApi(Build.VERSION_CODES.TIRAMISU)
    private fun modern(
        c: android.accessibilityservice.InputMethod.AccessibilityInputConnection,
        name: String,
        shift: Boolean,
        ctrl: Boolean,
        alt: Boolean,
    ): Boolean {
        if (name == "enter" && !shift && !ctrl) {
            val options = service.inputMethod?.currentInputEditorInfo?.imeOptions ?: 0
            val action = options and EditorInfo.IME_MASK_ACTION
            val hasAction = options and EditorInfo.IME_FLAG_NO_ENTER_ACTION == 0 &&
                action != EditorInfo.IME_ACTION_NONE && action != EditorInfo.IME_ACTION_UNSPECIFIED
            if (hasAction) {
                c.performEditorAction(action)
                return true
            }
        }
        val code = KEY_CODES[name] ?: return false
        var meta = 0
        if (shift) meta = meta or KeyEvent.META_SHIFT_ON or KeyEvent.META_SHIFT_LEFT_ON
        if (ctrl) meta = meta or KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON
        if (alt) meta = meta or KeyEvent.META_ALT_ON or KeyEvent.META_ALT_LEFT_ON
        val now = SystemClock.uptimeMillis()
        for (action in intArrayOf(KeyEvent.ACTION_DOWN, KeyEvent.ACTION_UP)) {
            c.sendKeyEvent(
                KeyEvent(
                    now, now, action, code, 0, meta, KeyCharacterMap.VIRTUAL_KEYBOARD, 0,
                    KeyEvent.FLAG_SOFT_KEYBOARD or KeyEvent.FLAG_KEEP_TOUCH_MODE,
                ),
            )
        }
        return true
    }

    // ------------------------------------------------------------ Android 10 a 12

    private class Edit(val text: String, val cursor: Int)

    private fun focused(): AccessibilityNodeInfo? =
        service.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)?.takeIf { it.isEditable }

    private fun edit(change: (text: String, start: Int, end: Int) -> Edit?): Boolean {
        val node = focused() ?: return false
        // O texto de dica ("Mensagem") não é conteúdo.
        val text = if (node.isShowingHintText) "" else node.text?.toString() ?: ""
        val a = node.textSelectionStart.let { if (it < 0) text.length else it }.coerceAtMost(text.length)
        val b = node.textSelectionEnd.let { if (it < 0) text.length else it }.coerceAtMost(text.length)
        val next = change(text, minOf(a, b), maxOf(a, b)) ?: return false
        val args = Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, next.text)
        }
        if (next.text != text && !node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)) return false
        return select(node, next.cursor, next.cursor)
    }

    private fun select(node: AccessibilityNodeInfo, start: Int, end: Int): Boolean = node.performAction(
        AccessibilityNodeInfo.ACTION_SET_SELECTION,
        Bundle().apply {
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, start)
            putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, end)
        },
    )

    private fun legacy(name: String): Boolean = when (name) {
        "enter" -> {
            val node = focused()
            when {
                node == null -> false
                !node.isMultiLine && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R ->
                    node.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id)
                else -> edit { t, s, e -> Edit(t.replaceRange(s, e, "\n"), s + 1) }
            }
        }
        "backspace" -> edit { t, s, e ->
            if (s != e) Edit(t.removeRange(s, e), s)
            else if (s > 0) t.offsetByCodePoints(s, -1).let { Edit(t.removeRange(it, s), it) } else null
        }
        "delete" -> edit { t, s, e ->
            if (s != e) Edit(t.removeRange(s, e), s)
            else if (s < t.length) Edit(t.removeRange(s, t.offsetByCodePoints(s, 1)), s) else null
        }
        "left" -> edit { t, s, e -> Edit(t, if (s != e) s else maxOf(0, s - 1)) }
        "right" -> edit { t, s, e -> Edit(t, if (s != e) e else minOf(t.length, e + 1)) }
        "home" -> edit { t, _, _ -> Edit(t, 0) }
        "end" -> edit { t, _, _ -> Edit(t, t.length) }
        "tab" -> edit { t, s, e -> Edit(t.replaceRange(s, e, "\t"), s + 1) }
        else -> false
    }

    private companion object {
        val KEY_CODES = mapOf(
            "enter" to KeyEvent.KEYCODE_ENTER,
            "backspace" to KeyEvent.KEYCODE_DEL,
            "delete" to KeyEvent.KEYCODE_FORWARD_DEL,
            "tab" to KeyEvent.KEYCODE_TAB,
            "up" to KeyEvent.KEYCODE_DPAD_UP,
            "down" to KeyEvent.KEYCODE_DPAD_DOWN,
            "left" to KeyEvent.KEYCODE_DPAD_LEFT,
            "right" to KeyEvent.KEYCODE_DPAD_RIGHT,
            "home" to KeyEvent.KEYCODE_MOVE_HOME,
            "end" to KeyEvent.KEYCODE_MOVE_END,
            "pageUp" to KeyEvent.KEYCODE_PAGE_UP,
            "pageDown" to KeyEvent.KEYCODE_PAGE_DOWN,
        )
    }
}
