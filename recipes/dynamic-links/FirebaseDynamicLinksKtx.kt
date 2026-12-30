package __KTX_PACKAGE__

// Stand-in for the Kotlin calls of firebase-dynamic-links, which ends on 11 January 2027: Firebase.dynamicLinks.shortLinkAsync { ... }
// and the parameter blocks, under their old names. The work is done by the Java classes beside it.

import android.net.Uri
import com.google.android.gms.tasks.Task
import com.google.firebase.dynamiclinks.DynamicLink
import com.google.firebase.dynamiclinks.FirebaseDynamicLinks
import com.google.firebase.dynamiclinks.PendingDynamicLinkData
import com.google.firebase.dynamiclinks.ShortDynamicLink
import __FIREBASE_OBJECT__

val Firebase.dynamicLinks: FirebaseDynamicLinks
    get() = FirebaseDynamicLinks.getInstance()

fun FirebaseDynamicLinks.dynamicLink(init: DynamicLink.Builder.() -> Unit): DynamicLink =
    createDynamicLink().apply(init).buildDynamicLink()

fun FirebaseDynamicLinks.shortLinkAsync(init: DynamicLink.Builder.() -> Unit): Task<ShortDynamicLink> =
    createDynamicLink().apply(init).buildShortDynamicLink()

fun FirebaseDynamicLinks.shortLinkAsync(suffix: Int, init: DynamicLink.Builder.() -> Unit): Task<ShortDynamicLink> =
    createDynamicLink().apply(init).buildShortDynamicLink(suffix)

fun DynamicLink.Builder.androidParameters(init: DynamicLink.AndroidParameters.Builder.() -> Unit) {
    setAndroidParameters(DynamicLink.AndroidParameters.Builder().apply(init).build())
}

fun DynamicLink.Builder.androidParameters(packageName: String, init: DynamicLink.AndroidParameters.Builder.() -> Unit) {
    setAndroidParameters(DynamicLink.AndroidParameters.Builder(packageName).apply(init).build())
}

fun DynamicLink.Builder.iosParameters(bundleId: String, init: DynamicLink.IosParameters.Builder.() -> Unit) {
    setIosParameters(DynamicLink.IosParameters.Builder(bundleId).apply(init).build())
}

fun DynamicLink.Builder.googleAnalyticsParameters(init: DynamicLink.GoogleAnalyticsParameters.Builder.() -> Unit) {
    setGoogleAnalyticsParameters(DynamicLink.GoogleAnalyticsParameters.Builder().apply(init).build())
}

fun DynamicLink.Builder.googleAnalyticsParameters(source: String, medium: String, campaign: String, init: DynamicLink.GoogleAnalyticsParameters.Builder.() -> Unit) {
    setGoogleAnalyticsParameters(DynamicLink.GoogleAnalyticsParameters.Builder(source, medium, campaign).apply(init).build())
}

fun DynamicLink.Builder.itunesConnectAnalyticsParameters(init: DynamicLink.ItunesConnectAnalyticsParameters.Builder.() -> Unit) {
    setItunesConnectAnalyticsParameters(DynamicLink.ItunesConnectAnalyticsParameters.Builder().apply(init).build())
}

fun DynamicLink.Builder.navigationInfoParameters(init: DynamicLink.NavigationInfoParameters.Builder.() -> Unit) {
    setNavigationInfoParameters(DynamicLink.NavigationInfoParameters.Builder().apply(init).build())
}

fun DynamicLink.Builder.socialMetaTagParameters(init: DynamicLink.SocialMetaTagParameters.Builder.() -> Unit) {
    setSocialMetaTagParameters(DynamicLink.SocialMetaTagParameters.Builder().apply(init).build())
}

operator fun ShortDynamicLink.component1(): Uri? = shortLink
operator fun ShortDynamicLink.component2(): Uri? = previewLink
operator fun ShortDynamicLink.component3(): List<ShortDynamicLink.Warning> = warnings

operator fun PendingDynamicLinkData.component1(): Uri? = link
operator fun PendingDynamicLinkData.component2(): Int = minimumAppVersion
operator fun PendingDynamicLinkData.component3(): Long = clickTimestamp
