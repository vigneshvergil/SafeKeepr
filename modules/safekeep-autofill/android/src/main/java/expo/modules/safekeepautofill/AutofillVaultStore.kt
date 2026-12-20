package expo.modules.safekeepautofill

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import org.json.JSONArray
import java.io.File
import java.io.IOException
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal object AutofillVaultStore {
  private const val KEY_ALIAS = "safekeep.autofill.vault.v1"
  private const val FILE_NAME = "safekeep-autofill-vault.enc"
  private const val IV_LENGTH = 12
  private const val TAG_LENGTH_BITS = 128
  private const val MAX_FILE_SIZE = 10 * 1024 * 1024

  fun write(context: Context, entriesJson: String) {
    val entries = JSONArray(entriesJson)
    val plaintext = entries.toString().toByteArray(Charsets.UTF_8)
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
    val encrypted = cipher.doFinal(plaintext)
    val output = cipher.iv + encrypted
    if (output.size > MAX_FILE_SIZE) {
      throw IllegalArgumentException("The autofill vault exceeds the 10 MB limit.")
    }

    val file = AtomicFile(File(context.filesDir, FILE_NAME))
    val stream = file.startWrite()
    try {
      stream.write(output)
      file.finishWrite(stream)
    } catch (error: IOException) {
      file.failWrite(stream)
      throw error
    }
  }

  fun read(context: Context): JSONArray {
    val file = AtomicFile(File(context.filesDir, FILE_NAME))
    val contents = file.openRead().use { input ->
      if (input.available() > MAX_FILE_SIZE) {
        throw IllegalStateException("The autofill vault exceeds the 10 MB limit.")
      }
      input.readBytes()
    }
    if (contents.size <= IV_LENGTH) {
      throw IllegalStateException("The encrypted autofill vault is malformed.")
    }
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(
      Cipher.DECRYPT_MODE,
      getOrCreateKey(),
      GCMParameterSpec(TAG_LENGTH_BITS, contents.copyOfRange(0, IV_LENGTH))
    )
    val plaintext = cipher.doFinal(contents.copyOfRange(IV_LENGTH, contents.size))
    return JSONArray(String(plaintext, Charsets.UTF_8))
  }

  fun clear(context: Context) {
    val file = File(context.filesDir, FILE_NAME)
    AtomicFile(file).delete()
    if (file.exists()) {
      throw IllegalStateException("Could not clear the encrypted autofill vault.")
    }
    val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    if (keyStore.containsAlias(KEY_ALIAS)) {
      keyStore.deleteEntry(KEY_ALIAS)
    }
  }

  private fun getOrCreateKey(): SecretKey {
    val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    val existing = keyStore.getKey(KEY_ALIAS, null) as? SecretKey
    if (existing != null) return existing

    val generator = KeyGenerator.getInstance(
      KeyProperties.KEY_ALGORITHM_AES,
      "AndroidKeyStore"
    )
    generator.init(
      KeyGenParameterSpec.Builder(
        KEY_ALIAS,
        KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
      )
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setRandomizedEncryptionRequired(true)
        .build()
    )
    return generator.generateKey()
  }
}
