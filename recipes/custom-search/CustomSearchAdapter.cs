// Stand-in for Google's Custom Search JSON API, which ends on January 1, 2027. Made with scriptsold.com/google-custom-search
// It takes the call you already make, asks the search service you chose, and answers in the old shape (items, title,
// link, snippet, searchInformation, queries), so the rest of your code stays as it is. Any other address passes through.
//
// Settings (environment variables):
//   SEARCH_PROVIDER    agent (Google Agent Search, your own sites) | brave | serpapi | searxng   (now: __WAY__)
//   SEARCH_API_KEY     the key of that service (searxng needs none)
//   SEARCH_PROJECT_ID  agent only: the Google Cloud project
//   SEARCH_APP_ID      agent only: the id of the search app
//   SEARCH_BASE_URL    searxng only: the address of your own instance
//   SEARCH_SITES       optional, not for agent: only these sites, for example "example.com,docs.example.com"
// Not covered, and said out loud: image search (searchType=image). Fields only Google sent, such as pagemap, are missing.
// Needs .NET 6 or newer and nothing from outside.
#nullable disable
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

public static class CustomSearchAdapter
{
    static readonly ConditionalWeakTable<HttpClient, HttpClient> Wrapped = new ConditionalWeakTable<HttpClient, HttpClient>();

    /// <summary>Goes around an HttpClient: CustomSearchAdapter.Wrap(client).GetStringAsync(url).</summary>
    public static HttpClient Wrap(HttpClient client) => Wrapped.GetValue(client, c =>
    {
        var w = new HttpClient(new CustomSearchHandler(new HttpClientHandler())) { BaseAddress = c.BaseAddress, Timeout = c.Timeout };
        foreach (var h in c.DefaultRequestHeaders) w.DefaultRequestHeaders.TryAddWithoutValidation(h.Key, h.Value);
        return w;
    });
}

public class CustomSearchHandler : DelegatingHandler
{
    static readonly Regex Old = new Regex(@"^https?://(www|content|customsearch|content-customsearch)\.googleapis\.com/customsearch/v1(/siterestrict)?/?(\?|$)", RegexOptions.IgnoreCase);
    static readonly Dictionary<string, string[]> Needs = new Dictionary<string, string[]>
    {
        ["agent"] = new[] { "SEARCH_API_KEY", "SEARCH_PROJECT_ID", "SEARCH_APP_ID" }, ["brave"] = new[] { "SEARCH_API_KEY" }, ["serpapi"] = new[] { "SEARCH_API_KEY" }, ["searxng"] = new[] { "SEARCH_BASE_URL" },
    };

    public CustomSearchHandler(HttpMessageHandler inner) : base(inner) { }

