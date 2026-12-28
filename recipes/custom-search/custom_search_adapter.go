// Stand-in for Google's Custom Search JSON API, which ends on January 1, 2027. Made with scriptsold.com/google-custom-search
// It takes the call you already make, asks the search service you chose, and answers in the old shape (items, title,
// link, snippet, searchInformation, queries), so the rest of your code stays as it is. Any other address passes through.
//
// Settings (environment variables):
//
//	SEARCH_PROVIDER    agent (Google Agent Search, your own sites) | brave | serpapi | searxng   (now: __WAY__)
//	SEARCH_API_KEY     the key of that service (searxng needs none)
//	SEARCH_PROJECT_ID  agent only: the Google Cloud project
//	SEARCH_APP_ID      agent only: the id of the search app
//	SEARCH_BASE_URL    searxng only: the address of your own instance
//	SEARCH_SITES       optional, not for agent: only these sites, for example "example.com,docs.example.com"
//
// Not covered, and said out loud: image search (searchType=image). Fields only Google sent, such as pagemap, are missing.
// Needs Go 1.18 or newer and nothing from outside.

package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"html"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var (
	customSearchOld  = regexp.MustCompile(`(?i)^https?://(www|content|customsearch|content-customsearch)\.googleapis\.com/customsearch/v1(/siterestrict)?/?(\?|$)`)
	customSearchTags = regexp.MustCompile(`<[^>]*>`)
	customSearchAge  = regexp.MustCompile(`^([dwmy])(\d*)$`)
	customSearchLang = regexp.MustCompile(`(?i)^lang_([a-z]{2})`)
	customSearchNeed = map[string][]string{"agent": {"SEARCH_API_KEY", "SEARCH_PROJECT_ID", "SEARCH_APP_ID"}, "brave": {"SEARCH_API_KEY"}, "serpapi": {"SEARCH_API_KEY"}, "searxng": {"SEARCH_BASE_URL"}}
)

type customSearchTransport struct{ next http.RoundTripper }

// customSearchWrap goes around an http.Client: customSearchWrap(http.DefaultClient).Get(url). nil makes a new one.
func customSearchWrap(client any) *http.Client {
	c := http.Client{}
	switch v := client.(type) {
	case *http.Client:
		if v != nil {
			c = *v
		}
	case http.Client:
		c = v
	}
	if _, done := c.Transport.(customSearchTransport); !done {
		c.Transport = customSearchTransport{c.Transport}
	}
	return &c
}

func (t customSearchTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	next := t.next
	if next == nil {
		next = http.DefaultTransport
	}
	if !customSearchOld.MatchString(req.URL.String()) {
		return next.RoundTrip(req)
	}
	status, data := customSearchRun(req, next)
	text, err := json.Marshal(data)
	if err != nil {
		return nil, err
	}
	return &http.Response{
		Status: fmt.Sprintf("%d %s", status, http.StatusText(status)), StatusCode: status, Proto: "HTTP/1.1", ProtoMajor: 1, ProtoMinor: 1,
		Header: http.Header{"Content-Type": {"application/json; charset=utf-8"}}, Body: io.NopCloser(bytes.NewReader(text)), ContentLength: int64(len(text)), Request: req,
	}, nil
}

func customSearchFail(status int, message string) (int, map[string]any) {
	return status, map[string]any{"error": map[string]any{"code": status, "message": message, "status": "SEARCH_FAILED", "errors": []any{map[string]any{"message": message, "domain": "search", "reason": "searchFailed"}}}}
}

