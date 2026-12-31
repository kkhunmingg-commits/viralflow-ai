plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("com.chaquo.python")
}

android {
    namespace = "ai.viralflow.phone"
    compileSdk = 35
    defaultConfig {
        applicationId = "ai.viralflow.phone"
        minSdk = 24          // Android 7: works on old customer phones too
        targetSdk = 34
        versionCode = 100
        versionName = "1.00-next-test"
        // Python 3.12 has no 32-bit build; every phone sold since about 2017 is 64-bit
        ndk { abiFilters += listOf("arm64-v8a") }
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

// phone_agent.py (workers/phone-usb) runs inside the app: the same posting logic as the laptop.
chaquopy {
    defaultConfig {
        version = "3.12"
        pip { install("pillow"); install("certifi") }
    }
}

dependencies {
    implementation("androidx.media3:media3-transformer:1.5.1")
    implementation("androidx.media3:media3-common:1.5.1")
    implementation("androidx.media3:media3-effect:1.5.1")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20231013")  // AgentUpdateTest: the real org.json on the JVM
}
