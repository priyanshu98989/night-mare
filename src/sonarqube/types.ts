export type SonarSeverity = "INFO" | "MINOR" | "MAJOR" | "CRITICAL" | "BLOCKER";
export type SonarIssueType = "CODE_SMELL" | "BUG" | "VULNERABILITY" | "SECURITY_HOTSPOT";

export type SonarTextRange = {
  startLine: number;
  endLine: number;
  startOffset?: number;
  endOffset?: number;
};

export type SonarIssue = {
  key: string;
  rule: string;
  severity: SonarSeverity;
  component: string;
  project: string;
  line?: number;
  textRange?: SonarTextRange;
  message: string;
  type: SonarIssueType;
  status: string;
  effort?: string;
  debt?: string;
  tags?: string[];
  creationDate?: string;
  updateDate?: string;
};

export type SonarIssuesResponse = {
  total: number;
  p: number;
  ps: number;
  paging?: { pageIndex: number; pageSize: number; total: number };
  issues: SonarIssue[];
};

export type SonarQualityGateCondition = {
  status: "OK" | "WARN" | "ERROR" | "NO_VALUE";
  metricKey: string;
  comparator: string;
  errorThreshold?: string;
  actualValue?: string;
};

export type SonarQualityGateStatus = {
  projectStatus: {
    status: "OK" | "WARN" | "ERROR" | "NONE";
    conditions: SonarQualityGateCondition[];
    ignoredConditions: boolean;
    period?: { mode: string; date?: string };
    caycStatus?: string;
  };
};

export type SafeIssue = SonarIssue & {
  filePath: string;
};
