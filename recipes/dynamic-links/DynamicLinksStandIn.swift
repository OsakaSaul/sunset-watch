// Stand-in for FirebaseDynamicLinks, which ends on 11 January 2027. Same calls, no server behind them: a universal link that
// opens the app is handed on as it is, and a "new link" is the deep link itself on a domain of yours.
// What it cannot do: open the right screen after a first installation, make links short, count clicks.
import Foundation

/// Your own domain for links, the one that carries apple-app-site-association.
/// Empty: every https address that opens the app counts, and new links keep the domain of the deep link.
let dynamicLinksDomain = "__LINK_DOMAIN__"

enum DLMatchType: UInt { case none = 0, weak, `default`, unique }

final class DynamicLink: NSObject {
    let url: URL?
    let matchType: DLMatchType = .unique
    let minimumAppVersion: String? = nil
    var utmParametersDictionary: [String: Any] {
        guard let url = url, let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems else { return [:] }
        var out: [String: Any] = [:]
        for item in items where item.name.hasPrefix("utm_") { out[item.name] = item.value ?? "" }
        return out
    }
    init(url: URL?) { self.url = url }
}

final class DynamicLinks: NSObject {
    private static let one = DynamicLinks()
    static func dynamicLinks() -> DynamicLinks { return one }
    static func performDiagnostics(completion: ((String, Bool) -> Void)?) { completion?("", false) }

    func matchesShortLinkFormat(_ url: URL) -> Bool { return isOurs(url) }

    func dynamicLink(fromUniversalLink url: URL) -> DynamicLink? { return isOurs(url) ? DynamicLink(url: url) : nil }

    /// The first start after an installation came through here. Nothing brings that link any more.
    func dynamicLink(fromCustomSchemeURL url: URL) -> DynamicLink? { return nil }

    @discardableResult
    func handleUniversalLink(_ url: URL, completion: @escaping (DynamicLink?, Error?) -> Void) -> Bool {
        guard isOurs(url) else { return false }
        DispatchQueue.main.async { completion(DynamicLink(url: url), nil) }
        return true
    }

    func resolveShortLink(_ url: URL, completion: @escaping (URL?, Error?) -> Void) { completion(url, nil) }

    private func isOurs(_ url: URL) -> Bool {
        guard url.scheme == "https" || url.scheme == "http", let host = url.host else { return false }
        return dynamicLinksDomain.isEmpty || host.lowercased() == dynamicLinksDomain
    }
}

// The store addresses and the preview picture were read by Firebase's server. Now the page at the new address does that.
final class DynamicLinkIOSParameters: NSObject {
    var bundleID: String?
    var appStoreID: String?
    var fallbackURL: URL?
    var customScheme: String?
    var iPadBundleID: String?
    var iPadFallbackURL: URL?
    var minimumAppVersion: String?
    init(bundleID: String) { self.bundleID = bundleID }
}

final class DynamicLinkAndroidParameters: NSObject {
    var packageName: String?
    var fallbackURL: URL?
    var minimumVersion: Int = 0
    init(packageName: String) { self.packageName = packageName }
}

final class DynamicLinkGoogleAnalyticsParameters: NSObject {
    var source: String?
    var medium: String?
    var campaign: String?
    var term: String?
    var content: String?
    override init() { super.init() }
    init(source: String, medium: String, campaign: String) {
        self.source = source
        self.medium = medium
        self.campaign = campaign
    }
}

final class DynamicLinkItunesConnectAnalyticsParameters: NSObject {
    var affiliateToken: String?
    var campaignToken: String?
    var providerToken: String?
}

final class DynamicLinkSocialMetaTagParameters: NSObject {
    var title: String?
    var descriptionText: String?
    var imageURL: URL?
}

final class DynamicLinkNavigationInfoParameters: NSObject { var isForcedRedirectEnabled = false }
final class DynamicLinkOtherPlatformParameters: NSObject { var fallbackUrl: URL? }
enum ShortDynamicLinkPathLength: Int { case `default` = 0, short, unguessable }
final class DynamicLinkComponentsOptions: NSObject { var pathLength: ShortDynamicLinkPathLength = .default }

final class DynamicLinkComponents: NSObject {
    var link: URL?
    var domainURIPrefix: String?
    var longDynamicLink: URL?
    var iOSParameters: DynamicLinkIOSParameters?
    var androidParameters: DynamicLinkAndroidParameters?
    var analyticsParameters: DynamicLinkGoogleAnalyticsParameters?
    var iTunesConnectParameters: DynamicLinkItunesConnectAnalyticsParameters?
    var socialMetaTagParameters: DynamicLinkSocialMetaTagParameters?
    var navigationInfoParameters: DynamicLinkNavigationInfoParameters?
    var otherPlatformParameters: DynamicLinkOtherPlatformParameters?
    var options: DynamicLinkComponentsOptions?

    init?(link: URL, domainURIPrefix: String) {
        self.link = link
        self.domainURIPrefix = domainURIPrefix
    }

    /// The new address.
    var url: URL? {
        guard let link = link, var parts = URLComponents(url: link, resolvingAgainstBaseURL: false) else { return nil }
        if !dynamicLinksDomain.isEmpty {
            parts.scheme = "https"
            parts.host = dynamicLinksDomain
            parts.port = nil
        }
        let a = analyticsParameters
        let utm = [("utm_campaign", a?.campaign), ("utm_source", a?.source), ("utm_medium", a?.medium), ("utm_term", a?.term), ("utm_content", a?.content)]
        let have = Set((parts.queryItems ?? []).map { $0.name })
        let more = utm.compactMap { name, value in value.flatMap { have.contains(name) ? nil : URLQueryItem(name: name, value: $0) } }
        if !more.isEmpty { parts.queryItems = (parts.queryItems ?? []) + more }
        return parts.url
    }

    func shorten(completion: @escaping (URL?, [String]?, Error?) -> Void) {
        let made = url
        let failed = NSError(domain: "DynamicLinks", code: 400, userInfo: [NSLocalizedDescriptionKey: "The deep link is not a web address."])
        DispatchQueue.main.async { completion(made, made == nil ? nil : [], made == nil ? failed : nil) }
    }

    static func shortenURL(_ url: URL, options: DynamicLinkComponentsOptions?, completion: @escaping (URL?, [String]?, Error?) -> Void) {
        let deep = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "link" })?.value.flatMap { URL(string: $0) }
        DynamicLinkComponents(link: deep ?? url, domainURIPrefix: "")?.shorten(completion: completion)
    }
}
