package expo.modules.safekeepautofill

import android.app.PendingIntent
import android.app.assist.AssistStructure
import android.content.Intent
import android.service.autofill.AutofillService
import android.service.autofill.Dataset
import android.service.autofill.FillCallback
import android.service.autofill.FillRequest
import android.service.autofill.FillResponse
import android.view.View
import android.view.View.AUTOFILL_HINT_EMAIL_ADDRESS
import android.view.View.AUTOFILL_HINT_USERNAME
import android.view.View.AUTOFILL_HINT_PASSWORD
import android.view.autofill.AutofillId
import android.widget.RemoteViews
import android.net.Uri
import android.text.InputType
import org.json.JSONArray
import org.json.JSONObject

class SafekeepAutofillService : AutofillService() {
  override fun onFillRequest(
    request: FillRequest,
    cancellationSignal: android.os.CancellationSignal,
    callback: FillCallback
  ) {
    try {
      val structure = request.fillContexts.lastOrNull()?.structure
      if (structure == null || cancellationSignal.isCanceled) {
        callback.onSuccess(null)
        return
      }

      val fields = AutofillFields()
      val domains = mutableSetOf<String>()
      for (index in 0 until structure.windowNodeCount) {
        collectFields(structure.getWindowNodeAt(index).rootViewNode, fields, domains)
      }
      if (fields.usernameId == null && fields.passwordId == null) {
        callback.onSuccess(null)
        return
      }

      val entries = AutofillVaultStore.read(this)
      val packageName = structure.activityComponent?.packageName.orEmpty()
      val datasets = matchingCredentials(entries, packageName, domains)
        .mapNotNull { match -> createAuthenticatedDataset(match, fields) }
      val response = if (datasets.isEmpty()) {
        null
      } else {
        FillResponse.Builder().apply {
          datasets.forEach { addDataset(it) }
        }.build()
      }
      callback.onSuccess(response)
    } catch (error: Exception) {
      callback.onFailure(error.message ?: "SafeKeepr could not prepare autofill.")
    }
  }

  override fun onSaveRequest(
    request: android.service.autofill.SaveRequest,
    callback: android.service.autofill.SaveCallback
  ) {
    callback.onFailure("SafeKeepr does not yet save credentials from autofill.")
  }

  private fun collectFields(
    node: AssistStructure.ViewNode,
    fields: AutofillFields,
    domains: MutableSet<String>
  ) {
    node.webDomain?.let { normalizeDomain(it)?.let(domains::add) }
    val id = node.autofillId
    if (id != null) {
      val hints = node.autofillHints?.toList().orEmpty()
      val inputType = node.inputType
      val variation = inputType and InputType.TYPE_MASK_VARIATION
      val passwordLike = hints.any {
        it.equals(AUTOFILL_HINT_PASSWORD, ignoreCase = true) ||
          it.equals("newPassword", ignoreCase = true)
      } || variation == InputType.TYPE_TEXT_VARIATION_PASSWORD ||
        variation == InputType.TYPE_TEXT_VARIATION_WEB_PASSWORD ||
        variation == InputType.TYPE_NUMBER_VARIATION_PASSWORD

      if (
        fields.usernameId == null &&
        hints.any {
          it.equals(AUTOFILL_HINT_USERNAME, ignoreCase = true) ||
            it.equals(AUTOFILL_HINT_EMAIL_ADDRESS, ignoreCase = true)
        }
      ) {
        fields.usernameId = id
      } else if (fields.usernameId == null && node.isFocused && !passwordLike) {
        fields.usernameId = id
      }
      if (fields.passwordId == null && passwordLike) {
        fields.passwordId = id
      }
    }

    for (index in 0 until node.childCount) {
      collectFields(node.getChildAt(index), fields, domains)
    }
  }

