// Browser (fetch-based) drop-in replacement for the Node-only `github-base`
// package.
//
// The real `github-base` uses `needle`, which layers Node's `http`/`https`
// streams on top of the socket API. Even with webpack polyfills, that stack is
// unreliable inside a VS Code *Web* extension host (a Web Worker) and is the
// reason GitHub sign-in "succeeds" but then no gists/repos ever load — the
// follow-up REST calls throw.
//
// This module reimplements the exact surface the extension relies on
// (`request`/`get`/`post`/`patch`/`put`/`delete`/`paged`) on top of the
// browser-native `fetch`, and reproduces the response shape callers read:
//   - `body`        parsed JSON (or text)
//   - `statusCode`  HTTP status
//   - `headers`     lower-cased header map (callers use `headers.link`)
//   - `rawHeaders`  flat [Name, value, ...] array with GitHub casing
//                   (callers do `rawHeaders.indexOf("ETag" | "Link")`)
//   - `pages`       array of page responses, for `.paged()` / `.all()`
//
// It is aliased in place of `github-base` for the web build via webpack's
// `resolve.alias`. Since the `gists` package simply `extends` `github-base`,
// aliasing the base transparently fixes every gist AND repo API call too.

const API_URL = "https://api.github.com";

// Option keys that are transport/control settings rather than request-body
// fields. Everything else on an options object becomes the JSON body for
// PUT/PATCH/POST (mirroring github-base's behaviour, but stricter — control
// keys can never leak into the request body).
const RESERVED_KEYS = new Set([
  "apiurl",
  "token",
  "bearer",
  "username",
  "password",
  "placeholders",
  "params",
  "method",
  "uri",
  "url",
  "headers",
  "query",
  "json",
  "body",
  "next",
  "paged",
  "mode",
  "id"
]);

interface GitHubResponse {
  statusCode: number;
  headers: Record<string, string>;
  rawHeaders: string[];
  body: any;
  url: string;
}

// GitHub sends headers like `ETag` and `Link`; the extension looks them up by
// exact casing via `rawHeaders.indexOf(...)`. `fetch` lower-cases header names,
// so restore the conventional casing (special-casing `ETag`).
function canonicalHeaderName(name: string): string {
  if (name.toLowerCase() === "etag") return "ETag";
  return name
    .split("-")
    .map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1) : part))
    .join("-");
}

function buildUrl(pathOrUrl: string, options: any): string {
  const isAbsolute = /^https?:\/\//i.test(pathOrUrl);
  const base = isAbsolute ? pathOrUrl : (options.apiurl || API_URL) + pathOrUrl;

  const method = (options.method || "GET").toUpperCase();
  const [origin, existingQuery = ""] = base.split("?");
  const params = new URLSearchParams(existingQuery);

  if (options.query && typeof options.query === "object") {
    for (const [key, value] of Object.entries(options.query)) {
      params.set(key, String(value));
    }
  }

  // github-base defaults GET requests to per_page=100 (unless paged === false).
  if (method === "GET" && options.paged !== false && !params.has("per_page")) {
    params.set("per_page", "100");
  }

  const query = params.toString();
  return query ? `${origin}?${query}` : origin;
}

function buildHeaders(options: any, hasBody: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    accept: "application/vnd.github+json"
  };

  if (options.token) {
    headers["authorization"] = "token " + options.token;
  } else if (options.bearer) {
    headers["authorization"] = "Bearer " + options.bearer;
  } else if (options.username && options.password) {
    headers["authorization"] =
      "Basic " + btoa(`${options.username}:${options.password}`);
  }

  if (hasBody) {
    headers["content-type"] = "application/json";
  }

  // Caller-supplied headers (e.g. `If-None-Match`) win.
  if (options.headers && typeof options.headers === "object") {
    for (const [key, value] of Object.entries(options.headers)) {
      headers[key.toLowerCase()] = String(value);
    }
  }

  return headers;
}

