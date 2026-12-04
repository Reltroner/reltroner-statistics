/**
 * RS-AUTO-INTEGRITY-009 Phase D.6 — Pure Diagnostic Classification, Sanitization & Artifact Builder.
 *
 * Pure TypeScript (depends only on domain/ and engine/). Zero I/O, zero wall-clock reads when
 * `generated_at` is supplied, strict credential/secret redaction, never fabricates missing fields.
 */
import {
  DIAGNOSTIC_SCHEMA,
  type DiagnosticFailureCategory,
  type DiagnosticFailureStage,
  type DiagnosticReportArtifact,
  type DiagnosticVerifiedOperand,
} from '../domain/diagnostics.ts';
import { SHA_RE } from '../domain/source.ts';
import { canonicalJson } from './canonical.ts';
import { sha256Hex } from './git-objects.ts';

/**
 * Pattern-based credential redaction list.
 * Limitation: pattern-based sanitization strips known credential formats (Bearer/Basic/token strings,
 * GitHub PATs, auth headers, URL userinfo, quoted/multiline secret assignments, PEM blocks) but cannot
 * guarantee detection of arbitrary unstructured secrets.
 */
const SECRET_PATTERNS: ReadonlyArray<{ pattern: RegExp; replacement: string }> = [
  { pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, replacement: '[REDACTED_PRIVATE_KEY]' },
  { pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*/g, replacement: '[REDACTED_PRIVATE_KEY]' },
  { pattern: /(authorization|x-api-key|cookie|set-cookie|proxy-authorization)\s*[:=]\s*[^\r\n;,]+/gi, replacement: '$1: [REDACTED]' },
  { pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}\b/g, replacement: '[REDACTED_GITHUB_TOKEN]' },
  { pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, replacement: '[REDACTED_GITHUB_PAT]' },
  { pattern: /\b(Bearer|Basic|token)\s+[A-Za-z0-9._~+/=-]{8,}\b/gi, replacement: '$1 [REDACTED]' },
  { pattern: /(GITHUB_TOKEN|CLOUDFLARE_API_TOKEN|OPENAI_API_KEY|CF_API_TOKEN|API_KEY|ACCESS_KEY|PRIVATE_KEY|SECRET|PASSWORD|PASSWD|TOKEN)\s*[:=]\s*"(?:\\.|[^"\\])*"/gi, replacement: '$1=[REDACTED]' },
  { pattern: /(GITHUB_TOKEN|CLOUDFLARE_API_TOKEN|OPENAI_API_KEY|CF_API_TOKEN|API_KEY|ACCESS_KEY|PRIVATE_KEY|SECRET|PASSWORD|PASSWD|TOKEN)\s*[:=]\s*'(?:\\.|[^'\\])*'/gi, replacement: '$1=[REDACTED]' },
  { pattern: /(GITHUB_TOKEN|CLOUDFLARE_API_TOKEN|OPENAI_API_KEY|CF_API_TOKEN|API_KEY|ACCESS_KEY|PRIVATE_KEY|SECRET|PASSWORD|PASSWD|TOKEN)\s*[:=]\s*`(?:\\.|[^`\\])*`/gi, replacement: '$1=[REDACTED]' },
  { pattern: /(GITHUB_TOKEN|CLOUDFLARE_API_TOKEN|OPENAI_API_KEY|CF_API_TOKEN|API_KEY|ACCESS_KEY|PRIVATE_KEY|SECRET|PASSWORD|PASSWD|TOKEN)\s*=\s*[^\s"'`]+/gi, replacement: '$1=[REDACTED]' },
  { pattern: /(https?:\/\/)[^/\s:@]+:[^/\s@]+@/gi, replacement: '$1[REDACTED]@' },
];

/**
 * Deterministically strip credentials, tokens, headers, quoted/multiline secret assignments,
 * and private keys from diagnostic text.
 */
