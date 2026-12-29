plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "ai.viralflow.phone"
    compileSdk = 34
    defaultConfig {
        applicationId = "ai.viralflow.phone"
        minSdk = 24          // Android 7: works on old customer phones too
        targetSdk = 34
        versionCode = 2
        versionName = "0.2-test"
    }
    // Test builds only: a fixed, public key so a newer test APK installs over the older one.
    // A real release key will live outside git when the app goes to customers.
    signingConfigs {
        create("test") {
            storeFile = file("test-signing.jks"); storePassword = "vftest-public"
            keyAlias = "vftest"; keyPassword = "vftest-public"
        }
    }
    buildTypes { getByName("debug") { isMinifyEnabled = false; signingConfig = signingConfigs.getByName("test") } }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
}
