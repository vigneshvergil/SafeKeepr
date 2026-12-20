package expo.modules.safekeepautofill

import android.app.Activity
import android.app.KeyguardManager
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.service.autofill.Dataset
import android.view.autofill.AutofillManager
import android.view.autofill.AutofillId
import android.view.autofill.AutofillValue
import android.widget.RemoteViews
import android.widget.Toast
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.activity.result.contract.ActivityResultContracts
import androidx.fragment.app.FragmentActivity
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject

class SafekeepAutofillAuthActivity : FragmentActivity() {
  private val deviceCredentialLauncher = registerForActivityResult(
    ActivityResultContracts.StartActivityForResult()
  ) { result ->
    if (result.resultCode == Activity.RESULT_OK) {
      returnCredential()
    } else {
      cancel()
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (
      Build.VERSION.SDK_INT < Build.VERSION_CODES.R &&
      BiometricManager.from(this).canAuthenticate(
        BiometricManager.Authenticators.BIOMETRIC_STRONG
      ) != BiometricManager.BIOMETRIC_SUCCESS
    ) {
      requestDeviceCredential()
      return
    }

    val prompt = BiometricPrompt(
      this,
      ContextCompat.getMainExecutor(this),
      object : BiometricPrompt.AuthenticationCallback() {
        override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
          returnCredential()
        }

        override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
          if (
            Build.VERSION.SDK_INT < Build.VERSION_CODES.R &&
            errorCode == BiometricPrompt.ERROR_NEGATIVE_BUTTON
          ) {
            requestDeviceCredential()
            return
          }
          setResult(RESULT_CANCELED)
          finish()
        }
      }
    )
    val promptBuilder = BiometricPrompt.PromptInfo.Builder()
      .setTitle("Unlock SafeKeepr")
      .setSubtitle("Authenticate to fill this credential")
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      promptBuilder.setAllowedAuthenticators(
        BiometricManager.Authenticators.BIOMETRIC_STRONG or
          BiometricManager.Authenticators.DEVICE_CREDENTIAL
      )
    } else {
      promptBuilder
        .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
        .setNegativeButtonText("Use device screen lock")
    }
    val promptInfo = promptBuilder.build()
    prompt.authenticate(promptInfo)
  }

  private fun requestDeviceCredential() {
    val keyguardManager = getSystemService(KeyguardManager::class.java)
    val credentialIntent = keyguardManager?.createConfirmDeviceCredentialIntent(
      "Unlock SafeKeepr",
      "Confirm your device screen lock to fill this credential"
    )
    if (credentialIntent == null) {
      Toast.makeText(
        this,
        "Set a secure screen lock on your device to use autofill.",
        Toast.LENGTH_LONG
      ).show()
      cancel()
      return
    }
    deviceCredentialLauncher.launch(credentialIntent)
  }

  private fun returnCredential() {
    try {
      val entries = AutofillVaultStore.read(this)
      val entry = findById(entries, intent.getStringExtra(EXTRA_ENTRY_ID)) ?: return cancel()
      val credential = entry.optJSONArray("credentials")
        ?.let { findById(it, intent.getStringExtra(EXTRA_CREDENTIAL_ID)) }
        ?: return cancel()
      if (credential.optString("kind") != "password") return cancel()

      val usernameId = intent.getParcelableExtra<AutofillId>(EXTRA_USERNAME_ID)
      val passwordId = intent.getParcelableExtra<AutofillId>(EXTRA_PASSWORD_ID)
      if (usernameId == null && passwordId == null) return cancel()

      val label = listOf(entry.optString("title"), entry.optString("username"))
        .filter(String::isNotBlank)
        .joinToString(" · ")
      val presentation = RemoteViews(packageName, android.R.layout.simple_list_item_1).apply {
        setTextViewText(android.R.id.text1, label)
      }
      val dataset = Dataset.Builder(presentation).apply {
        usernameId?.let {
          setValue(it, AutofillValue.forText(entry.optString("username")), presentation)
        }
        passwordId?.let {
          setValue(it, AutofillValue.forText(credential.optString("value")), presentation)
        }
      }.build()
      setResult(
        RESULT_OK,
        Intent().putExtra(AutofillManager.EXTRA_AUTHENTICATION_RESULT, dataset)
      )
      finish()
    } catch (error: Exception) {
      Toast.makeText(
        this,
        error.message ?: "SafeKeepr could not read the autofill credential.",
        Toast.LENGTH_LONG
      ).show()
      cancel()
    }
  }

  private fun findById(values: JSONArray, id: String?): JSONObject? {
    if (id == null) return null
    for (index in 0 until values.length()) {
      val value = values.optJSONObject(index) ?: continue
      if (value.optString("id") == id) return value
    }
    return null
  }

  private fun cancel() {
    setResult(RESULT_CANCELED)
    finish()
  }

  companion object {
    const val EXTRA_ENTRY_ID = "safekeep.autofill.entry-id"
    const val EXTRA_CREDENTIAL_ID = "safekeep.autofill.credential-id"
    const val EXTRA_USERNAME_ID = "safekeep.autofill.username-id"
    const val EXTRA_PASSWORD_ID = "safekeep.autofill.password-id"
  }
}
