export type Row = Record<string, any>;

/** Every tool talks to MYOB through this, so demo data and the live API run the same code. */
export interface MyobClient {
  list(endpoint: string, opts?: { filter?: string; top?: number; orderby?: string }): Promise<Row[]>;
}

export class MyobError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

export interface MyobConfig {
  apiKey: string;
  companyFileUri: string; // full URI, e.g. https://api.myob.com/accountright/<guid>
  accessToken?: string;
  refreshToken?: string;
  clientSecret?: string;
  cfUsername?: string;
  cfPassword?: string;
}

const TOKEN_URL = "https://secure.myob.com/oauth2/v1/authorize";

export class HttpClient implements MyobClient {
  private token?: string;

  constructor(private readonly cfg: MyobConfig, private readonly fetchImpl: typeof fetch = fetch) {
    if (!cfg.apiKey) throw new MyobError("MYOB_API_KEY is not set.");
    if (!cfg.companyFileUri) throw new MyobError("MYOB_COMPANY_FILE_URI is not set.");
    this.token = cfg.accessToken;
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = {
      "x-myobapi-key": this.cfg.apiKey,
      "x-myobapi-version": "v2",
      Accept: "application/json",
      "Accept-Encoding": "gzip,deflate",
    };
    if (this.token) h.Authorization = `Bearer ${this.token}`;
    if (this.cfg.cfUsername) {
      h["x-myobapi-cftoken"] = Buffer.from(`${this.cfg.cfUsername}:${this.cfg.cfPassword ?? ""}`).toString("base64");
    }
    return h;
  }

  /** Swap the refresh token for a new access token. MYOB access tokens last about 20 minutes. */
  async refresh(): Promise<boolean> {
    const { refreshToken, clientSecret, apiKey } = this.cfg;
    if (!refreshToken || !clientSecret) return false;
    const body = new URLSearchParams({ client_id: apiKey, client_secret: clientSecret, refresh_token: refreshToken, grant_type: "refresh_token" });
    const res = await this.fetchImpl(TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
    if (!res.ok) return false;
    const data = (await res.json()) as { access_token?: string; refresh_token?: string };
    if (!data.access_token) return false;
    this.token = data.access_token;
    if (data.refresh_token) this.cfg.refreshToken = data.refresh_token;
    return true;
  }

  private async get(url: string, retried = false): Promise<Row> {
    const res = await this.fetchImpl(url, { headers: this.headers() });
    if (res.status === 401 && !retried && (await this.refresh())) return this.get(url, true);
    if (res.status === 401) throw new MyobError("MYOB rejected the credentials (401). Check the access token, API key and company file login.", 401);
    if (res.status === 403) throw new MyobError("MYOB says this login can't see that data (403). Check the company file user's permissions.", 403);
    if (!res.ok) throw new MyobError(`MYOB returned ${res.status}: ${(await res.text()).slice(0, 200)}`, res.status);
    return (await res.json()) as Row;
  }

  async list(endpoint: string, opts: { filter?: string; top?: number; orderby?: string } = {}): Promise<Row[]> {
    const q = new URLSearchParams();
    if (opts.filter) q.set("$filter", opts.filter);
    if (opts.orderby) q.set("$orderby", opts.orderby);
    q.set("$top", String(opts.top ?? 400));
    const base = this.cfg.companyFileUri.replace(/\/$/, "");
    let url: string | null = `${base}/${endpoint}?${q.toString().replace(/\+/g, "%20")}`;
    const out: Row[] = [];
    for (let page = 0; url && page < 10; page++) {
      const data = await this.get(url);
      out.push(...((data.Items as Row[]) ?? []));
      url = (data.NextPageLink as string) || null;
    }
    return out;
  }
}
