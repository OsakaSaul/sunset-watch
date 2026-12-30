package com.google.firebase.dynamiclinks;

// Stand-in for the library firebase-dynamic-links, which ends on 11 January 2027. It has the old name and the old calls, so the
// app's own code stays as it is once the library is taken out of the build file. No server stands behind it.

import android.net.Uri;
import java.util.Collections;
import java.util.List;

public final class ShortDynamicLink {
    private final Uri made;

    ShortDynamicLink(Uri made) { this.made = made; }

    /** The new address. It is the deep link itself on your own domain, not a short one. */
    public Uri getShortLink() { return made; }
    public Uri getPreviewLink() { return made; }
    public List<Warning> getWarnings() { return Collections.emptyList(); }

    public interface Warning {
        String getCode();
        String getMessage();
    }

    public @interface Suffix {
        int OPTION_UNSPECIFIED = 0;
        int UNGUESSABLE = 1;
        int SHORT = 2;
    }
}
