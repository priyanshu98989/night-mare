import { loadConfig } from "../config.js";
import { SonarQubeClient } from "../sonarqube/client.js";
import { filterSafeIssues, summarizeByFile } from "../sonarqube/filter.js";

function lineRef(issue: { line?: number; textRange?: { startLine: number } }): string {
  const line = issue.line ?? issue.textRange?.startLine;
  return line ? `L${line}` : "L?";
}

async function main(): Promise<void> {
  const config = loadConfig(true);
  const client = new SonarQubeClient({
    host: config.sonarHost,
    token: config.sonarToken,
    projectKey: config.sonarProjectKey,
    organization: config.sonarOrg
  });

  console.log(`SonarQube: ${config.sonarHost}`);
  console.log(`Project:   ${config.sonarProjectKey} (org: ${config.sonarOrg})`);
  console.log("");

  const [gate, issues] = await Promise.all([
    client.fetchQualityGateStatus(),
    client.fetchOpenIssues()
  ]);

  console.log(`Quality Gate: ${gate.projectStatus.status}`);
  for (const condition of gate.projectStatus.conditions ?? []) {
    console.log(`  - ${condition.metricKey}: ${condition.status} (actual=${condition.actualValue ?? "n/a"}, threshold=${condition.errorThreshold ?? "n/a"})`);
  }
  console.log("");

  const safe = filterSafeIssues(issues);
  const byFile = summarizeByFile(safe);

  console.log(`Open issues fetched: ${issues.length}`);
  console.log(`SAFE issues (minor code smells/bugs, single-file): ${safe.length}`);
  console.log(`Files affected: ${byFile.size}`);
  console.log("");

  for (const [filePath, fileIssues] of byFile) {
    console.log(`- ${filePath}`);
    for (const issue of fileIssues) {
      console.log(`  - [${issue.severity}/${issue.type}] ${lineRef(issue)} ${issue.rule} :: ${issue.message} (key=${issue.key})`);
    }
  }

  if (safe.length === 0) {
    console.log("No SAFE issues found. (This is fine; connection/filter still verified.)");
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Error: ${message}`);
  process.exitCode = 1;
});