func customSearchRun(old *http.Request, next http.RoundTripper) (int, map[string]any) {
	p := old.URL.Query()
	provider := strings.ToLower(os.Getenv("SEARCH_PROVIDER"))
	if provider == "" {
		provider = "__WAY__"
	}
	need, known := customSearchNeed[provider]
	if !known {
		return customSearchFail(500, fmt.Sprintf("SEARCH_PROVIDER is %q. Use agent, brave, serpapi or searxng.", provider))
	}
	missing := []string{}
	for _, k := range need {
		if os.Getenv(k) == "" {
			missing = append(missing, k)
		}
	}
	if len(missing) > 0 {
		return customSearchFail(500, fmt.Sprintf("Set %s for the search service %q.", strings.Join(missing, ", "), provider))
	}
	if p.Get("searchType") != "" && !strings.EqualFold(p.Get("searchType"), "searchTypeUndefined") {
		return customSearchFail(400, "Image search (searchType) is not covered by this stand-in.")
	}
	if p.Get("q") == "" {
		return customSearchFail(400, "Request contains an invalid argument: q is missing.")
	}
	num, _ := strconv.Atoi(p.Get("num"))
	if num < 1 || num > 10 {
		num = 10
	}
	start, _ := strconv.Atoi(p.Get("start"))
	if start < 1 {
		start = 1
	}
	req, err := customSearchRequest(provider, p, num, start)
	if err != nil {
		return customSearchFail(500, "The address of the search service is not readable.")
	}
	res, err := next.RoundTrip(req.WithContext(old.Context()))
	if err != nil {
		return customSearchFail(503, fmt.Sprintf("The search service %q could not be reached.", provider))
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return customSearchFail(res.StatusCode, fmt.Sprintf("The search service %q answered %d.", provider, res.StatusCode))
	}
	data := map[string]any{}
	if err := json.NewDecoder(res.Body).Decode(&data); err != nil {
		return customSearchFail(502, fmt.Sprintf("The search service %q did not answer with JSON.", provider))
	}
	return 200, customSearchShape(provider, data, p, num, start)
}

// customSearchWords puts the old options that belong there into the words of the search.
func customSearchWords(p url.Values, provider string) string {
	q := p.Get("q")
	if v := p.Get("exactTerms"); v != "" {
		q += ` "` + v + `"`
	}
	if v := p.Get("excludeTerms"); v != "" {
		q += " -" + v
	}
	if v := strings.Fields(p.Get("orTerms")); len(v) > 0 {
		q += " (" + strings.Join(v, " OR ") + ")"
	}
	if provider == "agent" {
		return strings.TrimSpace(q)
	}
	if v := p.Get("fileType"); v != "" {
		q += " filetype:" + v
	}
	without := p.Get("siteSearchFilter") == "e"
	if v := p.Get("siteSearch"); v != "" {
		if without {
			q += " -site:" + v
		} else {
			q += " site:" + v
		}
	}
	sites := []string{}
	for _, s := range strings.Split(os.Getenv("SEARCH_SITES"), ",") {
		if s = strings.TrimSpace(s); s != "" {
			sites = append(sites, "site:"+s)
		}
	}
	if len(sites) > 0 && (without || p.Get("siteSearch") == "") {
		if len(sites) == 1 {
			q += " " + sites[0]
		} else {
			q += " (" + strings.Join(sites, " OR ") + ")"
		}
	}
	return strings.TrimSpace(q)
}

