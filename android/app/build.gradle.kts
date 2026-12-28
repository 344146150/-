import org.gradle.api.tasks.Sync

plugins {
    id("com.android.application")
}

val webRoot = rootProject.projectDir.parentFile
val syncWebAssets = tasks.register<Sync>("syncWebAssets") {
    from(webRoot) {
        include("index.html")
        include("assets/**")
        include("css/**")
        include("js/**")
    }
    into(layout.buildDirectory.dir("generated/hcfAssets/www"))
}

android {
    namespace = "com.hunaochufang.app"
    compileSdk = 37
    buildFeatures { buildConfig = true }

    defaultConfig {
        applicationId = "com.hunaochufang.app"
        minSdk = 26
        targetSdk = 37
        versionCode = 20
        versionName = "1.1.3"
        val project = providers.environmentVariable("HCF_UPDATE_PROJECT").orNull.orEmpty()
        require(project.isEmpty() || project.matches(Regex("[a-z0-9]{20}")))
        buildConfigField("String", "UPDATE_PROJECT", "\"$project\"")
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    sourceSets {
        getByName("main") {
            assets.srcDir(layout.buildDirectory.dir("generated/hcfAssets"))
        }
    }
}

tasks.configureEach {
    if (name.startsWith("merge") && name.endsWith("Assets")) {
        dependsOn(syncWebAssets)
    }
}

dependencies {
    implementation("androidx.core:core:1.20.0")
}
