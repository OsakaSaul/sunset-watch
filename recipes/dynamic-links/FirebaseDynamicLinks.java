package com.google.firebase.dynamiclinks;

// Stand-in for the library firebase-dynamic-links, which ends on 11 January 2027. It has the old name and the old calls, so the
// app's own code stays as it is once the library is taken out of the build file. No server stands behind it.
// What it cannot do: open the right screen after a first installation, make links short, count clicks.

import android.content.Intent;
import android.net.Uri;
import com.google.android.gms.tasks.Task;
import com.google.android.gms.tasks.Tasks;
import com.google.firebase.FirebaseApp;

public final class FirebaseDynamicLinks {
    private static final FirebaseDynamicLinks ONE = new FirebaseDynamicLinks();

    private FirebaseDynamicLinks() {}

    public static FirebaseDynamicLinks getInstance() { return ONE; }
    public static FirebaseDynamicLinks getInstance(FirebaseApp ignored) { return ONE; }

    /** The link that opened this screen, or a result of null, as before. */
    public Task<PendingDynamicLinkData> getDynamicLink(Intent intent) { return getDynamicLink(intent == null ? null : intent.getData()); }

    public Task<PendingDynamicLinkData> getDynamicLink(Uri link) {
        boolean web = link != null && ("https".equalsIgnoreCase(link.getScheme()) || "http".equalsIgnoreCase(link.getScheme()));
        boolean ours = web && (DynamicLink.LINK_DOMAIN.isEmpty() || DynamicLink.LINK_DOMAIN.equalsIgnoreCase(link.getHost()));
        return Tasks.forResult(ours ? new PendingDynamicLinkData(link) : null);
    }

    public DynamicLink.Builder createDynamicLink() { return new DynamicLink.Builder(); }
}
