import java.util.Properties

plugins {
    id("com.android.application")
}

val appVersion = providers.gradleProperty("myscreen.version").get()
val versionParts = appVersion.split(".").map(String::toInt)

/**
 * Chave de assinatura: `keystore.properties` ao lado deste projeto (fora do
 * git) ou as variáveis MYSCREEN_KEYSTORE_* no CI. O Android só atualiza um app
 * por cima de outro com a MESMA chave: perdê-la obriga todos a reinstalar.
 */
val signing = Properties().apply {
    val file = rootProject.file("keystore.properties")
    if (file.exists()) file.inputStream().use(::load)
}
fun signingValue(key: String, env: String): String? =
    signing.getProperty(key) ?: providers.environmentVariable(env).orNull
val storePath = signingValue("storeFile", "MYSCREEN_KEYSTORE_FILE")

android {
    namespace = "app.myscreen.mobile"
    compileSdk = 37
    buildToolsVersion = "37.0.0"

    defaultConfig {
        applicationId = "app.myscreen.mobile"
        // Android 10: o som do aparelho (AudioPlaybackCapture) nasceu aqui.
        minSdk = 29
        targetSdk = 36
        versionName = appVersion
        versionCode = versionParts[0] * 1_000_000 + versionParts[1] * 1_000 + versionParts[2]
    }

    signingConfigs {
        if (storePath != null) {
            create("release") {
                storeFile = rootProject.file(storePath)
                storePassword = signingValue("storePassword", "MYSCREEN_KEYSTORE_PASSWORD")
                keyAlias = signingValue("keyAlias", "MYSCREEN_KEY_ALIAS")
                keyPassword = signingValue("keyPassword", "MYSCREEN_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".debug"
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            signingConfig = signingConfigs.findByName("release")
        }
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    androidResources {
        // Já vêm comprimidos: comprimir de novo só atrasa a abertura.
        noCompress += "woff2"
    }
}

dependencies {
    implementation("androidx.activity:activity-ktx:1.13.1")
    implementation("androidx.core:core-ktx:1.20.0")
    implementation("androidx.webkit:webkit:1.18.0")
    testImplementation("junit:junit:4.13.2")
}

// A interface é a mesma do app de Windows, compilada por `npm run build:mobile`
// em ../../app. Sem ela o APK abriria numa tela branca.
val checkWeb by tasks.registering {
    val index = layout.projectDirectory.file("src/main/assets/www/index.html").asFile
    doLast {
        check(index.exists()) { "Falta a interface: rode `npm run build:mobile` em app/ antes do Gradle." }
    }
}
tasks.named("preBuild") { dependsOn(checkWeb) }
