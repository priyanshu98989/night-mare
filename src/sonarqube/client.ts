import { sanitizeText } from "../core/sanitize.js";
import type {
  SonarIssue,
  SonarIssuesResponse,
  SonarQualityGateStatus
} from "./types.js";

export type SonarClientOptions = {
  host: string;
  token: string;
  projectKey: string;
  organization: string;
};

export class SonarQubeClient {
  private readonly host: string;
  private readonly token: string;
  private readonly projectKey: string;
  private readonly organization: string;

  constructor(options: SonarClientOptions) {
    this.host = options.host.replace(/\/+$/, "");
    this.token = options.token;
    this.projectKey = options.projectKey;
    this.organization = options.organization;
  }

  private authHeader(): string {
    const raw = Buffer.from(`${this.token}:`).toString("base64");
    return `Basic ${raw}`;
  }

  private async get<T>(path: string, params: Record<string, string | number | undefined>): Promise<T> {
    const url = new URL(`${this.host}${path}`);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== "") {
        url.searchParams.set(key, String(value));
      }
    }

    const response = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: this.authHeader(),
        Accept: "application/json"
      }
    });

    const bodyText = await response.text();
    if (!response.ok) {
      const detail = sanitizeText(bodyText, 500);
      throw new Error(`SonarQube API ${response.status} ${response.statusText} for ${path}: ${detail}`);
    }

    return JSON.parse(bodyText) as T;
  }

  async fetchQualityGateStatus(pullRequest?: string): Promise<SonarQualityGateStatus> {
    return this.get<SonarQualityGateStatus>("/api/qualitygates/project_status", {
      projectKey: this.projectKey,
      organization: this.organization,
      ...(pullRequest ? { pullRequest } : {})
    });
  }

  async fetchOpenIssues(pageSize = 100): Promise<SonarIssue[]> {
    const all: SonarIssue[] = [];
    let page = 1;

    while (true) {
      const data = await this.get<SonarIssuesResponse>("/api/issues/search", {
        componentKeys: this.projectKey,
        organization: this.organization,
        issueStatuses: "OPEN,CONFIRMED",
        p: page,
        ps: pageSize
      });

      all.push(...data.issues);

      const total = data.paging?.total ?? data.total ?? all.length;
      if (all.length >= total || data.issues.length === 0) {
        break;
      }
      page += 1;
    }

    return all;
  }
}
