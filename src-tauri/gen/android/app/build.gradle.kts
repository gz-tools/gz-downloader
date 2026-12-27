import java.util.Properties
import org.gradle.kotlin.dsl.support.serviceOf
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

android {
    compileSdk = 37
    namespace = "local.urraca.app"
    defaultConfig {
        manifestPlaceholders["usesCleartextTraffic"] = "false"
        applicationId = "local.urraca.app"
        minSdk = 30 // Desde Android 11 se puede guardar en Descargas sin pedir permiso.
        targetSdk = 37
        versionCode = tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
        versionName = tauriProperties.getProperty("tauri.android.versionName", "1.0")
    }
    buildTypes {
        getByName("debug") {
            manifestPlaceholders["usesCleartextTraffic"] = "true"
            isDebuggable = true
            isJniDebuggable = true
            isMinifyEnabled = false
            packaging {
                jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so")
                jniLibs.keepDebugSymbols.add("*/armeabi-v7a/*.so")
                jniLibs.keepDebugSymbols.add("*/x86/*.so")
                jniLibs.keepDebugSymbols.add("*/x86_64/*.so")
            }
        }
        getByName("release") {
            optimization {
               enable = true
            }
            proguardFiles(
                *fileTree(".") {
                  include("**/*.pro")
                  exclude("build/**")
                }.files.toTypedArray()
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    buildFeatures {
        buildConfig = true
    }
    // Android solo deja ejecutar programas desde la carpeta de bibliotecas nativas: hay que
    // extraerlas al instalar en vez de leerlas dentro del APK.
    packaging {
        jniLibs.useLegacyPackaging = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    implementation("org.apache.commons:commons-compress:1.28.0")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

// Python, FFmpeg y QuickJS para Android. De youtubedl-android se sacan solo los programas: su
// código es GPL y no se incluye en la app, que los lanza como procesos aparte.
val engine: Configuration by configurations.creating { isTransitive = false }
dependencies {
    engine("io.github.junkfood02.youtubedl-android:library:0.18.1@aar")
    engine("io.github.junkfood02.youtubedl-android:ffmpeg:0.18.1@aar")
}
val engineDir = layout.buildDirectory.dir("motor")
val unpackEngine by tasks.registering(Sync::class) {
    val archives = serviceOf<ArchiveOperations>()
    from(engine.elements.map { files -> files.map { archives.zipTree(it) } }) {
        include("jni/**")
        eachFile { path = path.removePrefix("jni/") }
        includeEmptyDirs = false
    }
    into(engineDir)
}
android.sourceSets.getByName("main").jniLibs.srcDir(engineDir.get().asFile)
tasks.named("preBuild") { dependsOn(unpackEngine) }

apply(from = file("tauri.build.gradle.kts"))