  private fun matchingCredentials(
    entries: JSONArray,
    packageName: String,
    domains: Set<String>
  ): List<AutofillMatch> {
    val matches = mutableListOf<AutofillMatch>()
    for (entryIndex in 0 until entries.length()) {
      val entry = entries.optJSONObject(entryIndex) ?: continue
      val kind = entry.optString("kind")
      val website = entry.optString("website")
      val entryDomain = normalizeDomain(website)
      val domainMatch = entryDomain != null && domains.any { domainMatches(it, entryDomain) }
      val appMatch = kind == "app" && (
        entry.optJSONArray("details").any { detailValue ->
          val detail = detailValue as? JSONObject ?: return@any false
          val label = detail.optString("label").trim().lowercase()
          label in setOf("android package", "package name", "android app id") &&
            detail.optString("value").trim() == packageName
        }
      )
      val websiteMatch = kind == "website" && domainMatch
      if (!domainMatch && !appMatch && !websiteMatch) continue

      val credentials = entry.optJSONArray("credentials") ?: continue
      for (credentialIndex in 0 until credentials.length()) {
        val credential = credentials.optJSONObject(credentialIndex) ?: continue
        if (credential.optString("kind") != "password") continue
        val password = credential.optString("value")
        if (password.isEmpty()) continue
        matches.add(
          AutofillMatch(
            entryId = entry.optString("id"),
            credentialId = credential.optString("id"),
            title = entry.optString("title"),
            username = entry.optString("username"),
            credentialLabel = credential.optString("label"),
          )
        )
      }
    }
    return matches
  }

  private fun createAuthenticatedDataset(
    match: AutofillMatch,
    fields: AutofillFields
  ): Dataset? {
    if (fields.usernameId == null && fields.passwordId == null) return null
    val intent = Intent(this, SafekeepAutofillAuthActivity::class.java).apply {
      putExtra(SafekeepAutofillAuthActivity.EXTRA_ENTRY_ID, match.entryId)
      putExtra(SafekeepAutofillAuthActivity.EXTRA_CREDENTIAL_ID, match.credentialId)
      putExtra(SafekeepAutofillAuthActivity.EXTRA_USERNAME_ID, fields.usernameId)
      putExtra(SafekeepAutofillAuthActivity.EXTRA_PASSWORD_ID, fields.passwordId)
    }
    val pendingIntent = PendingIntent.getActivity(
      this,
      (match.entryId + match.credentialId).hashCode(),
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    val presentation = RemoteViews(packageName, android.R.layout.simple_list_item_1).apply {
      setTextViewText(
        android.R.id.text1,
        listOf(match.title, match.username, match.credentialLabel)
          .filter(String::isNotBlank)
          .joinToString(" · ")
      )
    }
    val builder = Dataset.Builder(presentation)
    fields.usernameId?.let { builder.setValue(it, null, presentation) }
    fields.passwordId?.let { builder.setValue(it, null, presentation) }
    return builder
      .setAuthentication(pendingIntent.intentSender)
      .build()
  }

  private fun normalizeDomain(value: String): String? {
    val trimmed = value.trim().lowercase()
    if (trimmed.isEmpty()) return null
    val uri = Uri.parse(if (trimmed.contains("://")) trimmed else "https://$trimmed")
    return uri.host?.trimEnd('.')?.takeIf(String::isNotEmpty)
  }

  private fun domainMatches(requestDomain: String, entryDomain: String): Boolean =
    requestDomain == entryDomain || requestDomain.endsWith(".$entryDomain")
}

private data class AutofillFields(
  var usernameId: AutofillId? = null,
  var passwordId: AutofillId? = null
)

private data class AutofillMatch(
  val entryId: String,
  val credentialId: String,
  val title: String,
  val username: String,
  val credentialLabel: String
)

private inline fun JSONArray?.any(predicate: (Any?) -> Boolean): Boolean {
  if (this == null) return false
  for (index in 0 until length()) {
    if (predicate(opt(index))) return true
  }
  return false
}
