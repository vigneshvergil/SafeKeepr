package expo.modules.safekeepcrypto

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

private const val PBKDF2_ITERATIONS = 600_000
private const val KEY_LENGTH_BYTES = 32
private const val SALT_LENGTH_BYTES = 16

class SafekeepCryptoModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("SafekeepCrypto")

    AsyncFunction("deriveBackupKey") { password: String, saltHex: String ->
      deriveBackupKey(password, saltHex)
    }
  }

  private fun deriveBackupKey(password: String, saltHex: String): String {
    require(saltHex.length == SALT_LENGTH_BYTES * 2) {
      "Backup salt must be 16 bytes."
    }

    val salt = decodeHex(saltHex)
    val passwordBytes = password.toByteArray(Charsets.UTF_8)
    require(passwordBytes.isNotEmpty()) { "Backup password must not be empty." }

    val mac = Mac.getInstance("HmacSHA256")
    mac.init(SecretKeySpec(passwordBytes, "HmacSHA256"))
    val blockInput = ByteArray(salt.size + 4)
    System.arraycopy(salt, 0, blockInput, 0, salt.size)
    val derivedKey = ByteArray(KEY_LENGTH_BYTES)

    try {
      blockInput[salt.size] = 0
      blockInput[salt.size + 1] = 0
      blockInput[salt.size + 2] = 0
      blockInput[salt.size + 3] = 1

      var current = mac.doFinal(blockInput)
      val accumulated = current.copyOf()
      try {
        for (iteration in 1 until PBKDF2_ITERATIONS) {
          val next = mac.doFinal(current)
          current.fill(0)
          current = next
          for (index in accumulated.indices) {
            accumulated[index] =
              (accumulated[index].toInt() xor current[index].toInt()).toByte()
          }
        }
        System.arraycopy(accumulated, 0, derivedKey, 0, KEY_LENGTH_BYTES)
      } finally {
        current.fill(0)
        accumulated.fill(0)
      }

      return derivedKey.joinToString("") { byte ->
        "%02x".format(byte.toInt() and 0xff)
      }
    } finally {
      passwordBytes.fill(0)
      salt.fill(0)
      blockInput.fill(0)
      derivedKey.fill(0)
    }
  }

  private fun decodeHex(value: String): ByteArray =
    ByteArray(value.length / 2) { index ->
      val high = Character.digit(value[index * 2], 16)
      val low = Character.digit(value[index * 2 + 1], 16)
      require(high >= 0 && low >= 0) { "Backup salt is not valid hexadecimal." }
      ((high shl 4) or low).toByte()
    }
}