    static string Env(string name) => Environment.GetEnvironmentVariable(name) ?? "";

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancel)
    {
        if (request.RequestUri == null || !Old.IsMatch(request.RequestUri.AbsoluteUri)) return await base.SendAsync(request, cancel).ConfigureAwait(false);
        var p = new Dictionary<string, string>();
        foreach (var part in request.RequestUri.Query.TrimStart('?').Split('&', StringSplitOptions.RemoveEmptyEntries))
        {
            var kv = part.Split('=', 2);
            p[WebUtility.UrlDecode(kv[0])] = kv.Length > 1 ? WebUtility.UrlDecode(kv[1]) : "";
        }
        var (status, body) = await Run(p, cancel).ConfigureAwait(false);
        return new HttpResponseMessage((HttpStatusCode)status) { RequestMessage = request, Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json") };
    }

    static (int, JsonObject) Fail(int status, string message) => (status, new JsonObject
    {
        ["error"] = new JsonObject { ["code"] = status, ["message"] = message, ["status"] = "SEARCH_FAILED", ["errors"] = new JsonArray(new JsonObject { ["message"] = message, ["domain"] = "search", ["reason"] = "searchFailed" }) },
    });

    async Task<(int, JsonObject)> Run(Dictionary<string, string> p, CancellationToken cancel)
    {
        var provider = (Env("SEARCH_PROVIDER") is var e && e != "" ? e : "__WAY__").ToLowerInvariant();
        if (!Needs.TryGetValue(provider, out var needs)) return Fail(500, $"SEARCH_PROVIDER is \"{provider}\". Use agent, brave, serpapi or searxng.");
        var missing = needs.Where(k => Env(k) == "").ToList();
        if (missing.Count > 0) return Fail(500, $"Set {string.Join(", ", missing)} for the search service \"{provider}\".");
        if (Get(p, "searchType") != "") return Fail(400, "Image search (searchType) is not covered by this stand-in.");
        if (Get(p, "q") == "") return Fail(400, "Request contains an invalid argument: q is missing.");
        var num = int.TryParse(Get(p, "num"), out var n) && n > 0 ? Math.Min(10, n) : 10;
        var start = int.TryParse(Get(p, "start"), out var s) && s > 0 ? s : 1;
        JsonNode data;
        try
        {
            using var answer = await base.SendAsync(RequestFor(provider, p, num, start), cancel).ConfigureAwait(false);
            if (answer.StatusCode != HttpStatusCode.OK) return Fail((int)answer.StatusCode, $"The search service \"{provider}\" answered {(int)answer.StatusCode}.");
            data = JsonNode.Parse(await answer.Content.ReadAsStringAsync().ConfigureAwait(false));
        }
        catch (HttpRequestException) { return Fail(503, $"The search service \"{provider}\" could not be reached."); }
        catch (System.Text.Json.JsonException) { return Fail(502, $"The search service \"{provider}\" did not answer with JSON."); }
        return (200, OldShape(provider, data, p, num, start));
    }

    static string Get(Dictionary<string, string> p, string name) => p.TryGetValue(name, out var v) ? v : "";

    // The old options that belong in the words of the search.
    static string Words(Dictionary<string, string> p, string provider)
    {
        var q = Get(p, "q");
        if (Get(p, "exactTerms") != "") q += $" \"{p["exactTerms"]}\"";
        if (Get(p, "excludeTerms") != "") q += $" -{p["excludeTerms"]}";
        if (Get(p, "orTerms") != "") q += $" ({string.Join(" OR ", p["orTerms"].Split(' ', StringSplitOptions.RemoveEmptyEntries))})";
        if (provider == "agent") return q.Trim();
        if (Get(p, "fileType") != "") q += $" filetype:{p["fileType"]}";
        var without = Get(p, "siteSearchFilter") == "e";
        if (Get(p, "siteSearch") != "") q += $" {(without ? "-" : "")}site:{p["siteSearch"]}";
        var sites = Env("SEARCH_SITES").Split(',').Select(x => x.Trim()).Where(x => x != "").Select(x => "site:" + x).ToList();
        if (sites.Count > 0 && (without || Get(p, "siteSearch") == "")) q += sites.Count == 1 ? " " + sites[0] : $" ({string.Join(" OR ", sites)})";
        return q.Trim();
    }

    static HttpRequestMessage RequestFor(string provider, Dictionary<string, string> p, int num, int start)
    {
        string key = Env("SEARCH_API_KEY"), q = Words(p, provider);
        var age = Regex.Match(Get(p, "dateRestrict"), @"^([dwmy])(\d*)$");
        string unit = age.Success ? age.Groups[1].Value : "";
        int count = age.Success && age.Groups[2].Value != "" ? int.Parse(age.Groups[2].Value, CultureInfo.InvariantCulture) : 1;
        var l = Regex.Match(Get(p, "lr"), "^lang_([a-z]{2})", RegexOptions.IgnoreCase);
        string lang = l.Success ? l.Groups[1].Value.ToLowerInvariant() : "", safe = Get(p, "safe");
        var s = new List<KeyValuePair<string, string>>();
        void Add(string k, string v) => s.Add(new KeyValuePair<string, string>(k, v));
        HttpRequestMessage Ask(string address)
        {
            var r = new HttpRequestMessage(HttpMethod.Get, address + "?" + string.Join("&", s.Select(x => x.Key + "=" + Uri.EscapeDataString(x.Value))));
            r.Headers.TryAddWithoutValidation("Accept", "application/json");
            return r;
        }
        if (provider == "agent")
        {
            var config = $"projects/{Env("SEARCH_PROJECT_ID")}/locations/global/collections/default_collection/engines/{Env("SEARCH_APP_ID")}/servingConfigs/default_search";
            var filter = new List<string>();
            var site = Get(p, "siteSearch");
            if (site != "" && Get(p, "siteSearchFilter") != "e") filter.Add($"siteSearch:\"{(Regex.IsMatch(site, "^https?:") ? "" : "https://")}{site}\"");
            if (Get(p, "fileType") != "") filter.Add($"fileType:\".{p["fileType"].TrimStart('.')}\"");
            if (Get(p, "lr") != "") filter.Add($"lr:\"{p["lr"]}\"");
            if (Get(p, "cr") != "") filter.Add($"cr:\"{p["cr"]}\"");
            var body = new JsonObject { ["servingConfig"] = config, ["query"] = q, ["pageSize"] = num, ["offset"] = start - 1, ["contentSearchSpec"] = new JsonObject { ["snippetSpec"] = new JsonObject { ["returnSnippet"] = true } } };
            if (filter.Count > 0) body["filter"] = string.Join(" AND ", filter);
            if (safe == "active") body["safeSearch"] = true;
            return new HttpRequestMessage(HttpMethod.Post, $"https://discoveryengine.googleapis.com/v1/{config}:searchLite?key={Uri.EscapeDataString(key)}") { Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json") };
        }
        if (provider == "brave")
        {
            Add("q", q); Add("count", $"{num}"); Add("offset", $"{Math.Min(9, (start - 1) / num)}"); Add("result_filter", "web"); Add("text_decorations", "false");
            if (Get(p, "gl") != "") Add("country", p["gl"].ToUpperInvariant());
            if (lang != "") Add("search_lang", lang);
            if (safe != "") Add("safesearch", safe == "active" ? "strict" : "off");
            if (unit != "")
            {
                var days = count * (unit == "d" ? 1 : unit == "w" ? 7 : unit == "m" ? 31 : 365);
                string Day(DateTime d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
                Add("freshness", days == 1 ? "pd" : days == 7 ? "pw" : days == 31 ? "pm" : days == 365 ? "py" : Day(DateTime.UtcNow.AddDays(-days)) + "to" + Day(DateTime.UtcNow));
            }
            var r = Ask("https://api.search.brave.com/res/v1/web/search");
            r.Headers.TryAddWithoutValidation("X-Subscription-Token", key);
            return r;
        }
        if (provider == "serpapi")
        {
            Add("engine", "google"); Add("q", q);
            if (start > 1) Add("start", $"{start - 1}");
            foreach (var k in new[] { "gl", "hl", "lr", "cr", "safe" }) if (Get(p, k) != "") Add(k, p[k]);
            if (unit != "") Add("tbs", $"qdr:{unit}{count}");
            Add("api_key", key);
            return Ask("https://serpapi.com/search.json");
        }
        Add("q", q); Add("format", "json"); Add("pageno", $"{(start - 1) / 10 + 1}");
        if (lang != "") Add("language", lang);
        if (safe != "") Add("safesearch", safe == "active" ? "2" : "0");
        if (unit != "") Add("time_range", unit == "d" ? "day" : unit == "w" ? "week" : unit == "m" ? "month" : "year");
        return Ask(Env("SEARCH_BASE_URL").TrimEnd('/') + "/search");
    }

    static JsonNode At(JsonNode node, params string[] path)
    {
        foreach (var k in path) node = node is JsonObject o && o.TryGetPropertyValue(k, out var v) ? v : null;
        return node;
    }
    static string Text(JsonNode node) => node is JsonValue v && v.TryGetValue<string>(out var s) ? s : "";
    static long Number(JsonNode node) => node is JsonValue v && v.TryGetValue<long>(out var n) ? n : 0;
    static IEnumerable<JsonNode> Many(JsonNode node) => node as JsonArray ?? Enumerable.Empty<JsonNode>();
    static string Plain(string s) => WebUtility.HtmlDecode(Regex.Replace(s, "<[^>]*>", "")).Replace('\u00a0', ' ');

    // The new answer in the old shape.
    static JsonObject OldShape(string provider, JsonNode data, Dictionary<string, string> p, int num, int start)
    {
        IEnumerable<(string Title, string Link, string Snippet)> rows;
        long total = -1;
        bool more;
        if (provider == "agent")
        {
            rows = Many(At(data, "results")).Select(r => At(r, "document", "derivedStructData")).Select(d => (Text(At(d, "title")), Text(At(d, "link")), Text(At(Many(At(d, "snippets")).FirstOrDefault(), "snippet"))));
            total = Number(At(data, "totalSize"));
            more = Text(At(data, "nextPageToken")) != "";
        }
        else if (provider == "brave")
        {
            rows = Many(At(data, "web", "results")).Select(r => (Text(At(r, "title")), Text(At(r, "url")), Text(At(r, "description"))));
            more = At(data, "query", "more_results_available") is JsonValue v && v.TryGetValue<bool>(out var b) && b;
        }
        else if (provider == "serpapi")
        {
            rows = Many(At(data, "organic_results")).Select(r => (Text(At(r, "title")), Text(At(r, "link")), Text(At(r, "snippet"))));
            total = Number(At(data, "search_information", "total_results"));
            more = Text(At(data, "serpapi_pagination", "next")) != "";
        }
        else
        {
            rows = Many(At(data, "results")).Select(r => (Text(At(r, "title")), Text(At(r, "url")), Text(At(r, "content"))));
            more = rows.Any();
        }
        var found = rows.Where(r => r.Link != "").Take(num).ToList();
        if (total < 0) total = start - 1 + found.Count + (more ? 1 : 0);   // this service does not count all matches
        var sum = total.ToString(CultureInfo.InvariantCulture);
        JsonObject Page(int index, int count) => new JsonObject { ["totalResults"] = sum, ["searchTerms"] = Get(p, "q"), ["count"] = count, ["startIndex"] = index, ["inputEncoding"] = "utf8", ["outputEncoding"] = "utf8", ["safe"] = Get(p, "safe") is var f && f != "" ? f : "off", ["cx"] = Get(p, "cx") };
        var queries = new JsonObject { ["request"] = new JsonArray(Page(start, found.Count)) };
        if (more && found.Count > 0) queries["nextPage"] = new JsonArray(Page(start + num, num));
        var result = new JsonObject
        {
            ["kind"] = "customsearch#search", ["queries"] = queries,
            ["searchInformation"] = new JsonObject { ["searchTime"] = 0, ["formattedSearchTime"] = "0", ["totalResults"] = sum, ["formattedTotalResults"] = total.ToString("N0", CultureInfo.InvariantCulture) },
        };
        var items = new JsonArray();
        foreach (var r in found)
        {
            items.Add(new JsonObject
            {
                ["kind"] = "customsearch#result", ["title"] = Plain(r.Title), ["htmlTitle"] = r.Title, ["link"] = r.Link, ["displayLink"] = Uri.TryCreate(r.Link, UriKind.Absolute, out var u) ? u.Host : "",
                ["snippet"] = Plain(r.Snippet), ["htmlSnippet"] = r.Snippet, ["formattedUrl"] = r.Link,
            });
        }
        if (items.Count > 0) result["items"] = items;   // Google left "items" out when nothing was found
        return result;
    }
}
