$ErrorActionPreference = 'Stop'

$repositoryRoot = Split-Path -Parent $PSScriptRoot
$androidDirectory = Join-Path $repositoryRoot 'android'
$gradleWrapper = Join-Path $androidDirectory 'gradlew.bat'

if (-not (Test-Path $gradleWrapper)) {
  throw 'Android native project is missing. Run npx expo prebuild --platform android first.'
}

$javaHome = $env:JAVA_HOME
if (-not $javaHome -or -not (Test-Path (Join-Path $javaHome 'bin\java.exe'))) {
  $javaHome = Join-Path $env:ProgramFiles 'Android\Android Studio\jbr'
}
if (-not (Test-Path (Join-Path $javaHome 'bin\java.exe'))) {
  throw 'Java was not found. Set JAVA_HOME to Android Studio JBR or a compatible JDK.'
}

$androidSdk = $env:ANDROID_HOME
if (-not $androidSdk -or -not (Test-Path $androidSdk)) {
  $androidSdk = $env:ANDROID_SDK_ROOT
}
if (-not $androidSdk -or -not (Test-Path $androidSdk)) {
  $androidSdk = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
}
if (-not (Test-Path $androidSdk)) {
  throw 'Android SDK was not found. Set ANDROID_HOME to its installation directory.'
}

$env:JAVA_HOME = $javaHome
$env:ANDROID_HOME = $androidSdk
$env:ANDROID_SDK_ROOT = $androidSdk
$env:PATH = (Join-Path $javaHome 'bin') + ';' + $env:PATH

$buildExitCode = 0
Push-Location $androidDirectory
try {
  & '.\gradlew.bat' --no-daemon assembleRelease
  $buildExitCode = $LASTEXITCODE
} finally {
  Pop-Location
}

if ($buildExitCode -ne 0) {
  exit $buildExitCode
}

$apkPath = Join-Path $androidDirectory 'app\build\outputs\apk\release\app-release.apk'
if (-not (Test-Path $apkPath)) {
  throw "Gradle completed but the expected APK was not found: $apkPath"
}

Write-Output "Release-variant APK: $apkPath"