export function sanitizeDiagnosticText(raw: string, maxLength = 2000): string {
  let out = raw.replace(/\r\n/g, '\n');
  for (const { pattern, replacement } of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  const trimmed = out.trim();
  return trimmed.length > maxLength ? `${trimmed.slice(0, maxLength - 3)}...` : trimmed;
}

/**
 * Extract and sanitize nested error messages (`Error.cause` chains and `AggregateError.errors`)
 * safely with bounded depth and cycle protection so exception details never leak credentials.
 */
export function formatSanitizedErrorMessage(err: unknown, maxLength = 2000): string {
  const seen = new WeakSet<object>();
  const parts: string[] = [];

  const collect = (value: unknown, depth: number, prefix = ''): void => {
    if (depth > 5 || value === null || value === undefined) return;
    if (typeof value === 'object') {
      if (seen.has(value)) {
        parts.push(`${prefix}[cyclic error]`);
        return;
      }
      seen.add(value);
    }
    if (value instanceof Error) {
      const msg = value.message || value.name || 'Error';
      parts.push(`${prefix}${msg}`);
      if ('errors' in value && Array.isArray((value as { errors?: unknown[] }).errors)) {
        const inner = (value as { errors: unknown[] }).errors.slice(0, 5);
        inner.forEach((sub, idx) => collect(sub, depth + 1, `inner[${idx}]: `));
      }
      if ('cause' in value && (value as { cause?: unknown }).cause !== undefined) {
        collect((value as { cause: unknown }).cause, depth + 1, 'cause: ');
      }
      return;
    }
    if (typeof value === 'string') {
      parts.push(`${prefix}${value}`);
      return;
    }
    try {
      parts.push(`${prefix}${JSON.stringify(value)}`);
    } catch {
      parts.push(`${prefix}${String(value)}`);
    }
  };

  collect(err ?? 'Unknown failure', 0);
  return sanitizeDiagnosticText(parts.join(' | ') || 'Unknown failure', maxLength);
}

export interface ClassifiedFailure {
  failure_code: string;
  failure_category: DiagnosticFailureCategory;
  applicable_rule: string | null;
  evidence_locator: string | null;
  suggested_human_review_action: string;
}

/**
 * Classify a pipeline/gate error into a stable diagnostic failure code, category, rule,
 * and suggested human review action without fabricating unavailable source locators.
 */
export function classifyPipelineFailure(stage: DiagnosticFailureStage, rawMessage: string): ClassifiedFailure {
  const msg = sanitizeDiagnosticText(rawMessage, 4000);
  const locMatch = /\b((?:content|data)\/[A-Za-z0-9_./-]+\.(?:md|json)(?:#L\d+)?)/.exec(msg);
  const evidence_locator = locMatch ? locMatch[1]! : null;

  if (/root tree|blob.*mismatch|sha.*mismatch|tree.*mismatch|git object/i.test(msg)) {
    return {
      failure_code: 'BLOB_OR_TREE_INTEGRITY_MISMATCH',
      failure_category: 'BLOB_INTEGRITY_MISMATCH',
      applicable_rule: 'git-object-sha1-verification',
      evidence_locator,
      suggested_human_review_action: 'Re-fetch pinned commit objects from GitHub and verify the upstream tree/blob SHA integrity before retrying.',
    };
  }
  if (/STALE_SOURCE_PAIR_BLOCKED|STALE_STATISTICS_MAIN_BLOCKED|LIFECYCLE_BASELINE_STALE|MANIFEST_MISMATCH_BLOCKED/i.test(msg) || stage === 'freshness' || stage === 'publish_eligibility') {
    return {
      failure_code: 'STALE_PUBLICATION_CANDIDATE',
      failure_category: 'STALE_PUBLICATION_CANDIDATE',
      applicable_rule: 'publish-eligibility-freshness-gate',
      evidence_locator,
      suggested_human_review_action: 'Re-run the release workflow against the current Statistics, Studio, and Remodeling main commits.',
    };
  }
  if (stage === 'ingest' || /GitHub API|ENOTFOUND|ECONNREFUSED|rate limit|HTTP 5\d\d|HTTP 403|HTTP 404/i.test(msg)) {
    const isIdentity = /commit|sha|ref.*not found|invalid.*sha/i.test(msg);
    return {
      failure_code: isIdentity ? 'SOURCE_IDENTITY_RESOLUTION_FAILED' : 'SOURCE_REPOSITORY_UNAVAILABLE',
      failure_category: isIdentity ? 'SOURCE_IDENTITY_MISMATCH' : 'SOURCE_UNAVAILABLE',
      applicable_rule: 'pinned-source-snapshot-ingestion',
      evidence_locator,
      suggested_human_review_action: 'Verify GitHub API availability, token read access, and pinned Studio/Remodeling commit SHAs.',
    };
  }
  if (stage === 'composition' || /share vector|closes to 100%|composition|spatial_3d_canon|denominator/i.test(msg)) {
    return {
      failure_code: 'COMPOSITION_CLOSURE_OR_CONTRACT_VIOLATION',
      failure_category: 'COMPOSITION_INVARIANT_VIOLATION',
      applicable_rule: 'sentient-composition-closure-contract',
      evidence_locator,
      suggested_human_review_action: 'Inspect the source ancestry/Spatial 3D percentages and denominators in the pinned Studio dataset before ratifying a correction.',
    };
  }
  if (/Creative evidence integrity gate failed|AUTHORITY_PROMOTION|QUOTE_NOT_AT_LINE|JSON_VALUE_MISMATCH|JSON_POINTER_UNRESOLVED|COMMIT_MISMATCH/i.test(msg)) {
    return {
      failure_code: 'CREATIVE_EVIDENCE_VERIFICATION_FAILED',
      failure_category: 'EVIDENCE_VERIFICATION_FAILURE',
      applicable_rule: 'verifyCreativeEvidence',
      evidence_locator,
      suggested_human_review_action: 'Inspect the failing citation/pointer violation in the diagnostic summary; do not publish until every claim verifies against its pinned blob.',
    };
  }
  if (stage === 'contracts' || /Contract violation in |failed schema validation|ZodError/i.test(msg)) {
    const artMatch = /Contract violation in ([a-z0-9._-]+\.json)/i.exec(msg);
    return {
      failure_code: 'ARTIFACT_CONTRACT_SCHEMA_VIOLATION',
      failure_category: 'ARTIFACT_SCHEMA_FAILURE',
      applicable_rule: artMatch ? `contract:${artMatch[1]}` : 'artifact-zod-contract-gate',
      evidence_locator: evidence_locator ?? (artMatch ? artMatch[1]! : null),
      suggested_human_review_action: 'Inspect the offending artifact schema path and verify whether upstream source format changed or a contract rule requires update.',
    };
  }
  if (stage === 'observations' || /Unexpected token|JSON\.parse|Malformed|schema_version/i.test(msg)) {
    const unsupported = /unsupported.*schema|schema_version/i.test(msg);
    return {
      failure_code: unsupported ? 'UNSUPPORTED_SOURCE_CONTRACT' : 'MALFORMED_REQUIRED_SOURCE_DATA',
      failure_category: unsupported ? 'UNSUPPORTED_SOURCE_CONTRACT' : 'MALFORMED_REQUIRED_DATA',
      applicable_rule: 'nccm-source-dataset-extraction',
      evidence_locator,
      suggested_human_review_action: 'Validate the pinned Studio JSON/Markdown dataset syntax and required schema fields in the upstream repository.',
    };
  }
  if (stage === 'analytics' || /Python analytics failed|Matplotlib/i.test(msg)) {
    return {
      failure_code: 'PYTHON_ANALYTICS_OR_FIGURES_FAILED',
      failure_category: 'ANALYTICS_FAILURE',
      applicable_rule: 'reltroner_analytics',
      evidence_locator,
      suggested_human_review_action: 'Review the Python analytics stderr log and verify numeric observations and locked Python environment.',
    };
  }
  if (stage === 'build' || stage === 'runtime') {
    return {
      failure_code: 'BUILD_OR_RUNTIME_VERIFICATION_FAILED',
      failure_category: 'BUILD_RUNTIME_VERIFICATION_FAILURE',
      applicable_rule: stage === 'build' ? 'static-build-postbuild-gate' : 'wrangler-pages-runtime-gate',
      evidence_locator,
      suggested_human_review_action: 'Review static build, link check, or Pages Functions runtime logs; live production remains preserved at last-known-good.',
    };
  }
  return {
    failure_code: 'UNHANDLED_PIPELINE_FAILURE',
    failure_category: 'INTERNAL_ENGINEERING_FAILURE',
    applicable_rule: `pipeline:${stage}`,
    evidence_locator,
    suggested_human_review_action: 'Inspect the sanitized stack/message for an internal Statistics engineering defect before retrying.',
  };
}

export interface BuildDiagnosticReportInput {
  run_id: string;
  generated_at: string;
  statistics_commit: string | null;
  attempted_sources: {
    production_sha: string | null;
    remodeling_sha: string | null;
  };
  last_verified_sources: {
    production_sha: string | null;
    remodeling_sha: string | null;
    manifest_sha256: string | null;
    verified_at: string | null;
  };
  failure_stage: DiagnosticFailureStage;
  error: unknown;
  override?: Partial<ClassifiedFailure>;
  verified_operands?: readonly DiagnosticVerifiedOperand[];
  local_artifacts_intact: boolean;
  local_manifest_sha256: string | null;
}

const VALID_SHA_OR_NULL = (s: string | null | undefined): string | null =>
  typeof s === 'string' && SHA_RE.test(s) ? s : null;

export function buildDiagnosticReport(input: BuildDiagnosticReportInput): DiagnosticReportArtifact {
  const sanitized = formatSanitizedErrorMessage(input.error, 2000);
  const auto = classifyPipelineFailure(input.failure_stage, sanitized);

  const core = {
    schema_version: DIAGNOSTIC_SCHEMA,
    status: 'DEGRADED_RUN_BLOCKED' as const,
    run_id: sanitizeDiagnosticText(input.run_id || 'local-run', 120),
    statistics_commit: VALID_SHA_OR_NULL(input.statistics_commit),
    attempted_sources: {
      production_sha: VALID_SHA_OR_NULL(input.attempted_sources.production_sha),
      remodeling_sha: VALID_SHA_OR_NULL(input.attempted_sources.remodeling_sha),
    },
    last_verified_sources: {
      production_sha: VALID_SHA_OR_NULL(input.last_verified_sources.production_sha),
      remodeling_sha: VALID_SHA_OR_NULL(input.last_verified_sources.remodeling_sha),
      manifest_sha256: input.last_verified_sources.manifest_sha256,
      verified_at: input.last_verified_sources.verified_at,
    },
    failure_stage: input.failure_stage,
    failure_code: input.override?.failure_code ?? auto.failure_code,
    failure_category: input.override?.failure_category ?? auto.failure_category,
    applicable_rule: input.override?.applicable_rule !== undefined ? input.override.applicable_rule : auto.applicable_rule,
    evidence_locator: input.override?.evidence_locator !== undefined ? input.override.evidence_locator : auto.evidence_locator,
    sanitized_explanation: sanitized,
    verified_operands: (input.verified_operands ?? []).map((o) => ({
      label: sanitizeDiagnosticText(o.label, 120),
      value: sanitizeDiagnosticText(o.value, 240),
      locator: o.locator ? sanitizeDiagnosticText(o.locator, 240) : null,
    })),
    publication_eligibility: 'BLOCKED_FOR_PUBLICATION' as const,
    last_known_good_preserved: {
      local_artifacts_intact: input.local_artifacts_intact,
      local_manifest_sha256: input.local_manifest_sha256,
      production_deployment_untouched: true as const,
      production_deployment_verification: 'NOT_INDEPENDENTLY_VERIFIED_LOCAL_FAILURE_ONLY' as const,
      limitation_note: 'Local artifact preservation is verified from local artifacts/manifest.json only; this failed run did not execute any Cloudflare Pages deployment, and live production deployment identity is NOT independently verified by this diagnostic report. Pattern-based sanitization strips known credential formats but cannot guarantee detection of arbitrary unstructured secrets. Abrupt runner termination (SIGKILL/cancellation/OOM) before handler execution cannot guarantee diagnostic upload.',
    },
    suggested_human_review_action: input.override?.suggested_human_review_action ?? auto.suggested_human_review_action,
  };

  return {
    ...core,
    generated_at: input.generated_at,
    semantic_digest: sha256Hex(canonicalJson(core)),
  };
}

export function renderDiagnosticMarkdownSummary(report: DiagnosticReportArtifact): string {
  const lines = [
    `### Diagnostic Failure Report — \`${report.failure_code}\``,
    `- **Status:** \`${report.status}\` | **Publication eligibility:** \`${report.publication_eligibility}\``,
    `- **Stage:** \`${report.failure_stage}\` | **Category:** \`${report.failure_category}\``,
    `- **Run ID:** \`${report.run_id}\` | **Statistics commit:** \`${report.statistics_commit ?? 'unknown'}\``,
    `- **Attempted sources:** production=\`${report.attempted_sources.production_sha ?? 'unavailable'}\`, remodeling=\`${report.attempted_sources.remodeling_sha ?? 'unavailable'}\``,
    `- **Last verified sources:** production=\`${report.last_verified_sources.production_sha ?? 'unavailable'}\`, remodeling=\`${report.last_verified_sources.remodeling_sha ?? 'unavailable'}\``,
    `- **Applicable rule:** \`${report.applicable_rule ?? 'none'}\` | **Evidence locator:** \`${report.evidence_locator ?? 'unavailable'}\``,
    `- **Local artifacts preserved:** \`local_artifacts_intact=${report.last_known_good_preserved.local_artifacts_intact}\` (manifest=\`${report.last_known_good_preserved.local_manifest_sha256 ?? 'none'}\`)`,
    `- **Production deployment boundary:** no deployment attempted by failed run (\`production_deployment_verification=${report.last_known_good_preserved.production_deployment_verification ?? 'NOT_INDEPENDENTLY_VERIFIED_LOCAL_FAILURE_ONLY'}\`)`,
    `- **Explanation (sanitized):** ${report.sanitized_explanation}`,
    `- **Suggested human review action:** ${report.suggested_human_review_action}`,
  ];
  return `${lines.join('\n')}\n`;
}
