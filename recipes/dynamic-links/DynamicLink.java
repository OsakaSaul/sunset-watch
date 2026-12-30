package com.google.firebase.dynamiclinks;

// Stand-in for the library firebase-dynamic-links, which ends on 11 January 2027. It has the old name and the old calls, so the
// app's own code stays as it is once the library is taken out of the build file. No server stands behind it.
// FirebaseDynamicLinks.java beside it reads the link that opened the app and makes new ones.

import android.net.Uri;
import java.util.LinkedHashMap;
import java.util.Map;

public final class DynamicLink {
    /** Your own domain for links, the one that carries assetlinks.json. Empty: the domain of the deep link stays. */
    public static final String LINK_DOMAIN = "__LINK_DOMAIN__";

    private final Uri uri;

    DynamicLink(Uri uri) { this.uri = uri; }

    public Uri getUri() { return uri; }

    static Uri moved(Uri link, Map<String, String> utm) {
        if (link == null || link.getHost() == null) throw new IllegalArgumentException("A dynamic link needs a deep link (setLink).");
        Uri.Builder b = link.buildUpon();
        if (!LINK_DOMAIN.isEmpty()) b.scheme("https").encodedAuthority(LINK_DOMAIN);
        if (link.isHierarchical()) for (Map.Entry<String, String> e : utm.entrySet()) if (link.getQueryParameter(e.getKey()) == null) b.appendQueryParameter(e.getKey(), e.getValue());
        return b.build();
    }

    public static final class Builder {
        private Uri link;
        private Uri longLink;
        private final Map<String, String> utm = new LinkedHashMap<>();

        public Builder setLink(Uri value) { link = value; return this; }
        public Builder setLongLink(Uri value) { longLink = value; return this; }
        public Uri getLink() { return link; }
        public Uri getLongLink() { return longLink; }
        // The prefix, the store addresses and the preview picture were read by Firebase's server. Now the page at the new address does that.
        public Builder setDomainUriPrefix(String ignored) { return this; }
        public Builder setDynamicLinkDomain(String ignored) { return this; }
        public String getDomainUriPrefix() { return LINK_DOMAIN.isEmpty() ? "" : "https://" + LINK_DOMAIN; }
        public Builder setAndroidParameters(AndroidParameters ignored) { return this; }
        public Builder setIosParameters(IosParameters ignored) { return this; }
        public Builder setItunesConnectAnalyticsParameters(ItunesConnectAnalyticsParameters ignored) { return this; }
        public Builder setNavigationInfoParameters(NavigationInfoParameters ignored) { return this; }
        public Builder setSocialMetaTagParameters(SocialMetaTagParameters ignored) { return this; }
        public Builder setGoogleAnalyticsParameters(GoogleAnalyticsParameters value) { utm.putAll(value.utm); return this; }

        public DynamicLink buildDynamicLink() {
            Uri from = link;
            if (longLink != null && longLink.getQueryParameter("link") != null) from = Uri.parse(longLink.getQueryParameter("link"));
            return new DynamicLink(moved(from, utm));
        }

        public com.google.android.gms.tasks.Task<ShortDynamicLink> buildShortDynamicLink() { return buildShortDynamicLink(0); }

        public com.google.android.gms.tasks.Task<ShortDynamicLink> buildShortDynamicLink(int suffix) {
            try {
                final Uri made = buildDynamicLink().getUri();
                return com.google.android.gms.tasks.Tasks.forResult(new ShortDynamicLink(made));
            } catch (IllegalArgumentException e) {
                return com.google.android.gms.tasks.Tasks.forException(e);
            }
        }
    }

    public static final class AndroidParameters {
        private AndroidParameters() {}
        public static final class Builder {
            private int minimumVersion;
            private Uri fallbackUrl = Uri.EMPTY;
            public Builder() {}
            public Builder(String packageName) {}
            public Builder setFallbackUrl(Uri value) { fallbackUrl = value; return this; }
            public Uri getFallbackUrl() { return fallbackUrl; }
            public Builder setMinimumVersion(int value) { minimumVersion = value; return this; }
            public int getMinimumVersion() { return minimumVersion; }
            public AndroidParameters build() { return new AndroidParameters(); }
        }
    }