function buildBody(options: any): string | undefined {
  if (options.body !== undefined) {
    return typeof options.body === "string"
      ? options.body
      : JSON.stringify(options.body);
  }

  const body: Record<string, any> = {};
  let hasField = false;
  for (const key of Object.keys(options)) {
    if (RESERVED_KEYS.has(key)) continue;
    body[key] = options[key];
    hasField = true;
  }

  return hasField ? JSON.stringify(body) : undefined;
}

async function parseResponse(
  response: Response,
  url: string
): Promise<GitHubResponse> {
  const headers: Record<string, string> = {};
  const rawHeaders: string[] = [];
  response.headers.forEach((value, key) => {
    headers[key] = value;
    rawHeaders.push(canonicalHeaderName(key), value);
  });

  let body: any;
  if (response.status !== 204 && response.status !== 304) {
    const text = await response.text();
    if (text) {
      const contentType = headers["content-type"] || "";
      if (contentType.includes("json")) {
        try {
          body = JSON.parse(text);
        } catch {
          body = text;
        }
      } else {
        body = text;
      }
    }
  }

  return { statusCode: response.status, headers, rawHeaders, body, url };
}

async function doRequest(
  method: string,
  pathOrUrl: string,
  options: any = {}
): Promise<GitHubResponse> {
  const opts = { ...options, method: method.toUpperCase() };
  const url = buildUrl(pathOrUrl, opts);

  const sendsBody = /^(PUT|PATCH|POST)$/.test(opts.method);
  const bodyString = sendsBody ? buildBody(opts) : undefined;
  const headers = buildHeaders(opts, bodyString !== undefined);

  const response = await fetch(url, {
    method: opts.method,
    headers,
    body: bodyString,
    // Avoid the browser HTTP cache so token auth + conditional (ETag)
    // requests behave predictably.
    cache: "no-store"
  });

  const parsed = await parseResponse(response, url);

  if (parsed.statusCode >= 400) {
    const message =
      (parsed.body && parsed.body.message) ||
      response.statusText ||
      `Request failed with status ${parsed.statusCode}`;
    const error: any = new Error(message);
    // github-base attaches the response as a non-enumerable `res` property;
    // callers such as `gists.isStarred` read `err.res.statusCode`.
    Object.defineProperty(error, "res", { value: parsed, enumerable: false });
    throw error;
  }

  return parsed;
}

function parseNextLink(link?: string): string | undefined {
  if (!link) return undefined;
  for (const part of link.split(",")) {
    const match = part.match(/<([^>]+)>\s*;\s*rel="?next"?/);
    if (match) return match[1];
  }
  return undefined;
}

class GitHub {
  options: any;

  constructor(options: any = {}) {
    this.options = options || {};
  }

  request(method: string, path: string, options?: any): Promise<GitHubResponse> {
    return doRequest(method, path, { ...this.options, ...options });
  }

  get(path: string, options?: any) {
    return this.request("GET", path, options);
  }

  delete(path: string, options?: any) {
    return this.request("DELETE", path, options);
  }

  patch(path: string, options?: any) {
    return this.request("PATCH", path, options);
  }

  post(path: string, options?: any) {
    return this.request("POST", path, options);
  }

  put(path: string, options?: any) {
    return this.request("PUT", path, options);
  }

  async paged(path: string, options?: any, next?: any) {
    if (typeof options === "function") {
      next = options;
      options = null;
    }

    const merged = { ...this.options, ...(options || {}) };
    const pages: GitHubResponse[] = [];
    const hrefs: string[] = [];

    let url: string | undefined = buildUrl(path, { ...merged, method: "GET" });
    const firstUrl = url;
    let previous: string | undefined;

    while (url && previous !== url) {
      previous = url;
      hrefs.push(url);

      const response: GitHubResponse = await doRequest("GET", url, {
        ...merged,
        paged: false
      });
      pages.push(response);

      if (typeof next === "function") {
        next(firstUrl, response, { url: firstUrl, pages, hrefs });
      }

      url = parseNextLink(response.headers.link);
    }

    return { url: firstUrl, options: merged, pages, hrefs };
  }
}

export = GitHub;
