// Stand-in for the package firebase_dynamic_links, which ends on 11 January 2027. Same calls, no server behind them: a link
// that opens the app is read through the package app_links, and a "new link" is the deep link itself on a domain of yours.
// What it cannot do: open the right screen after a first installation, make links short, count clicks.
import 'dart:async';

import 'package:app_links/app_links.dart';

/// Your own domain for links, the one that carries assetlinks.json and apple-app-site-association.
/// Empty: every https address that opens the app counts, and new links keep the domain of the deep link.
const String linkDomain = '__LINK_DOMAIN__';

enum ShortDynamicLinkType { short, unguessable }

class DynamicLinkParametersOptions {
  const DynamicLinkParametersOptions({this.shortDynamicLinkPathLength});
  final ShortDynamicLinkPathLength? shortDynamicLinkPathLength;
}

enum ShortDynamicLinkPathLength { unguessable, short }

class AndroidParameters {
  const AndroidParameters({this.fallbackUrl, this.minimumVersion, required this.packageName});
  final Uri? fallbackUrl;
  final int? minimumVersion;
  final String packageName;
}

class IOSParameters {
  const IOSParameters({this.appStoreId, required this.bundleId, this.customScheme, this.fallbackUrl, this.ipadBundleId, this.ipadFallbackUrl, this.minimumVersion});
  final String? appStoreId;
  final String bundleId;
  final String? customScheme;
  final Uri? fallbackUrl;
  final String? ipadBundleId;
  final Uri? ipadFallbackUrl;
  final String? minimumVersion;
}

/// The name in older versions of the package.
typedef IosParameters = IOSParameters;

class GoogleAnalyticsParameters {
  const GoogleAnalyticsParameters({this.campaign, this.content, this.medium, this.source, this.term});
  final String? campaign;
  final String? content;
  final String? medium;
  final String? source;
  final String? term;
}

class ITunesConnectAnalyticsParameters {
  const ITunesConnectAnalyticsParameters({this.affiliateToken, this.campaignToken, this.providerToken});
  final String? affiliateToken;
  final String? campaignToken;
  final String? providerToken;
}

typedef ItunesConnectAnalyticsParameters = ITunesConnectAnalyticsParameters;

class NavigationInfoParameters {
  const NavigationInfoParameters({this.forcedRedirectEnabled});
  final bool? forcedRedirectEnabled;
}

class SocialMetaTagParameters {
  const SocialMetaTagParameters({this.description, this.imageUrl, this.title});
  final String? description;
  final Uri? imageUrl;
  final String? title;
}

class DynamicLinkParameters {
  const DynamicLinkParameters({
    required this.link,
    required this.uriPrefix,
    this.androidParameters,
    this.iosParameters,
    this.googleAnalyticsParameters,
    this.itunesConnectAnalyticsParameters,
    this.navigationInfoParameters,
    this.socialMetaTagParameters,
    this.dynamicLinkParametersOptions,
    this.longDynamicLink,
  });

  final Uri link;
  final String uriPrefix;
  final AndroidParameters? androidParameters;
  final IOSParameters? iosParameters;
  final GoogleAnalyticsParameters? googleAnalyticsParameters;
  final ITunesConnectAnalyticsParameters? itunesConnectAnalyticsParameters;
  final NavigationInfoParameters? navigationInfoParameters;
  final SocialMetaTagParameters? socialMetaTagParameters;
  final DynamicLinkParametersOptions? dynamicLinkParametersOptions;
  final Uri? longDynamicLink;

  Uri _made() {
    final a = googleAnalyticsParameters;
    final utm = <String, String?>{'utm_campaign': a?.campaign, 'utm_source': a?.source, 'utm_medium': a?.medium, 'utm_term': a?.term, 'utm_content': a?.content};
    final more = utm.entries.where((e) => e.value != null && !link.queryParametersAll.containsKey(e.key)).map((e) => '${e.key}=${Uri.encodeQueryComponent(e.value!)}');
    final query = [if (link.query.isNotEmpty) link.query, ...more].join('&');
    final moved = linkDomain.isEmpty ? link : Uri(scheme: 'https', host: linkDomain, path: link.path, query: link.hasQuery ? link.query : null, fragment: link.hasFragment ? link.fragment : null);
    return query.isEmpty ? moved : moved.replace(query: query);
  }

  // Older versions of the package had these calls here.
  Future<Uri> buildUrl() async => _made();
  Future<ShortDynamicLink> buildShortLink() async => ShortDynamicLink._(_made(), ShortDynamicLinkType.short);
}

class ShortDynamicLink {
  const ShortDynamicLink._(this.shortUrl, this.type);
  final Uri shortUrl;
  final ShortDynamicLinkType type;
  Uri get previewLink => shortUrl;
  List<String> get warnings => const [];
}

class PendingDynamicLinkDataAndroid {
  const PendingDynamicLinkDataAndroid({this.clickTimestamp, this.minimumVersion});
  final int? clickTimestamp;
  final int? minimumVersion;
}

class PendingDynamicLinkDataIOS {
  const PendingDynamicLinkDataIOS({this.minimumVersion, this.matchType});
  final String? minimumVersion;
  final Object? matchType;
}

class PendingDynamicLinkData {
  const PendingDynamicLinkData({required this.link, this.android, this.ios, this.utmParameters = const {}});
  final Uri link;
  final PendingDynamicLinkDataAndroid? android;
  final PendingDynamicLinkDataIOS? ios;
  final Map<String, String?> utmParameters;
}

class OnLinkErrorException implements Exception {
  const OnLinkErrorException(this.code, this.message, this.details);
  final String code;
  final String? message;
  final Object? details;
}

class FirebaseDynamicLinks {
  FirebaseDynamicLinks._();
  static final FirebaseDynamicLinks instance = FirebaseDynamicLinks._();
  static FirebaseDynamicLinks instanceFor({Object? app}) => instance;

  final AppLinks _links = AppLinks();
  late final Future<Uri?> _first = _links.getInitialLink();
  bool _firstSeen = false;

  static PendingDynamicLinkData? _received(Uri? uri) {
    if (uri == null || !(uri.isScheme('https') || uri.isScheme('http'))) return null;
    if (linkDomain.isNotEmpty && uri.host != linkDomain) return null;
    final utm = Map<String, String?>.fromEntries(uri.queryParameters.entries.where((e) => e.key.startsWith('utm_')));
    return PendingDynamicLinkData(link: uri, utmParameters: utm);
  }

  /// The link that started the app, or null.
  Future<PendingDynamicLinkData?> getInitialLink() async => _received(await _first);

  Future<PendingDynamicLinkData?> getDynamicLink(Uri url) async => _received(url);

  /// Links that arrive while the app runs. app_links also repeats the first one here; the old package did not, so it is left out.
  late final Stream<PendingDynamicLinkData> _arriving = _links.uriLinkStream.asyncMap((uri) async {
    if (!_firstSeen) {
      _firstSeen = true;
      if (uri == await _first) return null;
    }
    return _received(uri);
  }).where((d) => d != null).cast<PendingDynamicLinkData>();

__ON_LINK__

  Future<Uri> buildLink(DynamicLinkParameters parameters) async => parameters._made();

  Future<ShortDynamicLink> buildShortLink(DynamicLinkParameters parameters, {ShortDynamicLinkType shortLinkType = ShortDynamicLinkType.short}) async =>
      ShortDynamicLink._(parameters._made(), shortLinkType);
}
