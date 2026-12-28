package com.logchka.comfycloud

import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts.StartActivityForResult
import androidx.core.graphics.ColorUtils
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject

private const val HOST = "logchka-comfycloud.static.hf.space"
private const val START_URL = "https://$HOST/index.html"

/** Shows the ComfyCloud page and gives it what WebView lacks: gallery saves, sharing, file picking. */
class MainActivity : ComponentActivity() {
    private lateinit var root: FrameLayout
    private lateinit var web: WebView
    private lateinit var offline: View
    private lateinit var outbox: Outbox

    private var fullscreen: View? = null
    private var fullscreenCallback: WebChromeClient.CustomViewCallback? = null

    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private val filePicker = registerForActivityResult(StartActivityForResult()) { result ->
        fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data))
        fileCallback = null
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        outbox = Outbox(this)
        web = createWebView()
        offline = createOfflineView()
        root = FrameLayout(this).apply {
            addView(web)
            addView(offline)
        }
        setContentView(root)
        setBarColor(getColor(R.color.panel))

        // The page lives between the system bars and above the keyboard.
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val types = WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
            insets.getInsets(types).let { view.setPadding(it.left, it.top, it.right, it.bottom) }
            WindowInsetsCompat.CONSUMED
        }

        onBackPressedDispatcher.addCallback(this) {
            when {
                fullscreen != null -> hideFullscreen()
                web.canGoBack() -> web.goBack() // the page uses history to close its own screens
                else -> moveTaskToBack(true)
            }
        }

        connectBridge()
        web.loadUrl(START_URL)
    }

    override fun onDestroy() {
        root.removeView(web)
        web.destroy()
        outbox.close()
        super.onDestroy()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView() = WebView(this).apply {
        setBackgroundColor(Color.TRANSPARENT) // no white flash before the page paints
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.useWideViewPort = true
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        webViewClient = PageClient()
        webChromeClient = PageChrome()
    }

    private fun createOfflineView() = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        visibility = View.GONE
        isClickable = true // keeps touches away from the page underneath
        setBackgroundColor(getColor(R.color.panel))
        addView(TextView(context).apply {
            setText(R.string.offline_text)
            setTextColor(getColor(R.color.text))
            textSize = 16f
            gravity = Gravity.CENTER
        })
        addView(Button(context).apply {
            setText(R.string.retry)
            setOnClickListener {
                offline.visibility = View.GONE
                web.loadUrl(START_URL)
            }
        }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = (24 * resources.displayMetrics.density).toInt()
        })
    }

    /** Only the ComfyCloud origin gets the bridge; no other page or frame can reach the app. */
    private fun connectBridge() {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) ||
            !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
        ) {
            Toast.makeText(this, R.string.webview_old, Toast.LENGTH_LONG).show()
            return
        }
        val origins = setOf("https://$HOST")
        WebViewCompat.addWebMessageListener(web, "ccNative", origins) { _, message, _, isMainFrame, reply ->
            if (!isMainFrame) return@addWebMessageListener
            val data = JSONObject(message.data ?: return@addWebMessageListener)
            if (data.getString("type") == "theme") {
                runCatching { Color.parseColor(data.getString("color")) }.onSuccess(::setBarColor)
            } else {
                outbox.receive(data, reply)
            }
        }
        val script = assets.open("bridge.js").bufferedReader().use { it.readText() }
        WebViewCompat.addDocumentStartJavaScript(web, script, origins)
    }

    private fun setBarColor(color: Int) {
        root.setBackgroundColor(color)
        val light = ColorUtils.calculateLuminance(color) > 0.5
        WindowCompat.getInsetsController(window, root).apply {
            isAppearanceLightStatusBars = light
            isAppearanceLightNavigationBars = light
        }
    }

    private fun hideFullscreen() {
        val view = fullscreen ?: return
        fullscreen = null
        root.removeView(view)
        WindowCompat.getInsetsController(window, root).show(WindowInsetsCompat.Type.systemBars())
        fullscreenCallback?.onCustomViewHidden()
        fullscreenCallback = null
    }

    private inner class PageClient : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (!request.isForMainFrame || request.url.host == HOST) return false
            if (request.url.scheme == "https") try {
                startActivity(Intent(Intent.ACTION_VIEW, request.url))
            } catch (_: ActivityNotFoundException) {
            }
            return true
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) offline.visibility = View.VISIBLE
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
            if (request.isForMainFrame) offline.visibility = View.VISIBLE
        }

        // Android may kill the page's process when memory runs out; start over instead of crashing.
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            recreate()
            return true
        }
    }

    private inner class PageChrome : WebChromeClient() {
        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            fileCallback?.onReceiveValue(null)
            fileCallback = callback
            try {
                filePicker.launch(params.createIntent())
            } catch (_: ActivityNotFoundException) {
                fileCallback = null
                return false
            }
            return true
        }

        override fun onShowCustomView(view: View, callback: CustomViewCallback) {
            fullscreen = view
            fullscreenCallback = callback
            view.setBackgroundColor(Color.BLACK)
            root.addView(view)
            WindowCompat.getInsetsController(window, root).hide(WindowInsetsCompat.Type.systemBars())
        }

        override fun onHideCustomView() = hideFullscreen()
    }
}