func customSearchRequest(provider string, p url.Values, num, start int) (*http.Request, error) {
	key, q := os.Getenv("SEARCH_API_KEY"), customSearchWords(p, provider)
	unit, count := "", 1
	if m := customSearchAge.FindStringSubmatch(p.Get("dateRestrict")); m != nil {
		unit = m[1]
		if m[2] != "" {
			count, _ = strconv.Atoi(m[2])
		}
	}
	lang := ""
	if m := customSearchLang.FindStringSubmatch(p.Get("lr")); m != nil {
		lang = strings.ToLower(m[1])
	}
	s := url.Values{}
	get := func(address string) (*http.Request, error) {
		req, err := http.NewRequest(http.MethodGet, address+"?"+s.Encode(), nil)
		if err == nil {
			req.Header.Set("Accept", "application/json")
		}
		return req, err
	}
	switch provider {
	case "agent":
		config := "projects/" + os.Getenv("SEARCH_PROJECT_ID") + "/locations/global/collections/default_collection/engines/" + os.Getenv("SEARCH_APP_ID") + "/servingConfigs/default_search"
		filter := []string{}
		if v := p.Get("siteSearch"); v != "" && p.Get("siteSearchFilter") != "e" {
			if !strings.HasPrefix(v, "http://") && !strings.HasPrefix(v, "https://") {
				v = "https://" + v
			}
			filter = append(filter, `siteSearch:"`+v+`"`)
		}
		if v := p.Get("fileType"); v != "" {
			filter = append(filter, `fileType:".`+strings.TrimPrefix(v, ".")+`"`)
		}
		for _, k := range []string{"lr", "cr"} {
			if v := p.Get(k); v != "" {
				filter = append(filter, k+`:"`+v+`"`)
			}
		}
		body := map[string]any{"servingConfig": config, "query": q, "pageSize": num, "offset": start - 1, "contentSearchSpec": map[string]any{"snippetSpec": map[string]any{"returnSnippet": true}}}
		if len(filter) > 0 {
			body["filter"] = strings.Join(filter, " AND ")
		}
		if p.Get("safe") == "active" {
			body["safeSearch"] = true
		}
		text, err := json.Marshal(body)
		if err != nil {
			return nil, err
		}
		req, err := http.NewRequest(http.MethodPost, "https://discoveryengine.googleapis.com/v1/"+config+":searchLite?key="+url.QueryEscape(key), bytes.NewReader(text))
		if err == nil {
			req.Header.Set("Content-Type", "application/json")
		}
		return req, err
	case "brave":
		page := (start - 1) / num
		if page > 9 {
			page = 9
		}
		s.Set("q", q)
		s.Set("count", strconv.Itoa(num))
		s.Set("offset", strconv.Itoa(page))
		s.Set("result_filter", "web")
		s.Set("text_decorations", "false")
		if v := p.Get("gl"); v != "" {
			s.Set("country", strings.ToUpper(v))
		}
		if lang != "" {
			s.Set("search_lang", lang)
		}
		if v := p.Get("safe"); v == "active" {
			s.Set("safesearch", "strict")
		} else if v != "" {
			s.Set("safesearch", "off")
		}
		if unit != "" {
			days := count * map[string]int{"d": 1, "w": 7, "m": 31, "y": 365}[unit]
			fresh := map[int]string{1: "pd", 7: "pw", 31: "pm", 365: "py"}[days]
			if fresh == "" {
				now := time.Now().UTC()
				fresh = now.AddDate(0, 0, -days).Format("2006-01-02") + "to" + now.Format("2006-01-02")
			}
			s.Set("freshness", fresh)
		}
		req, err := get("https://api.search.brave.com/res/v1/web/search")
		if err == nil {
			req.Header.Set("X-Subscription-Token", key)
		}
		return req, err
	case "serpapi":
		s.Set("engine", "google")
		s.Set("q", q)
		if start > 1 {
			s.Set("start", strconv.Itoa(start-1))
		}
		for _, k := range []string{"gl", "hl", "lr", "cr", "safe"} {
			if v := p.Get(k); v != "" {
				s.Set(k, v)
			}
		}
		if unit != "" {
			s.Set("tbs", fmt.Sprintf("qdr:%s%d", unit, count))
		}
		s.Set("api_key", key)
		return get("https://serpapi.com/search.json")
	}
	s.Set("q", q)
	s.Set("format", "json")
	s.Set("pageno", strconv.Itoa((start-1)/10+1))
	if lang != "" {
		s.Set("language", lang)
	}
	if v := p.Get("safe"); v == "active" {
		s.Set("safesearch", "2")
	} else if v != "" {
		s.Set("safesearch", "0")
	}
	if unit != "" {
		s.Set("time_range", map[string]string{"d": "day", "w": "week", "m": "month", "y": "year"}[unit])
	}
	return get(strings.TrimRight(os.Getenv("SEARCH_BASE_URL"), "/") + "/search")
}

