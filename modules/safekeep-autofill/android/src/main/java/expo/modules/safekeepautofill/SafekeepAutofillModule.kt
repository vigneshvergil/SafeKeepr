package expo.modules.safekeepautofill

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.view.autofill.AutofillManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class SafekeepAutofillModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("SafekeepAutofill")

    AsyncFunction("syncVault") { entriesJson: String ->
      AutofillVaultStore.write(context, entriesJson)
    }

    AsyncFunction("clearVault") {
      AutofillVaultStore.clear(context)
    }

    AsyncFunction("isEnabled") {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
        false
      } else {
        val manager = context.getSystemService(Context.AUTOFILL_SERVICE) as AutofillManager
        manager.hasEnabledAutofillServices()
      }
    }

    AsyncFunction("openSettings") {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
        throw IllegalStateException("System autofill requires Android 8.0 or later.")
      }
      val intent = Intent(Settings.ACTION_REQUEST_SET_AUTOFILL_SERVICE).apply {
        data = Uri.parse("package:${context.packageName}")
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      context.startActivity(intent)
    }
  }

  private val context: Context
    get() = appContext.reactContext
      ?: throw IllegalStateException("SafeKeepr's Android context is unavailable.")
}
