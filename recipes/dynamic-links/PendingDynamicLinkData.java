package com.google.firebase.dynamiclinks;

// Stand-in for the library firebase-dynamic-links, which ends on 11 January 2027. It has the old name and the old calls, so the
// app's own code stays as it is once the library is taken out of the build file. No server stands behind it.

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;

public final class PendingDynamicLinkData {
    private final Uri link;
    private final long opened = System.currentTimeMillis();

    PendingDynamicLinkData(Uri link) { this.link = link; }

    public Uri getLink() { return link; }
    public int getMinimumAppVersion() { return 0; }
    public long getClickTimestamp() { return opened; }
    public Bundle getExtensions() { return new Bundle(); }
    public Intent getUpdateAppIntent(Context ignored) { return null; }

    public Bundle getUtmParameters() {
        Bundle out = new Bundle();
        if (link.isHierarchical()) for (String key : link.getQueryParameterNames()) if (key.startsWith("utm_")) out.putString(key, link.getQueryParameter(key));
        return out;
    }
}