    public static final class IosParameters {
        private IosParameters() {}
        public static final class Builder {
            private String appStoreId = "";
            private String customScheme = "";
            private String ipadBundleId = "";
            private String minimumVersion = "";
            public Builder(String bundleId) {}
            public Builder setAppStoreId(String value) { appStoreId = value; return this; }
            public String getAppStoreId() { return appStoreId; }
            public Builder setCustomScheme(String value) { customScheme = value; return this; }
            public String getCustomScheme() { return customScheme; }
            public Builder setFallbackUrl(Uri ignored) { return this; }
            public Builder setIpadBundleId(String value) { ipadBundleId = value; return this; }
            public String getIpadBundleId() { return ipadBundleId; }
            public Builder setIpadFallbackUrl(Uri ignored) { return this; }
            public Builder setMinimumVersion(String value) { minimumVersion = value; return this; }
            public String getMinimumVersion() { return minimumVersion; }
            public IosParameters build() { return new IosParameters(); }
        }
    }

    public static final class GoogleAnalyticsParameters {
        final Map<String, String> utm;
        private GoogleAnalyticsParameters(Map<String, String> utm) { this.utm = utm; }
        public static final class Builder {
            private final Map<String, String> utm = new LinkedHashMap<>();
            public Builder() {}
            public Builder(String source, String medium, String campaign) { setSource(source); setMedium(medium); setCampaign(campaign); }
            private Builder put(String key, String value) { if (value != null && !value.isEmpty()) utm.put(key, value); return this; }
            private String get(String key) { String v = utm.get(key); return v == null ? "" : v; }
            public Builder setSource(String value) { return put("utm_source", value); }
            public String getSource() { return get("utm_source"); }
            public Builder setMedium(String value) { return put("utm_medium", value); }
            public String getMedium() { return get("utm_medium"); }
            public Builder setCampaign(String value) { return put("utm_campaign", value); }
            public String getCampaign() { return get("utm_campaign"); }
            public Builder setTerm(String value) { return put("utm_term", value); }
            public String getTerm() { return get("utm_term"); }
            public Builder setContent(String value) { return put("utm_content", value); }
            public String getContent() { return get("utm_content"); }
            public GoogleAnalyticsParameters build() { return new GoogleAnalyticsParameters(utm); }
        }
    }

    public static final class ItunesConnectAnalyticsParameters {
        private ItunesConnectAnalyticsParameters() {}
        public static final class Builder {
            private String providerToken = "";
            private String affiliateToken = "";
            private String campaignToken = "";
            public Builder setProviderToken(String value) { providerToken = value; return this; }
            public String getProviderToken() { return providerToken; }
            public Builder setAffiliateToken(String value) { affiliateToken = value; return this; }
            public String getAffiliateToken() { return affiliateToken; }
            public Builder setCampaignToken(String value) { campaignToken = value; return this; }
            public String getCampaignToken() { return campaignToken; }
            public ItunesConnectAnalyticsParameters build() { return new ItunesConnectAnalyticsParameters(); }
        }
    }

    public static final class NavigationInfoParameters {
        private NavigationInfoParameters() {}
        public static final class Builder {
            private boolean forced;
            public Builder setForcedRedirectEnabled(boolean value) { forced = value; return this; }
            public boolean getForcedRedirectEnabled() { return forced; }
            public NavigationInfoParameters build() { return new NavigationInfoParameters(); }
        }
    }

    public static final class SocialMetaTagParameters {
        private SocialMetaTagParameters() {}
        public static final class Builder {
            private String title = "";
            private String description = "";
            private Uri imageUrl = Uri.EMPTY;
            public Builder setTitle(String value) { title = value; return this; }
            public String getTitle() { return title; }
            public Builder setDescription(String value) { description = value; return this; }
            public String getDescription() { return description; }
            public Builder setImageUrl(Uri value) { imageUrl = value; return this; }
            public Uri getImageUrl() { return imageUrl; }
            public SocialMetaTagParameters build() { return new SocialMetaTagParameters(); }
        }
    }
}