// customSearchShape turns the new answer into the old shape.
func customSearchShape(provider string, data map[string]any, p url.Values, num, start int) map[string]any {
	object := func(v any) map[string]any { m, _ := v.(map[string]any); return m }
	list := func(v any) []any { l, _ := v.([]any); return l }
	text := func(v any) string { s, _ := v.(string); return s }
	number := func(v any) int { f, _ := v.(float64); return int(f) }
	rows, total, more := [][3]string{}, -1, false
	switch provider {
	case "agent":
		for _, r := range list(data["results"]) {
			d, snippet := object(object(object(r)["document"])["derivedStructData"]), ""
			if s := list(d["snippets"]); len(s) > 0 {
				snippet = text(object(s[0])["snippet"])
			}
			rows = append(rows, [3]string{text(d["title"]), text(d["link"]), snippet})
		}
		total, more = number(data["totalSize"]), text(data["nextPageToken"]) != ""
	case "brave":
		for _, r := range list(object(data["web"])["results"]) {
			rows = append(rows, [3]string{text(object(r)["title"]), text(object(r)["url"]), text(object(r)["description"])})
		}
		more, _ = object(data["query"])["more_results_available"].(bool)
	case "serpapi":
		for _, r := range list(data["organic_results"]) {
			rows = append(rows, [3]string{text(object(r)["title"]), text(object(r)["link"]), text(object(r)["snippet"])})
		}
		total, more = number(object(data["search_information"])["total_results"]), text(object(data["serpapi_pagination"])["next"]) != ""
	default:
		for _, r := range list(data["results"]) {
			rows = append(rows, [3]string{text(object(r)["title"]), text(object(r)["url"]), text(object(r)["content"])})
		}
		more = len(rows) > 0
	}
	plain := func(s string) string {
		return strings.ReplaceAll(html.UnescapeString(customSearchTags.ReplaceAllString(s, "")), "\u00a0", " ")
	}
	items := []any{}
	for _, r := range rows {
		if r[1] == "" || len(items) == num {
			continue
		}
		host := ""
		if u, err := url.Parse(r[1]); err == nil {
			host = u.Hostname()
		}
		items = append(items, map[string]any{"kind": "customsearch#result", "title": plain(r[0]), "htmlTitle": r[0], "link": r[1], "displayLink": host, "snippet": plain(r[2]), "htmlSnippet": r[2], "formattedUrl": r[1]})
	}
	if total < 0 { // this service does not count all matches
		total = start - 1 + len(items)
		if more {
			total++
		}
	}
	safe := p.Get("safe")
	if safe == "" {
		safe = "off"
	}
	page := func(index, count int) map[string]any {
		return map[string]any{"totalResults": strconv.Itoa(total), "searchTerms": p.Get("q"), "count": count, "startIndex": index, "inputEncoding": "utf8", "outputEncoding": "utf8", "safe": safe, "cx": p.Get("cx")}
	}
	grouped := strconv.Itoa(total)
	for i := len(grouped) - 3; i > 0; i -= 3 {
		grouped = grouped[:i] + "," + grouped[i:]
	}
	queries := map[string]any{"request": []any{page(start, len(items))}}
	if more && len(items) > 0 {
		queries["nextPage"] = []any{page(start+num, num)}
	}
	out := map[string]any{"kind": "customsearch#search", "queries": queries, "searchInformation": map[string]any{"searchTime": 0, "formattedSearchTime": "0", "totalResults": strconv.Itoa(total), "formattedTotalResults": grouped}}
	if len(items) > 0 { // Google left "items" out when nothing was found
		out["items"] = items
	}
	return out
}
